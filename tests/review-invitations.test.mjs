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
  const vars={VERCEL_ENV:'production',DATABASE_URL:'fixture-live',PAYPAL_TEST_DATABASE_URL:'fixture-paypal-test',REVIEW_INVITES_ENABLED:'true',REVIEW_INVITE_SECRET:'test-only-key',RESEND_API_KEY:'fake-resend',CRON_SECRET:'test-cron',STRIPE_SECRET_KEY:'sk_live_fixture',STRIPE_TEST_SECRET_KEY:'sk_test_fixture',ADMIN_PASSWORD:'fake-admin'};
  const previous=Object.fromEntries(Object.keys(vars).map(k=>[k,process.env[k]]));
  Object.assign(process.env,vars);
  const oldFetch=globalThis.fetch;
  const live=new PGlite(),sandbox=new PGlite();
  t.after(async()=>{globalThis.fetch=oldFetch;for(const [k,v] of Object.entries(previous))v===undefined?delete process.env[k]:process.env[k]=v;await live.close();await sandbox.close();});
  const adapter=db=>({query:async (q,p=[]) => (await db.query(q,p)).rows});
  const connect=url=>{assert.ok(['fixture-live','fixture-paypal-test'].includes(url));return adapter(url==='fixture-live'?live:sandbox);};
  for(const db of [live,sandbox]){
    await db.exec("CREATE TABLE invoices (id BIGSERIAL PRIMARY KEY,invoice_number TEXT,stripe_session_id TEXT UNIQUE,customer_email TEXT,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()); CREATE TABLE paypal_orders(id TEXT PRIMARY KEY,token_hash TEXT,sandbox BOOLEAN,status TEXT,capture_id TEXT);");
    await ensureReviewConsents(adapter(db));await ensureReviewTable(adapter(db));
  }
  await live.query("INSERT INTO invoices(invoice_number,stripe_session_id,customer_email) VALUES ('TEST-1','cs_live_fixture','fixture@example.test'),('TEST-2','cs_live_other','other@example.test')");
  await sandbox.query("INSERT INTO invoices(invoice_number,stripe_session_id,customer_email) VALUES ('TEST-PREVIEW','cs_test_fixture','fixture@example.test')");
  const token='a'.repeat(64), ppId='PAYPALTEST123';
  await sandbox.query("INSERT INTO invoices(invoice_number,stripe_session_id,customer_email) VALUES ('PAYPAL-TEST',$1,'fixture@example.test')",['paypal_'+ppId]);
  await sandbox.query("INSERT INTO paypal_orders VALUES ($1,$2,true,'paid','CAPTURETEST123')",[ppId,hash(token)]);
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
    assert.equal(url,'https://api.resend.com/emails');assert.equal(options.headers['Idempotency-Key'],'dragemor-review-email-1');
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
  assert.equal((await call(consent(ppProof))).data.preview,true);
  assert.equal((await call(consent(ppProof))).status,200);
  assert.equal((await sandbox.query("SELECT count(*)::int AS n FROM review_email_consents WHERE scope='preview'")).rows[0].n,2);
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
});
