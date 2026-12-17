// Auxiliary operational state, independent from the invoice ledger and payments.
export async function ensureOrderWorkflow(sql) {
  await sql`CREATE TABLE IF NOT EXISTS shop_order_workflow (
    order_ref TEXT PRIMARY KEY, delivery TEXT NOT NULL CHECK(delivery IN ('shipping','pickup','unknown')),
    state TEXT NOT NULL CHECK(state IN ('review','paid','preparing','shipped','pickup_ready','completed')),
    tracking TEXT, appointment TEXT, stripe_invoice_pdf TEXT, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;
  await sql`CREATE TABLE IF NOT EXISTS shop_order_notices (
    order_ref TEXT PRIMARY KEY REFERENCES shop_order_workflow(order_ref),
    kind TEXT NOT NULL CHECK(kind IN ('shipping','pickup')), detail TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','sent')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), attempt_at TIMESTAMPTZ, sent_at TIMESTAMPTZ
  )`;
}
export function invoiceDelivery(session) {
  const d=session?.metadata?.dragemor_delivery;
  if(d==='pickup'||d==='shipping')return d;
  return Number(session?.total_details?.amount_shipping)>0?'shipping':'unknown';
}
export async function preserveStripePdf(sql,session,makePdf) {
  await ensureOrderWorkflow(sql);
  const existing=await sql`SELECT stripe_invoice_pdf FROM shop_order_workflow WHERE order_ref=${session.id}`;
  if(existing[0]?.stripe_invoice_pdf)return existing[0].stripe_invoice_pdf;
  const invoice=await sql`SELECT created_at FROM invoices WHERE stripe_session_id=${session.id}`;
  if(!invoice.length)throw Error('Rechnung fehlt.');
  const pdf=(await makePdf()).toString('base64');
  // Never infer that a historical order is still open. Register as review if it predates the new workflow.
  await sql`INSERT INTO shop_order_workflow (order_ref,delivery,state,stripe_invoice_pdf)
    VALUES (${session.id},${invoiceDelivery(session)},'review',${pdf})
    ON CONFLICT(order_ref) DO UPDATE SET stripe_invoice_pdf=COALESCE(shop_order_workflow.stripe_invoice_pdf,EXCLUDED.stripe_invoice_pdf)`;
  return (await sql`SELECT stripe_invoice_pdf FROM shop_order_workflow WHERE order_ref=${session.id}`)[0].stripe_invoice_pdf;
}
export function normalizeNotice(kind,detail) {
  const value=typeof detail==='string'?detail.trim():'';
  if(kind==='shipping'){
    if(!/^[A-Za-z0-9]{8,40}$/.test(value))throw Object.assign(Error('Bitte eine gültige DHL-Sendungsnummer ohne Leerzeichen eingeben.'),{status:400});
    return value;
  }
  if(kind==='pickup'){
    if(value.length>120||/[\x00-\x1f]/.test(value))throw Object.assign(Error('Bitte Abholtermin als kurzen Text eingeben.'),{status:400});
    return value;
  }
  throw Object.assign(Error('Unbekannte Versandart.'),{status:400});
}
export function nextOrderState(state,action,delivery){
  if(action==='activate'&&state==='review'&&['shipping','pickup'].includes(delivery))return 'paid';
  if(action==='prepare'&&state==='paid')return 'preparing';
  if(action==='complete'&&['review','shipped','pickup_ready'].includes(state))return 'completed';
  if(action==='notify'&&['paid','preparing'].includes(state)&&delivery==='shipping')return 'shipped';
  if(action==='notify'&&['paid','preparing'].includes(state)&&delivery==='pickup')return 'pickup_ready';
  return null;
}
export function orderMail(kind,detail,invoiceNumber,customerName){
  const name=String(customerName||'').trim().split(/\s+/)[0];
  const greeting=name?'Hallo '+name+',':'Hallo,';
  const base=greeting+'\n\n';
  const end='\n\nAlles Liebe\nFranca\nDragemor Pottery\nwww.dragemor-pottery.de';
  if(kind==='shipping')return {subject:'Dein Lieblingsstück ist unterwegs ♡',text:base+'dein Unikat ist nun auf dem Weg zu dir.\n\nRechnung: '+invoiceNumber+'\nDHL-Sendungsnummer: '+detail+'\nSendungsverfolgung: https://www.dhl.de/de/privatkunden/dhl-sendungsverfolgung.html?piececode='+encodeURIComponent(detail)+end};
  return {subject:'Dein Lieblingsstück ist abholbereit ♡',text:base+'dein Unikat steht zur kostenlosen Selbstabholung in Tielen für dich bereit.\n\nRechnung: '+invoiceNumber+'\n'+(detail?'Unser vereinbarter Abholtermin: '+detail:'Antworte mir bitte auf diese E-Mail, damit wir einen passenden Abholtermin vereinbaren.')+'\nBitte komm erst nach persönlicher Terminabsprache vorbei.'+end};
}
