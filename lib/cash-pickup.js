import { ensureCheckoutStock, refreshExpiredStripeClaims } from './checkout-stock.js';
import { pickupBilling } from './delivery.js';
import { createInvoice, createInvoicePdf, sendInternalOrderEmail, sendCustomerOrderEmail, sendInvoiceEmail } from './order-fulfillment.js';

const fail=(message,status=409)=>Object.assign(new Error(message),{status});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function validateCash(body) {
  if(body?.delivery!=='pickup') throw fail('Barzahlung ist ausschließlich bei Selbstabholung möglich.',400);
  if(body.voucherCode) throw fail('Bitte wähle für eine Bestellung mit Gutschein eine Online-Zahlungsart.',400);
  if(!uuid.test(body.token||'')) throw fail('Ungültiger Bestellvorgang.',400);
  const ids=Array.isArray(body.items)?body.items.map(x=>typeof x?.id==='string'?x.id:''):[];
  if(!ids.length||ids.length>20||new Set(ids).size!==ids.length||ids.some(x=>!x||x.length>120)) throw fail('Ungültiger Warenkorb.',400);
  const email=typeof body.email==='string'?body.email.trim().toLowerCase():'';
  if(email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||/[\x00-\x1f]/.test(email)) throw fail('Bitte gib eine gültige E-Mail-Adresse ein.',400);
  return {ids,customer:{...pickupBilling(body.billing),email},id:'cash_'+body.token};
}
export function cashPreviewSafe(env=process.env) {
  return env.VERCEL_ENV!=='preview'||!!env.PAYPAL_TEST_DATABASE_URL&&env.DATABASE_URL===env.PAYPAL_TEST_DATABASE_URL;
}
export async function ensureCashTables(sql) {
  await ensureCheckoutStock(sql);
  await sql`CREATE TABLE IF NOT EXISTS cash_pickup_orders (
    id TEXT PRIMARY KEY, status TEXT NOT NULL DEFAULT 'pending', product_ids TEXT[] NOT NULL,
    session JSONB NOT NULL, items JSONB NOT NULL, claim_version TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    invoice_number TEXT, invoice_pdf TEXT, customer_sent BOOLEAN DEFAULT FALSE, invoice_sent BOOLEAN DEFAULT FALSE,
    internal_sent BOOLEAN DEFAULT FALSE, fulfillment_lock TIMESTAMPTZ
  )`;
}
export async function placeCashOrder(sql, body) {
  const {ids,customer,id}=validateCash(body);
  await ensureCashTables(sql);
  const [existing]=await sql`SELECT * FROM cash_pickup_orders WHERE id=${id}`;
  if(existing) {
    if(existing.session.customer_details.email!==customer.email||existing.product_ids.length!==ids.length||!ids.every(x=>existing.product_ids.includes(x))) throw fail('Dieser Bestellvorgang wurde bereits verwendet.');
    return existing;
  }
  await refreshExpiredStripeClaims(sql);
  const selected=await sql`SELECT product_id AS id, name, price, status, updated_at::text AS version FROM products WHERE product_id=ANY(${ids})`;
  if(selected.length!==ids.length||selected.some(p=>p.status!=='available'||!Number.isSafeInteger(Number(p.price))||Number(p.price)<=0||!p.name)) throw fail('Mindestens ein Stück ist nicht mehr verfügbar.');
  const wanted=selected.map(p=>({id:p.id,price:Number(p.price),version:p.version}));
  const items=selected.map(p=>({description:p.name,quantity:1,amount_subtotal:Number(p.price),amount_total:Number(p.price)}));
  const total=items.reduce((sum,p)=>sum+p.amount_total,0);
  const session={id,payment_status:'unpaid',payment_method:'cash',invoice_date:new Date().toISOString(),metadata:{dragemor_delivery:'pickup'},amount_subtotal:total,amount_total:total,total_details:{amount_shipping:0},customer_details:customer,email_keys:{customer:id+'-customer',invoice:id+'-invoice',internal:id+'-internal'}};
  const rows=await sql`WITH stock AS MATERIALIZED (
    SELECT product_id, status, price, updated_at FROM products WHERE product_id=ANY(${ids}) ORDER BY product_id FOR UPDATE
  ), eligible AS (
    SELECT 1 WHERE (SELECT COUNT(*) FROM stock)=${ids.length}
      AND NOT EXISTS (SELECT 1 FROM stock p JOIN jsonb_to_recordset(${JSON.stringify(wanted)}::jsonb) AS w(id text,price integer,version text)
        ON p.product_id=w.id WHERE p.status<>'available' OR p.price<>w.price OR p.updated_at<>w.version::timestamptz)
      AND NOT EXISTS (SELECT 1 FROM stripe_stock_claims WHERE status='active' AND product_ids && ${ids}::text[])
  ), ordered AS (
    INSERT INTO cash_pickup_orders(id,product_ids,session,items)
    SELECT ${id},${ids}::text[],${JSON.stringify(session)}::jsonb,${JSON.stringify(items)}::jsonb FROM eligible
    ON CONFLICT(id) DO NOTHING RETURNING *
  ), blocked AS (
    UPDATE products SET status='sold',updated_at=NOW() WHERE product_id=ANY(${ids}) AND EXISTS(SELECT 1 FROM ordered) RETURNING product_id
  ) SELECT * FROM ordered`;
  if(rows.length) return rows[0];
  const [retry]=await sql`SELECT * FROM cash_pickup_orders WHERE id=${id}`;
  if(retry&&retry.session.customer_details.email===customer.email) return retry;
  throw fail('Mindestens ein Stück wurde inzwischen reserviert oder verkauft.');
}
export async function fulfillCash(sql,id,{preview=false,makeInvoice=createInvoice,makePdf=createInvoicePdf,internalEmail=sendInternalOrderEmail,customerEmail=sendCustomerOrderEmail,invoiceEmail=sendInvoiceEmail}={}) {
  if(preview) return false; // preview never sends mail or creates fiscal invoices
  const [row]=await sql`UPDATE cash_pickup_orders SET fulfillment_lock=NOW() WHERE id=${id} AND status IN ('pending','paid')
    AND NOT (customer_sent AND invoice_sent AND internal_sent)
    AND (fulfillment_lock IS NULL OR fulfillment_lock<NOW()-INTERVAL '5 minutes') RETURNING *`;
  if(!row) {
    const [existing]=await sql`SELECT customer_sent,invoice_sent,internal_sent FROM cash_pickup_orders WHERE id=${id}`;
    return !!(existing?.customer_sent&&existing?.invoice_sent&&existing?.internal_sent);
  }
  try {
    const invoice=row.invoice_number||await makeInvoice(row.session,row.items,sql);
    await sql`UPDATE cash_pickup_orders SET invoice_number=${invoice} WHERE id=${id}`;
    const pdf=row.invoice_pdf||Buffer.from(await makePdf(row.session,row.items,invoice,{requireLogo:true})).toString('base64');
    await sql`UPDATE cash_pickup_orders SET invoice_pdf=${pdf} WHERE id=${id}`;
    if(!row.customer_sent){await customerEmail(row.session,row.items);await sql`UPDATE cash_pickup_orders SET customer_sent=TRUE WHERE id=${id}`;}
    if(!row.invoice_sent){await invoiceEmail({...row.session,invoice_pdf_base64:pdf},row.items,invoice);await sql`UPDATE cash_pickup_orders SET invoice_sent=TRUE WHERE id=${id}`;}
    if(!row.internal_sent){await internalEmail(row.session,row.items);await sql`UPDATE cash_pickup_orders SET internal_sent=TRUE WHERE id=${id}`;}
    return true;
  } finally {await sql`UPDATE cash_pickup_orders SET fulfillment_lock=NULL WHERE id=${id}`;}
}
export async function changeCashStatus(sql,id,status) {
  if(!['paid','cancelled'].includes(status)) throw fail('Ungültiger Bestellstatus.',400);
  const [row]=await sql`WITH locked AS MATERIALIZED (
    SELECT * FROM cash_pickup_orders WHERE id=${id} AND status='pending' AND fulfillment_lock IS NULL FOR UPDATE
  ), stock AS MATERIALIZED (
    SELECT p.product_id,p.status,p.updated_at FROM products p,locked o WHERE p.product_id=ANY(o.product_ids) ORDER BY p.product_id FOR UPDATE OF p
  ), eligible AS (
    SELECT o.* FROM locked o WHERE ${status}<>'cancelled' OR (
      (SELECT COUNT(*) FROM stock)=cardinality(o.product_ids)
      AND NOT EXISTS(SELECT 1 FROM stock WHERE status<>'sold' OR updated_at<>o.claim_version))
  ), restored AS (
    UPDATE products p SET status='available',updated_at=NOW() FROM eligible o
    WHERE ${status}='cancelled' AND p.product_id=ANY(o.product_ids) RETURNING p.product_id
  ) UPDATE cash_pickup_orders SET status=${status},updated_at=NOW() WHERE id IN (SELECT id FROM eligible) RETURNING *`;
  if(!row) throw fail('Bestellung kann gerade nicht geändert werden. Prüfe, ob die Artikel verändert oder der E-Mail-Versand noch nicht abgeschlossen wurde.');
  return row;
}
// Preview-only, single existing sandbox order email verification. No fiscal invoice
// counter or internal email is used. The randomly generated order ID authorizes
// this narrow action, and the address must match the configured recipient.
export async function cashEmailTest(req,res){
  if(process.env.VERCEL_ENV!=='preview'||!cashPreviewSafe()||!process.env.CASH_TEST_ORDER_ID||!process.env.CASH_TEST_EMAIL)return res.status(404).end();
  res.setHeader('Cache-Control','no-store');
  if(req.method==='GET'){
    res.setHeader('Content-Type','text/html; charset=utf-8');
    return res.status(200).send('<!doctype html><html lang="de"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Abholbestellung E-Mail-Test</title><body style="font:18px system-ui;max-width:480px;margin:40px auto;padding:16px"><h1>Abholbestellung E-Mail-Test</h1><p>Versendet ausschließlich die freigegebene Testbestellung ohne Rechnungseintrag in der Live-Buchhaltung.</p><form method="post"><label>Testreferenz <input type="password" name="orderId" required></label><p><button>Test-E-Mails versenden</button></p></form></body></html>');
  }
  if(req.method!=='POST'||req.headers?.origin!=='https://'+process.env.VERCEL_URL)return res.status(403).json({error:'Nicht erlaubt.'});
  const body=typeof req.body==='string'?Object.fromEntries(new URLSearchParams(req.body)):req.body;
  const id=String(body?.orderId||'');
  if(id!==process.env.CASH_TEST_ORDER_ID)return res.status(403).json({error:'Nicht erlaubte Testreferenz.'});
  try{
    const {neon}=await import('@neondatabase/serverless');
    const sql=neon(process.env.DATABASE_URL);
    const email=process.env.CASH_TEST_EMAIL.toLowerCase();
    const [row]=await sql`SELECT id,session,items,customer_sent,invoice_sent,invoice_number FROM cash_pickup_orders WHERE id=${id} AND session->'customer_details'->>'email'=${email} AND status='pending'`;
    if(!row)return res.status(404).json({error:'Testbestellung nicht gefunden.'});
    if(row.customer_sent&&row.invoice_sent)return res.status(200).json({ok:true,alreadySent:true});
    const [locked]=await sql`UPDATE cash_pickup_orders SET fulfillment_lock=NOW() WHERE id=${id} AND (fulfillment_lock IS NULL OR fulfillment_lock<NOW()-INTERVAL '5 minutes') AND NOT (customer_sent AND invoice_sent) RETURNING *`;
    if(!locked)return res.status(409).json({error:'Testversand läuft bereits.'});
    try{
      const session={...locked.session,sandbox:true};
      const invoice=locked.invoice_number||'TEST-ABHOL-'+id.slice(-8).toUpperCase();
      const pdf=locked.invoice_pdf||Buffer.from(await createInvoicePdf(session,locked.items,invoice,{requireLogo:true})).toString('base64');
      await sql`UPDATE cash_pickup_orders SET invoice_number=${invoice},invoice_pdf=${pdf} WHERE id=${id}`;
      if(!locked.customer_sent){await sendCustomerOrderEmail(session,locked.items);await sql`UPDATE cash_pickup_orders SET customer_sent=TRUE WHERE id=${id}`;}
      if(!locked.invoice_sent){await sendInvoiceEmail({...session,invoice_pdf_base64:pdf},locked.items,invoice);await sql`UPDATE cash_pickup_orders SET invoice_sent=TRUE WHERE id=${id}`;}
      return res.status(200).json({ok:true,test:true,customerEmail:true,invoiceEmail:true});
    }finally{await sql`UPDATE cash_pickup_orders SET fulfillment_lock=NULL WHERE id=${id}`;}
  }catch(e){console.error('Cash test email failed',e.message);return res.status(502).json({error:'Testversand konnte nicht bestätigt werden.'});}
}

export async function cashCheckout(req,res) {
  if(req.method!=='POST') return res.status(405).json({error:'Methode nicht erlaubt.'});
  if(!['https://dragemor-pottery.de','https://www.dragemor-pottery.de',process.env.VERCEL_URL?'https://'+process.env.VERCEL_URL:null].filter(Boolean).includes(req.headers?.origin)) return res.status(403).json({error:'Unzulässige Anfrage.'});
  if(!cashPreviewSafe()||!process.env.DATABASE_URL||(!process.env.RESEND_API_KEY&&process.env.VERCEL_ENV!=='preview')) return res.status(503).json({error:'Barzahlung ist derzeit nicht verfügbar.'});
  try {
    validateCash(req.body);
    const {neon}=await import('@neondatabase/serverless');
    const sql=neon(process.env.DATABASE_URL);
    const row=await placeCashOrder(sql,req.body);
    if(row.status!=='pending') throw fail('Diese Bestellung wurde bereits abgeschlossen.');
    let emailed=false;
    try{emailed=await fulfillCash(sql,row.id,{preview:process.env.VERCEL_ENV==='preview'});}catch(e){console.error('Cash fulfillment failed',row.id,e.message);}
    return res.status(200).json({ok:true,orderId:row.id,emailed,preview:process.env.VERCEL_ENV==='preview'});
  } catch(e) {if(!e.status)console.error('Cash checkout error',e.message);return res.status(e.status||500).json({error:e.status?e.message:'Bestellung konnte nicht verarbeitet werden. Bitte versuche es erneut.'});}
}
