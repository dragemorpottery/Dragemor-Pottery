import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {validateCash,placeCashOrder,changeCashStatus,fulfillCash,cashPreviewSafe} from '../lib/cash-pickup.js';
import {issueCashCode, verifyCashCode} from '../lib/cash-verification.js';
import {reserveStripeStock} from '../lib/checkout-stock.js';
import {readFile} from 'node:fs/promises';
const db=new PGlite();
const sql=async(parts,...vals)=>(await db.query(parts.reduce((q,p,i)=>q+(i?'$'+i:'')+p,''),vals)).rows;
await db.exec("CREATE TABLE products (product_id TEXT PRIMARY KEY, name TEXT, price INTEGER, status TEXT, updated_at TIMESTAMPTZ DEFAULT NOW())");
const body=(id,extra={})=>({token:crypto.randomUUID(),delivery:'pickup',items:[{id,price:1}],email:crypto.randomUUID()+'@example.test',billing:{name:'Test Kunde',line1:'Teststraße 1',postal_code:'12345',city:'Teststadt'},...extra});
const secret='test-secret-'.repeat(4);
async function authorized(input){
  let code;
  await issueCashCode(sql,validateCash(input),{secret,ip:'192.0.2.1',send:async(_email,value)=>{code=value;}});
  return {...input,code};
}
const place=(input)=>placeCashOrder(sql,input,{secret});
test('cash is rejected for shipping, vouchers and invalid address',()=>{
  assert.throws(()=>validateCash(body('x',{delivery:'shipping'})),/Selbstabholung/);
  assert.throws(()=>validateCash(body('x',{voucherCode:'DRGTEST'})),/Online/);
  assert.throws(()=>validateCash(body('x',{email:'bad'})),/E-Mail/);
  assert.equal(cashPreviewSafe({VERCEL_ENV:'preview',DATABASE_URL:'live',PAYPAL_TEST_DATABASE_URL:'test'}),false);
});
test('cash pickup uses database price, blocks duplicate sales, retries and restores stock at cancellation',async()=>{
  await db.exec("INSERT INTO products VALUES ('cup','Tasse',2500,'available',NOW()),('bowl','Schale',3100,'available',NOW())");
  const input=await authorized(body('cup'));
  const order=await place(input);
  assert.equal(order.status,'pending');
  assert.equal(order.session.payment_status,'unpaid');
  assert.equal(order.session.amount_total,2500);
  assert.equal(order.session.total_details.amount_shipping,0);
  assert.equal((await sql`SELECT status FROM products WHERE product_id='cup'`)[0].status,'sold');
  assert.equal((await place(input)).id,order.id);
  await assert.rejects(place(await authorized(body('cup'))),/verfügbar/);
  await changeCashStatus(sql,order.id,'cancelled');
  assert.equal((await sql`SELECT status FROM products WHERE product_id='cup'`)[0].status,'available');
  const second=await place(await authorized(body('cup')));
  await changeCashStatus(sql,second.id,'paid');
  assert.equal((await sql`SELECT status FROM products WHERE product_id='cup'`)[0].status,'sold');
  await assert.rejects(changeCashStatus(sql,second.id,'cancelled'));
  const [prod]=await sql`SELECT updated_at::text AS version FROM products WHERE product_id='bowl'`;
  await reserveStripeStock(sql,[{id:'bowl',product:{amount:3100,stockVersion:prod.version}}]);
  await assert.rejects(place(await authorized(body('bowl'))),/reserviert/);
});
test('fulfillment sends all emails once, preview never sends',async()=>{
  await db.exec("INSERT INTO products VALUES ('plate','Teller',1800,'available',NOW())");
  const order=await place(await authorized(body('plate')));const sent=[];const deps={makeInvoice:async()=> 'DP-TEST',makePdf:async()=> Buffer.from('PDF'),customerEmail:async s=>sent.push(s.payment_status),invoiceEmail:async s=>sent.push(s.invoice_pdf_base64),internalEmail:async()=>sent.push('internal')};
  assert.equal(await fulfillCash(sql,order.id,{...deps,preview:true}),false);
  assert.equal(sent.length,0);
  assert.equal(await fulfillCash(sql,order.id,deps),true);
  assert.deepEqual(sent,['unpaid','UERG','internal']);
  assert.equal(await fulfillCash(sql,order.id,deps),true);
  assert.equal(sent.length,3);
});
test('cash UI is conditional and uses a separate submit',async()=>{
  const html=await readFile(new URL('../guest-shop.js',import.meta.url),'utf8');
  assert.match(html,/cashBox.hidden=!pickup/);
  assert.match(html,/if\(cartDelivery!=='pickup'/);
  assert.match(html,/provider=cash/);
});

test('code protects stock, binds all data, rejects wrong and expired codes and limits attempts',async()=>{
  await db.exec("INSERT INTO products VALUES ('guard','Teststück',1800,'available',NOW())");
  const input=body('guard');
  await assert.rejects(place({...input,code:'123456'}),/Code/);
  const auth=await authorized(input);
  const wrong=auth.code==='111111'?'222222':'111111';
  await assert.rejects(place({...auth,code:wrong}),/Code/);
  await assert.rejects(place({...auth,billing:{...auth.billing,city:'Andere Stadt'}}),/Code/);
  assert.equal((await sql`SELECT status FROM products WHERE product_id='guard'`)[0].status,'available');
  const order=await place(auth);
  assert.equal(order.status,'pending');
  assert.equal((await place(auth)).id,order.id);
  const expired=await authorized(body('guard'));
  await sql`UPDATE cash_verification SET expires_at=NOW()-INTERVAL '1 minute' WHERE id=${'cash_'+expired.token}`;
  await assert.rejects(place(expired),/Code/);
  const locked=await authorized(body('guard'));
  for(let i=0;i<5;i++)await assert.rejects(verifyCashCode(sql,validateCash(locked),locked.code==='000000'?'111111':'000000',{secret}),/Code/);
  await assert.rejects(place(locked),/Code/);
});
test('code requests rate limit by email',async()=>{
  const email='rate-limit@example.test';
  for(let i=0;i<3;i++)await authorized(body('guard',{email}));
  await assert.rejects(authorized(body('guard',{email})),/Zu viele/);
});

test('cancelled invoice remains intact, a separate negative document is generated and email retries are idempotent',async()=>{
  const {fulfillCashCancellation}=await import('../lib/cash-pickup.js');
  const {PDFDocument}=await import('pdf-lib');
  await db.exec("CREATE TABLE invoices (id BIGSERIAL PRIMARY KEY,invoice_number TEXT UNIQUE,stripe_session_id TEXT UNIQUE,customer_name TEXT,customer_email TEXT,customer_address TEXT,items JSONB,subtotal INTEGER,shipping INTEGER,total INTEGER); CREATE TABLE invoice_counters(year INTEGER PRIMARY KEY,last_number INTEGER)");
  const [row]=await sql`SELECT id FROM cash_pickup_orders WHERE status='cancelled' LIMIT 1`;
  await sql`INSERT INTO invoices(invoice_number,stripe_session_id,total) VALUES ('ORIGINAL-TEST',${row.id},2500)`;
  const sent=[];
  const deps={send:async(session,original,number,pdf)=>{
    assert.equal(original,'ORIGINAL-TEST');assert.notEqual(number,original);
    assert.ok((await PDFDocument.load(pdf)).getPageCount()>=1);
    sent.push(number);
  }};
  assert.equal(await fulfillCashCancellation(sql,row.id,{...deps,preview:true}),false);
  assert.equal(sent.length,0);
  assert.equal(await fulfillCashCancellation(sql,row.id,deps),true);
  assert.equal(await fulfillCashCancellation(sql,row.id,deps),true);
  assert.equal(sent.length,1);
  const receipts=await sql`SELECT invoice_number,stripe_session_id,total FROM invoices ORDER BY id`;
  assert.equal(receipts.length,2);
  assert.equal(receipts[0].total,2500);
  assert.equal(receipts[1].total,-2500);
  assert.equal(receipts[1].stripe_session_id,'cancel_'+row.id);
  const [stored]=await sql`SELECT cancellation_sent,cancellation_number,cancellation_pdf FROM cash_pickup_orders WHERE id=${row.id}`;
  assert.equal(stored.cancellation_sent,true);assert.equal(stored.cancellation_number,sent[0]);assert.ok(stored.cancellation_pdf);
});
