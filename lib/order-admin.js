import crypto from 'node:crypto';
import { adminScope,isAdmin,validAdminOrigin } from './admin-session.js';
import { ensureOrderWorkflow,normalizeNotice,nextOrderState,orderMail } from './order-workflow.js';
import { createInvoicePdf } from './order-fulfillment.js';
const fail=(msg,status=400)=>Object.assign(Error(msg),{status});
const asId=value=>{const s=String(value??'');if(!/^[1-9][0-9]{0,18}$/.test(s))throw fail('Ungültige Bestellung.');return s;};
const validEmail=s=>typeof s==='string'&&s.length<=320&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
const field=(s,max)=>String(s??'').trim().slice(0,max);
async function getOrder(sql,id) {
  const rows=await sql`SELECT i.id::text AS id,i.invoice_number,i.stripe_session_id,i.created_at,i.customer_name,i.customer_email,i.customer_address,i.items,i.subtotal,i.shipping,i.total,
    COALESCE(w.delivery,CASE WHEN p.snapshot->>'delivery' IN ('shipping','pickup') THEN p.snapshot->>'delivery' WHEN i.shipping>0 THEN 'shipping' ELSE 'unknown' END) AS delivery,
    COALESCE(w.state,'review') AS state,w.tracking,w.appointment,w.stripe_invoice_pdf,p.invoice_pdf_base64 AS paypal_invoice_pdf,
    n.kind AS notice_kind,n.detail AS notice_detail,n.state AS notice_state,n.sent_at,n.created_at AS notice_created_at
    FROM invoices i LEFT JOIN shop_order_workflow w ON w.order_ref=i.stripe_session_id
    LEFT JOIN paypal_orders p ON i.stripe_session_id='paypal_'||p.id AND p.status='paid'
    LEFT JOIN shop_order_notices n ON n.order_ref=i.stripe_session_id WHERE i.id=${id}::bigint`;
  if(!rows.length)throw fail('Bestellung wurde nicht gefunden.',404);return rows[0];
}
function invoiceCopy(row,preview) {
  const items=Array.isArray(row.items)?row.items:JSON.parse(row.items||'[]');
  return {session:{id:row.stripe_session_id, payment_status:'paid',sandbox:preview, invoice_copy:true,
    metadata:{dragemor_delivery:row.delivery},invoice_date:row.created_at,amount_subtotal:Number(row.subtotal),amount_total:Number(row.total),
    total_details:{amount_shipping:Number(row.shipping),amount_discount:Math.max(0,Number(row.subtotal)+Number(row.shipping)-Number(row.total))},
    customer_details:{name:row.customer_name,email:row.customer_email},invoice_address_lines:String(row.customer_address||'').split('\n').filter(Boolean)},items};
}
async function sendNotice({row,kind,detail,preview,fetcher=fetch}) {
  if(preview)return;
  if(!validEmail(row.customer_email))throw fail('Keine gültige Bestell-E-Mail-Adresse hinterlegt.',409);
  if(!process.env.RESEND_API_KEY)throw fail('E-Mail-Versand nicht eingerichtet.',503);
  const mail=orderMail(kind,detail,row.invoice_number,row.customer_name);
  const key='dp-order-notice-'+crypto.createHash('sha256').update(row.stripe_session_id+'|'+kind).digest('hex');
  const response=await fetcher('https://api.resend.com/emails',{method:'POST',signal:AbortSignal.timeout(15000),headers:{
    Authorization:'Bearer '+process.env.RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':key},
    body:JSON.stringify({from:'Dragemor Pottery <kontakt@dragemor-pottery.de>',to:[row.customer_email],reply_to:'kontakt@dragemor-pottery.de',...mail})});
  if(!response.ok)throw fail('E-Mail-Versand wurde nicht bestätigt. Bitte Status prüfen; ein erneuter identischer Versuch ist nach zwei Minuten möglich.',502);
}
export async function orderAdmin(req,res,sql,{fetcher=fetch,env=process.env}={}) {
  res.setHeader('Cache-Control','private, no-store');res.setHeader('X-Robots-Tag','noindex');
  const scope=adminScope(env);
  if(!scope||!isAdmin(req,env))return res.status(401).json({error:'Bitte in der Verwaltung anmelden.'});
  const preview=scope==='preview';
  if(req.method!=='GET'&&req.method!=='POST')return res.status(405).json({error:'Methode nicht erlaubt.'});
  if(req.method==='POST'&&(!validAdminOrigin(req,env)||!String(req.headers['content-type']||'').startsWith('application/json')))return res.status(403).json({error:'Bitte die Änderung direkt in der Shopverwaltung vornehmen.'});
  try {
    await ensureOrderWorkflow(sql);
    if(req.method==='GET'&&req.query?.download==='1'){
      const row=await getOrder(sql,asId(req.query?.id));
      const saved=row.stripe_invoice_pdf||row.paypal_invoice_pdf;
      const copy=invoiceCopy(row,preview);
      const pdf=saved?Buffer.from(saved,'base64'):await createInvoicePdf(copy.session,copy.items,row.invoice_number);
      const name=String(row.invoice_number).replace(/[^A-Za-z0-9_-]/g,'');
      res.setHeader('Content-Type','application/pdf');res.setHeader('Content-Disposition',`attachment; filename="${saved?'Rechnung':'Rechnungskopie'}-${name}.pdf"`);
      return res.status(200).send(pdf);
    }
    if(req.method==='GET'){
      const search='%'+field(req.query?.search,100)+'%';
      const filter=['open','review','completed','all'].includes(req.query?.filter)?req.query.filter:'open';
      const offset=Math.min(100000,Math.max(0,Number.isSafeInteger(Number(req.query?.offset))?Number(req.query.offset):0));
      const rows=await sql`WITH orders AS (
        SELECT i.id::text AS id,i.invoice_number,i.created_at,i.customer_name,i.customer_email,i.customer_address,i.items,i.subtotal,i.shipping,i.total,
          CASE WHEN i.stripe_session_id LIKE 'paypal_%' THEN 'PayPal' ELSE 'Stripe' END AS payment,
          COALESCE(w.delivery,CASE WHEN p.snapshot->>'delivery' IN ('shipping','pickup') THEN p.snapshot->>'delivery' WHEN i.shipping>0 THEN 'shipping' ELSE 'unknown' END) AS delivery,
          COALESCE(w.state,'review') AS state,w.tracking,w.appointment,
          (w.stripe_invoice_pdf IS NOT NULL OR p.invoice_pdf_base64 IS NOT NULL) AS original_pdf,
          n.state AS notice_state,n.detail AS notice_detail,n.sent_at,n.created_at AS notice_created_at,
          (n.state='pending' AND n.created_at>NOW()-INTERVAL '23 hours' AND (n.attempt_at IS NULL OR n.attempt_at<NOW()-INTERVAL '2 minutes')) AS can_retry
        FROM invoices i LEFT JOIN shop_order_workflow w ON i.stripe_session_id=w.order_ref
        LEFT JOIN paypal_orders p ON i.stripe_session_id='paypal_'||p.id AND p.status='paid'
        LEFT JOIN shop_order_notices n ON n.order_ref=i.stripe_session_id
        WHERE (i.invoice_number ILIKE ${search} OR COALESCE(i.customer_name,'') ILIKE ${search} OR COALESCE(i.customer_email,'') ILIKE ${search})
      ) SELECT * FROM orders WHERE (${filter}='all' OR (${filter}='open' AND state IN ('paid','preparing','shipped','pickup_ready')) OR state=${filter}) ORDER BY created_at DESC,id DESC LIMIT 51 OFFSET ${offset}`;
      const count=await sql`SELECT COALESCE(w.state,'review') AS state,COUNT(*)::int AS count FROM invoices i LEFT JOIN shop_order_workflow w ON w.order_ref=i.stripe_session_id GROUP BY 1`;
      const pending=await sql`SELECT COUNT(*)::int AS count FROM paypal_orders p WHERE p.status='paid' AND NOT EXISTS(SELECT 1 FROM invoices i WHERE i.stripe_session_id='paypal_'||p.id)`;
      return res.status(200).json({preview,orders:rows.slice(0,50),hasMore:rows.length>50,counts:count,pendingPayPal:pending[0]?.count||0});
    }
    const body=req.body||{},row=await getOrder(sql,asId(body.id)),action=String(body.action||'');
    if(body.confirm!==true)throw fail('Bitte bestätige die Aktion.');
    const delivery=action==='activate'&&row.delivery==='unknown'?body.delivery:row.delivery;
    const next=nextOrderState(row.state,action,delivery);
    if(!next)throw fail('Diese Aktion ist für den aktuellen Status nicht möglich. Bitte aktualisieren.',409);
    if(action==='activate'||(action==='complete'&&row.state==='review')){
      const result=await sql`INSERT INTO shop_order_workflow(order_ref,delivery,state) VALUES (${row.stripe_session_id},${delivery},${next})
        ON CONFLICT(order_ref) DO UPDATE SET delivery=EXCLUDED.delivery,state=EXCLUDED.state,updated_at=NOW()
        WHERE shop_order_workflow.state='review' RETURNING order_ref`;
      if(!result.length)throw fail('Status wurde inzwischen geändert.',409);
      return res.status(200).json({ok:true,state:next,preview});
    }
    if(action==='prepare'||action==='complete'){
      const result=await sql`UPDATE shop_order_workflow SET state=${next},updated_at=NOW()
        WHERE order_ref=${row.stripe_session_id} AND state=${row.state}
        AND NOT EXISTS(SELECT 1 FROM shop_order_notices WHERE order_ref=${row.stripe_session_id} AND state='pending') RETURNING order_ref`;
      if(!result.length)throw fail('Status wurde inzwischen geändert oder eine E-Mail ist noch offen.',409);
      return res.status(200).json({ok:true,state:next,preview});
    }
    if(action!=='notify')throw fail('Unbekannte Aktion.');
    if(!preview&&!validEmail(row.customer_email))throw fail('Keine gültige Bestell-E-Mail-Adresse hinterlegt.',409);
    const detail=normalizeNotice(delivery,body.detail);
    await sql`INSERT INTO shop_order_notices(order_ref,kind,detail)
      SELECT order_ref,${delivery},${detail} FROM shop_order_workflow WHERE order_ref=${row.stripe_session_id} AND state IN ('paid','preparing') AND delivery=${delivery}
      ON CONFLICT(order_ref) DO NOTHING`;
    const lock=await sql`UPDATE shop_order_notices SET attempt_at=NOW() WHERE order_ref=${row.stripe_session_id} AND kind=${delivery} AND detail=${detail}
      AND state='pending' AND created_at>NOW()-INTERVAL '23 hours' AND (attempt_at IS NULL OR attempt_at<NOW()-INTERVAL '2 minutes')
      AND EXISTS(SELECT 1 FROM shop_order_workflow w WHERE w.order_ref=${row.stripe_session_id} AND w.state IN ('paid','preparing'))
      RETURNING order_ref`;
    if(!lock.length)throw fail('Die Benachrichtigung wurde bereits ausgelöst, enthält andere Angaben oder wartet auf Prüfung. Bitte kein zweites Mal manuell senden.',409);
    await sendNotice({row,kind:delivery,detail,preview,fetcher});
    const result=await sql`WITH sent AS (UPDATE shop_order_notices SET state='sent',sent_at=NOW() WHERE order_ref=${row.stripe_session_id} AND state='pending' RETURNING order_ref)
      UPDATE shop_order_workflow SET state=${next},tracking=${delivery==='shipping'?detail:null},appointment=${delivery==='pickup'?detail:null},updated_at=NOW()
      WHERE order_ref IN (SELECT order_ref FROM sent) RETURNING order_ref`;
    if(!result.length)throw fail('E-Mail-Status muss geprüft werden.',502);
    return res.status(200).json({ok:true,state:next,preview,notice:preview?'simulated':'accepted'});
  } catch(e) {
    console.error('Bestellverwaltung', {status:e.status||500,code:e.code||null});
    return res.status(e.status||500).json({error:e.status?e.message:'Die Bestellverwaltung konnte gerade nicht verarbeitet werden.'});
  }
}
