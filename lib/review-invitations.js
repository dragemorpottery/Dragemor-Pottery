import crypto from 'node:crypto';
import { neon } from '@neondatabase/serverless';
import { ensureReviewConsents, ensureReviewTable } from './review-schema.js';
import { settings as paypalSettings, paypalRequest } from './paypal.js';

const digest = value => crypto.createHash('sha256').update(value).digest('hex');
const timingEqual = (a,b) => crypto.timingSafeEqual(Buffer.from(digest(a),'hex'),Buffer.from(digest(b),'hex'));
const clean = (x,n) => typeof x==='string' ? x.trim().slice(0,n) : '';
const scope = () => process.env.VERCEL_ENV === 'production' ? 'production' : 'preview';
const VERSION='review-email-v2';
const ORIGIN='https://www.dragemor-pottery.de';
const sameOrigin=req=>req.headers.origin==='https://'+req.headers.host;
const admin=req=>{
  if(scope()!=='production'||!process.env.ADMIN_PASSWORD)return false;
  const token=String(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('dragemor_admin='))?.slice(15)||'';
  return timingEqual(token,crypto.createHmac('sha256',process.env.ADMIN_PASSWORD).update('dragemor-admin').digest('hex'));
};
const key=()=>process.env.REVIEW_INVITE_SECRET;
const previewIsolated=()=>!!process.env.PAYPAL_TEST_DATABASE_URL&&process.env.DATABASE_URL===process.env.PAYPAL_TEST_DATABASE_URL;
const enabled=()=>scope()==='production'&&process.env.REVIEW_INVITES_ENABLED==='true'&&!!key()&&!!process.env.CRON_SECRET&&!!process.env.RESEND_API_KEY&&!!process.env.DATABASE_URL;
const capability=(kind,id)=>crypto.createHmac('sha256',key()).update(kind+':'+id).digest('hex');


// Both providers prove possession of a one-time checkout capability. The recipient
// always comes from the verified paid invoice, never from browser-submitted email.
const invoiceEmail = row => clean(row?.customer_email,320).toLowerCase();
const validEmail = value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
async function verifiedInvoice(sql,body,stage){
  const sandbox=stage==='preview';
  if(body.provider==='stripe'){
    const id=clean(body.session,180), token=clean(body.token,64);
    if(!(sandbox?/^cs_test_[A-Za-z0-9_]+$/:/^cs_live_[A-Za-z0-9_]+$/).test(id)||!/^[a-f0-9]{64}$/.test(token))return null;
    const rows=await sql.query("SELECT id,created_at,customer_email FROM invoices WHERE stripe_session_id=$1 AND created_at>NOW()-INTERVAL '24 hours' LIMIT 2",[id]);
    const invoice=rows.length===1?rows[0]:null;
    if(!invoice||!validEmail(invoiceEmail(invoice)))return null;
    const stripeKey=sandbox?process.env.STRIPE_TEST_SECRET_KEY:process.env.STRIPE_SECRET_KEY;
    if(!stripeKey||!(sandbox?/^(sk|rk)_test_/:/^(sk|rk)_live_/).test(stripeKey))return null;
    const r=await fetch('https://api.stripe.com/v1/checkout/sessions/'+encodeURIComponent(id),{
      headers:{Authorization:'Bearer '+stripeKey},signal:AbortSignal.timeout(8000)
    });
    if(!r.ok)throw Error('Stripe consent check failed');
    const session=await r.json(),expected=session.metadata?.dragemor_review_token_hash;
    const paidEmail=clean(session.customer_details?.email||session.customer_email,320).toLowerCase();
    if(session.id!==id||session.livemode!==!sandbox||session.payment_status!=='paid'||
        typeof expected!=='string'||!/^[a-f0-9]{64}$/.test(expected)||!timingEqual(expected,digest(token))||
        paidEmail!==invoiceEmail(invoice))return null;
    return invoice;
  }
  if(body.provider==='paypal'){
    const id=clean(body.orderId,32),token=clean(body.token,64);
    if(!/^[A-Z0-9]{10,32}$/.test(id)||!/^[a-f0-9]{64}$/.test(token))return null;
    const rows=await sql.query("SELECT i.id,i.created_at,i.customer_email FROM invoices i JOIN paypal_orders p ON i.stripe_session_id='paypal_'||p.id WHERE p.id=$1 AND p.token_hash=$2 AND p.sandbox=$3 AND p.status='paid' AND p.capture_id IS NOT NULL AND i.created_at>NOW()-INTERVAL '24 hours' LIMIT 2",[id,digest(token),sandbox]);
    return rows.length===1&&validEmail(invoiceEmail(rows[0]))?rows[0]:null;
  }
  return null;
}
export async function serveReviewEmail(req,res,{connect=neon}={}){
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  const stage=scope(), body=req.body||{}, type=body.type;
  if(req.method!=='GET'&&req.method!=='POST')return res.status(405).json({error:'Methode nicht erlaubt.'});
  if(req.method==='POST'&&(!sameOrigin(req)||!String(req.headers['content-type']||'').startsWith('application/json')))return res.status(403).json({error:'Unzulässige Anfrage.'});
  const cron=req.query?.reviewCron==='1';
  const isAdmin=req.query?.reviewEmailAdmin==='1'||type==='review-email-admin-cancel';
  if(isAdmin&&!admin(req))return res.status(401).json({error:'Bitte in der Verwaltung anmelden.'});
  if(cron&&(!process.env.CRON_SECRET||!timingEqual(String(req.headers.authorization||''),'Bearer '+process.env.CRON_SECRET)))return res.status(401).json({error:'Nicht autorisiert.'});
  if(req.method==='GET'&&req.query?.reviewEmailAvailability==='1')return res.status(200).json({enabled:stage==='preview'?previewIsolated():enabled(),preview:stage==='preview'});
  try{
    const databaseUrl=stage==='preview'&&body.provider==='paypal'?process.env.PAYPAL_TEST_DATABASE_URL:process.env.DATABASE_URL;
    if(!databaseUrl)throw Error('Missing DB');
    if(cron&&!enabled())return res.status(200).json({enabled:false});
    if(stage==='preview'&&!previewIsolated())return res.status(503).json({error:'Die isolierte Testdatenbank ist noch nicht eingerichtet.'});
    const sql=connect(databaseUrl);await ensureReviewConsents(sql);
    if(cron){
      if(req.method!=='GET')return res.status(405).json({error:'Methode nicht erlaubt.'});
      await ensureReviewTable(sql);
      return res.status(200).json(await sendDue(sql));
    }
    if(req.method==='GET'){
      if(!isAdmin)return res.status(405).json({error:'Methode nicht erlaubt.'});
      const rows=await sql.query("SELECT c.id,i.invoice_number,c.consented_at,c.due_at,c.state,c.sent_at,c.failure_reason FROM review_email_consents c JOIN invoices i ON i.id::text=c.invoice_ref WHERE c.scope='production' ORDER BY c.consented_at DESC LIMIT 300",[]);
      return res.status(200).json({invitations:rows,enabled:enabled()});
    }
    if(type==='review-email-consent'){
      if(body.consent!==true)return res.status(400).json({error:'Bitte ausdrücklich zustimmen.'});
      if(stage==='preview'&&body.provider==='demo'){
        const ref='DEMO-CHECKOUT';
        const [demo]=await sql.query("INSERT INTO review_email_consents(scope,invoice_ref,consent_version,due_at) VALUES ('preview',$1,$2,NOW()+INTERVAL '14 days') ON CONFLICT(scope,invoice_ref) DO UPDATE SET consented_at=NOW(),due_at=NOW()+INTERVAL '14 days' RETURNING due_at",[ref,VERSION]);
        return res.status(200).json({success:true,preview:true,dueAt:demo.due_at});
      }
      if(stage==='production'&&!enabled())return res.status(503).json({error:'Die automatische Einladung ist noch nicht verfügbar.'});
      const invoice=await verifiedInvoice(sql,body,stage);
      if(!invoice)return res.status(409).json({error:'Die Bestellung konnte noch nicht sicher bestätigt werden. Bitte versuche es in wenigen Minuten erneut. Dein Kauf bleibt davon unberührt.'});
      const rows=await sql.query("INSERT INTO review_email_consents(scope,invoice_ref,consent_version,due_at) SELECT $3,id::text,$2,created_at+INTERVAL '14 days' FROM invoices WHERE id=$1 ON CONFLICT(scope,invoice_ref) DO NOTHING RETURNING id",[String(invoice.id),VERSION,stage]);
      if(!rows.length){
        const [existing]=await sql.query("SELECT state FROM review_email_consents WHERE scope=$2 AND invoice_ref=$1",[String(invoice.id),stage]);
        if(existing?.state==='withdrawn')return res.status(409).json({error:'Die Einwilligung wurde bereits widerrufen.'});
      }
      return res.status(200).json({success:true,preview:stage==='preview'});
    }
    if(type==='review-email-admin-cancel'){
      const id=clean(String(body.id||''),30);
      if(!/^\d+$/.test(id))return res.status(400).json({error:'Ungültige Einladung.'});
      const rows=await sql.query("UPDATE review_email_consents SET state='withdrawn' WHERE scope='production' AND id=$1::bigint AND state='queued' RETURNING id",[id]);
      return rows.length?res.status(200).json({success:true}):res.status(409).json({error:'Diese Einladung kann nicht mehr storniert werden.'});
    }
    return res.status(400).json({error:'Unbekannte Aktion.'});
  }catch(e){console.error('Review invitations:',e.code||e.name);return res.status(503).json({error:'Bewertungseinladungen sind momentan nicht verfügbar.'});}
}

async function stillPaid(row){
  // If a provider cannot confirm payment, fail closed. Refunded/disputed payments receive no invitation.
  if(/^cs_live_/.test(row.stripe_session_id)){
    if(!process.env.STRIPE_SECRET_KEY)return false;
    const url='https://api.stripe.com/v1/checkout/sessions/'+encodeURIComponent(row.stripe_session_id)+'?expand%5B%5D=payment_intent.latest_charge';
    const r=await fetch(url,{headers:{Authorization:'Bearer '+process.env.STRIPE_SECRET_KEY},signal:AbortSignal.timeout(8000)});
    if(!r.ok)throw Error('Stripe payment check failed');
    const s=await r.json(),c=s.payment_intent?.latest_charge;
    return s.payment_status==='paid'&&s.livemode===true&&c?.paid===true&&c?.refunded===false&&c?.disputed===false&&Number(c.amount_refunded)===0;
  }
  if(row.stripe_session_id.startsWith('paypal_')&&row.capture_id){
    const cfg=paypalSettings();
    if(cfg.sandbox||!cfg.secret||!cfg.clientId)return false;
    const c=await paypalRequest(cfg,'/v2/payments/captures/'+encodeURIComponent(row.capture_id));
    return c.status==='COMPLETED';
  }
  return false;
}
async function sendDue(sql){
  const rows=await sql.query("SELECT c.id,c.invoice_ref,i.stripe_session_id,i.customer_email,p.capture_id FROM review_email_consents c JOIN invoices i ON i.id::text=c.invoice_ref LEFT JOIN paypal_orders p ON i.stripe_session_id='paypal_'||p.id AND p.sandbox=false WHERE c.scope='production' AND c.state='queued' AND c.due_at<=NOW() ORDER BY c.due_at LIMIT 3",[]);
  const result={enabled:true,sent:0,skipped:0,failed:0};
  for(const row of rows){
    const id=String(row.id);
    // Lock just one invitation. A timeout after sending is never automatically retried.
    const claimed=await sql.query("UPDATE review_email_consents SET state='sending' WHERE id=$1::bigint AND scope='production' AND state='queued' RETURNING id",[id]);
    if(!claimed.length)continue;
    try{
      if(!await stillPaid(row)){
        await sql.query("UPDATE review_email_consents SET state='skipped',failure_reason='Zahlung nicht mehr bestätigt' WHERE id=$1::bigint",[id]);result.skipped++;continue;
      }
      const token=capability('review',id);
      // Do not duplicate an existing review or a manually issued invitation.
      const inserted=await sql.query("INSERT INTO shop_reviews(scope,invoice_ref,token_hash,expires_at) VALUES ('production',$1,$2,NOW()+INTERVAL '60 days') ON CONFLICT(scope,invoice_ref) DO NOTHING RETURNING id",[row.invoice_ref,digest(token)]);
      if(!inserted.length){
        await sql.query("UPDATE review_email_consents SET state='skipped',failure_reason='Bewertungslink bereits vorhanden' WHERE id=$1::bigint",[id]);result.skipped++;continue;
      }
      const link=ORIGIN+'/bewertungen.html#'+token;
      const response=await fetch('https://api.resend.com/emails',{method:'POST',signal:AbortSignal.timeout(8000),headers:{Authorization:'Bearer '+process.env.RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':'dragemor-review-email-'+id},body:JSON.stringify({from:'Dragemor Pottery <kontakt@dragemor-pottery.de>',to:[row.customer_email],reply_to:'kontakt@dragemor-pottery.de',subject:'Wie gefällt dir dein neues Lieblingsstück?',text:'Hallo,\n\nich hoffe, dein handgefertigtes Unikat ist gut bei dir angekommen. Wie gefällt es dir? Wenn du möchtest, teile deine Erfahrung mit Dragemor Pottery. Positive und kritische Rückmeldungen sind gleichermaßen willkommen.\n\nDein persönlicher Bewertungslink (60 Tage gültig):\n'+link+'\n\nDu erhältst diese einmalige E-Mail, weil du bei deiner Bestellung zugestimmt hast. Eine weitere Einladung zu dieser Bestellung wird nicht verschickt. Fragen oder Widerruf deiner Einwilligung: kontakt@dragemor-pottery.de.\n\nAlles Liebe\nFranca von Dragemor Pottery'})});
      const data=await response.json().catch(()=>({}));
      if(!response.ok||!data.id)throw Error('Mail not confirmed');
      await sql.query("UPDATE review_email_consents SET state='sent',sent_at=NOW(),provider_message_id=$2 WHERE id=$1::bigint",[id,data.id]);result.sent++;
    }catch(e){
      await sql.query("UPDATE review_email_consents SET state='failed',failure_reason='Technische Prüfung oder Versand unklar; keine automatische Wiederholung' WHERE id=$1::bigint",[id]);result.failed++;
      console.error('Review invitation send:',e.code||e.name);
    }
  }
  return result;
}
