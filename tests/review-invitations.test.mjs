import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { serveReviewEmail } from '../lib/review-invitations.js';
import { serveReviews } from '../lib/reviews.js';
import { ensureReviewConsents, ensureReviewTable } from '../lib/review-schema.js';

const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const adminCookie=()=> 'dragemor_admin='+crypto.createHmac('sha256',process.env.ADMIN_PASSWORD).update('dragemor-admin').digest('hex');
const host='shop.example.test';
const consent=proof=>({type:'review-email-consent',...proof,consent:true});
const stripeToken='c'.repeat(64),otherStripeToken='d'.repeat(64),sandboxStripeToken='e'.repeat(64);

test('review invitation workflow uses the correct invoice, keeps tests isolated and sends at most once',async t=>{
  const vars={VERCEL_ENV:'production',DATABASE_URL:'fixture-live',PAYPAL_TEST_DATABASE_URL:'fixture-paypal-test',REVIEW_INVITES_ENABLED:'true',REVIEW_INVITE_SECRET:'test-only-key',RESEND_API_KEY:'fake-resend',CRON_SECRET:'test-cron',STRIPE_SECRET_KEY:'sk_live_fixture',STRIPE_TEST_SECRET_KEY:'sk_test_fixture',ADMIN_PASSWORD:'fake-admin',PAYPAL_ENV:'live',PAYPAL_CLIENT_ID:'fake-paypal-id',PAYPAL_CLIENT_SECRET:'fake-paypal-secret'};
  const previous=Object.fromEntries(Object.keys(vars).map(k=>[k,process.env[k]]));
  Object.assign(process.env,vars);
  const oldFetch=globalThis.fetch;
  const live=new PGlite(),sandbox=new PGlite();
  t.after(async()=>{globalThis.fetch=oldFetch;for(const [k,v] of Object.entries(previous))v===undefined?delete process.env[k]:process.env[k]=v;await live.close();await sandbox.close();});
  const adapter=db=>({query:async (q,p=[]) => (await db.query(q,p)).rows});
  const connect=url=>{assert.ok(['fixture-live','fixture-paypal-test'].includes(url));return adapter(url==='fixture-live'?live:sandbox);};
  for(const db of [live,sandbox]){
    await db.exec("CREATE TABLE invoices (id BIGSERIAL PRIMARY KEY,invoice_number TEXT,stripe_session_id TEXT UNIQUE,customer_email TEXT,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()); CREATE TABLE paypal_orders(id TEXT PRIMARY KEY,token_hash TEXT,sandbox BOOLEAN,status TEXT,capture_id TEXT,paid_session JSONB);");
    await ensureReviewConsents(adapter(db));await ensureReviewTable(adapter(db));
  }
  await live.query("INSERT INTO invoices(invoice_number,stripe_session_id,customer_email) VALUES ('TEST-1','cs_live_fixture','fixture@example.test'),('TEST-2','cs_live_other','other@example.test')");
  await sandbox.query("INSERT INTO invoices(invoice_number,stripe_session_id,customer_email) VALUES ('TEST-PREVIEW','cs_test_fixture','fixture@example.test')");
  const token='a'.repeat(64), ppId='PAYPALTEST123';
  const paidSession=(id,email='fixture@example.test')=>JSON.stringify({id:'paypal_'+id,payment_status:'paid',invoice_date:new Date().toISOString(),customer_details:{email}});
  await sandbox.query("INSERT INTO paypal_orders VALUES ($1,$2,true,'paid','CAPTURETEST123',$3::jsonb)",[ppId,hash(token),paidSession(ppId)]);
  const sent=[];
  globalThis.fetch=async (url,options)=>{
    if(String(url).startsWith('https://api.stripe.com/v1/checkout/sessions/')){
      const id=String(url).split('/').pop().split('?')[0];
      const sandboxPayment=id==='cs_test_fixture';
      assert.equal(options.headers.Authorization,sandboxPayment?'Bearer sk_test_fixture':'Bearer sk_live_fixture');
      const proofToken=sandboxPayment?sandboxStripeToken:id==='cs_live_other'?otherStripeToken:stripeToken;
      const email=id==='cs_live_other'?'other@example.test':'fixture@example.test';
      return new Response(JSON.stringify({id,livemode:!sandboxPayment,payment_status:'paid',customer_details:{email},
        metadata:{dragemor_review_token_hash:hash(proofToken)},payment_intent:{latest_charge:{paid:true,refunded:false,disputed:false,amount_refunded:0}}}),{status:200});
    }
    if(url==='https://api-m.paypal.com/v1/oauth2/token')return new Response(JSON.stringify({access_token:'fake-paypal-token',expires_in:300}),{status:200});
    if(url==='https://api-m.paypal.com/v2/payments/captures/CAPTURELIVE123')return new Response(JSON.stringify({status:'COMPLETED'}),{status:200});
    assert.equal(url,'https://api.resend.com/emails');assert.match(options.headers['Idempotency-Key'],/^dragemor-review-email-\d+$/);
    sent.push(JSON.parse(options.body));return new Response(JSON.stringify({id:'simulated-message'}),{status:200});
  };
  async function call(body,query={},headers={},method='POST',handler=serveReviewEmail){
    const req={method,query,body,headers:{host,origin:'https://'+host,'content-type':'application/json',...headers}};
    const res={code:200,setHeader(){},status(code){this.code=code;return this;},json(data){return {status:this.code,data};}};
    return handler(req,res,{connect});
  }
  const proof={provider:'stripe',session:'cs_live_fixture',token:stripeToken};
  const cron=()=>call({}, {reviewCron:'1'},{authorization:'Bearer test-cron'},'GET');
  assert.equal((await call(consent({...proof,token:'f'.repeat(64)}))).status,409);
  assert.equal((await call(consent({provider:'stripe',session:'cs_live_fixture'}))).status,409);
  assert.equal((await call({...consent(proof),consent:false})).status,400);
  assert.equal((await call(consent({provider:'stripe',session:'cs_test_fixture',token:sandboxStripeToken}))).status,409);
  assert.equal((await call(consent(proof),{},{origin:'https://evil.example'})).status,403);
  process.env.REVIEW_INVITES_ENABLED='false';
  assert.equal((await call({}, {reviewEmailAvailability:'1'},{},'GET')).data.enabled,false);
  assert.equal((await call(consent(proof))).status,503);
  process.env.REVIEW_INVITES_ENABLED='true';
  assert.equal((await call(consent(proof))).status,200);
  // An attacker-supplied recipient is ignored; the verified invoice owns the address.
  assert.equal((await call({...consent(proof),email:'attacker@example.test'})).status,200);
  let rows=(await live.query("SELECT c.invoice_ref,i.stripe_session_id,(c.due_at-i.created_at)=INTERVAL '14 days' AS correct_due FROM review_email_consents c JOIN invoices i ON c.invoice_ref=i.id::text WHERE c.scope='production'")).rows;
  assert.equal(rows.length,1);assert.equal(rows[0].stripe_session_id,'cs_live_fixture');assert.equal(rows[0].correct_due,true);
  assert.equal((await cron()).data.sent,0);assert.equal(sent.length,0);
  // A test checkout uses only the matching sandbox invoice, never a production consent.
  process.env.VERCEL_ENV='preview';
  assert.equal((await call(consent({provider:'stripe',session:'cs_test_fixture',token:sandboxStripeToken}))).status,503);
  process.env.DATABASE_URL='fixture-paypal-test';
  assert.equal((await call(consent(proof))).status,409);
  assert.equal((await call(consent({provider:'stripe',session:'cs_test_fixture',token:sandboxStripeToken}))).data.preview,true);
  const ppProof={provider:'paypal',orderId:ppId,token};
  assert.equal((await call(consent({...ppProof,token:'b'.repeat(64)}))).status,409);
  await sandbox.query("UPDATE paypal_orders SET status='created' WHERE id=$1",[ppId]);
  assert.equal((await call(consent(ppProof))).status,409);
  await sandbox.query("UPDATE paypal_orders SET status='paid' WHERE id=$1",[ppId]);
  // Capture is complete but the invoice webhook has not arrived yet.
  assert.equal((await sandbox.query("SELECT count(*)::int AS n FROM invoices WHERE stripe_session_id=$1",['paypal_'+ppId])).rows[0].n,0);
  assert.equal((await call(consent(ppProof))).data.preview,true);
  await sandbox.query("INSERT INTO invoices(invoice_number,stripe_session_id,customer_email) VALUES ('PAYPAL-TEST',$1,'fixture@example.test')",['paypal_'+ppId]);
  assert.equal((await call(consent(ppProof))).status,200);
  assert.equal((await sandbox.query("SELECT count(*)::int AS n FROM review_email_consents WHERE invoice_ref=$1",['paypal_'+ppId])).rows[0].n,1);
  // A prior invoice-keyed consent may not create a second record.
  const legacyId='PAYPALLEGACY123';
  await sandbox.query("INSERT INTO paypal_orders VALUES ($1,$2,true,'paid','CAPTUREOLD123',$3::jsonb)",[legacyId,hash(token),paidSession(legacyId)]);
  const legacyInvoice=(await sandbox.query("INSERT INTO invoices(invoice_number,stripe_session_id,customer_email) VALUES ('PAYPAL-LEGACY',$1,'fixture@example.test') RETURNING id",['paypal_'+legacyId])).rows[0];
  await sandbox.query("INSERT INTO review_email_consents(scope,invoice_ref,consent_version,due_at) VALUES ('preview',$1,'review-email-v2',NOW()+INTERVAL '14 days')",[String(legacyInvoice.id)]);
  assert.equal((await call(consent({provider:'paypal',orderId:legacyId,token}))).status,200);
  assert.equal((await sandbox.query("SELECT count(*)::int AS n FROM review_email_consents WHERE invoice_ref=$1",['paypal_'+legacyId])).rows[0].n,0);
  assert.equal((await sandbox.query("SELECT count(*)::int AS n FROM review_email_consents WHERE scope='preview'")).rows[0].n,3);
  assert.equal((await cron()).data.enabled,false);assert.equal(sent.length,0);
  // The due job checks the paid state and tolerates repeated or competing runs.
  process.env.VERCEL_ENV='production';process.env.DATABASE_URL='fixture-live';
  assert.equal((await call({}, {reviewCron:'1'},{},'GET')).status,401);
  await live.query("UPDATE review_email_consents SET due_at=NOW()-INTERVAL '1 second' WHERE scope='production'");
  const outcomes=await Promise.all([cron(),cron()]);
  assert.equal(outcomes.reduce((n,r)=>n+r.data.sent,0),1);
  assert.equal((await cron()).data.sent,0);assert.equal(sent.length,1);
  assert.deepEqual(sent[0].to,['fixture@example.test']);
  const reviewToken=sent[0].text.match(/bewertungen\.html#([a-f0-9]{64})/)[1];
  assert.equal((await live.query("SELECT state FROM review_email_consents WHERE scope='production'")).rows[0].state,'sent');
  const admin={cookie:adminCookie()};
  assert.equal((await call({type:'reviews-invite',invoice:'TEST-1'},{},admin,'POST',serveReviews)).status,409);
  const review={type:'reviews-submit',token:reviewToken,name:'Test',body:'Eine Testbewertung',rating:5,publishConsent:true};
  assert.equal((await call(review,{}, {},'POST',serveReviews)).status,200);
  assert.equal((await call(review,{}, {},'POST',serveReviews)).status,400);
  // A withdrawn consent can neither be recreated nor be dispatched.
  const second=consent({provider:'stripe',session:'cs_live_other',token:otherStripeToken});
  assert.equal((await call(second)).status,200);
  const id=(await live.query("SELECT id FROM review_email_consents WHERE scope='production' AND invoice_ref='2'")).rows[0].id;
  assert.equal((await call({type:'review-email-admin-cancel',id:String(id)},{},admin)).status,200);
  assert.equal((await call(second)).status,409);
  await live.query("UPDATE review_email_consents SET due_at=NOW()-INTERVAL '1 second' WHERE scope='production'");
  assert.equal((await cron()).data.sent,0);assert.equal(sent.length,1);
  // Live PayPal consent is durably queued before invoicing. No mail can leave without the matching invoice.
  const livePP='PAYPALLIVE123', livePPToken='1'.repeat(64), ppLiveProof={provider:'paypal',orderId:livePP,token:livePPToken};
  await live.query("INSERT INTO paypal_orders VALUES ($1,$2,false,'paid','CAPTURELIVE123',$3::jsonb)",[livePP,hash(livePPToken),paidSession(livePP,'paypal@example.test')]);
  assert.equal((await call(consent(ppLiveProof))).status,200);
  const adminList=await call({}, {reviewEmailAdmin:'1'},admin,'GET');
  assert.ok(adminList.data.invitations.some(row=>row.invoice_number==='PayPal – Rechnung in Bearbeitung'));
  await live.query("UPDATE review_email_consents SET due_at=NOW()-INTERVAL '1 second' WHERE invoice_ref=$1",['paypal_'+livePP]);
  assert.equal((await cron()).data.sent,0);assert.equal(sent.length,1);
  const ppInvoice=(await live.query("INSERT INTO invoices(invoice_number,stripe_session_id,customer_email) VALUES ('PAYPAL-LIVE',$1,'paypal@example.test') RETURNING id",['paypal_'+livePP])).rows[0];
  assert.equal((await call(consent(ppLiveProof))).status,200);
  assert.equal((await cron()).data.sent,1);assert.equal(sent.length,2);
  assert.deepEqual(sent[1].to,['paypal@example.test']);
  assert.equal((await live.query("SELECT count(*)::int AS n FROM shop_reviews WHERE invoice_ref=$1",[String(ppInvoice.id)])).rows[0].n,1);
  assert.equal((await call({type:'reviews-invite',invoice:'PAYPAL-LIVE'},{},admin,'POST',serveReviews)).status,409);
  assert.equal((await cron()).data.sent,0);
});
