import test from 'node:test';
import assert from 'node:assert/strict';
import { deliveryMethod, shippingCents, applyStripeDelivery, pickupBilling, pickupWhatsApp, pickupEmailText } from '../lib/delivery.js';
import { paypalCheckout, paidSession } from '../lib/paypal.js';
import { sendCustomerOrderEmail, sendInternalOrderEmail } from '../lib/order-fulfillment.js';

const billing={name:'Test Kunde',line1:'Teststraße 1',postal_code:'12345',city:'Teststadt'};
const cfg={enabled:true,sandbox:true,clientId:'test',merchantId:'TESTMERCHANT'};
test('shipping threshold, pickup and invalid input; Stripe parameters',()=>{
  for(const [subtotal,method,shipping] of [[6499,'shipping',699],[6500,'shipping',0],[6800,'shipping',0],[100,'pickup',0],[6500,'pickup',0]]){
    assert.equal(shippingCents(subtotal,method),shipping);
    const params=new URLSearchParams();
    assert.equal(applyStripeDelivery(params,subtotal,method),shipping);
    assert.equal(params.get('metadata[dragemor_delivery]'),method);
    if(method==='pickup'){
      assert.equal(params.get('billing_address_collection'),'required');
      assert.equal(params.has('shipping_address_collection[allowed_countries][0]'),false);
      assert.match(params.get('custom_text[submit][message]'),/Selbstabholung/);
    }else{
      assert.equal(params.get('shipping_options[0][shipping_rate_data][fixed_amount][amount]'),String(shipping));
      assert.equal(params.get('shipping_address_collection[allowed_countries][0]'),'DE');
    }
  }
  assert.equal(deliveryMethod(undefined),'shipping');
  assert.throws(()=>deliveryMethod('free'));
  assert.throws(()=>pickupBilling({...billing,postal_code:'abc'}));
});
async function createPayPal(subtotal,delivery,extra={}){
  let payload,snapshot;
  const sql=async(parts,...vals)=>{
    const q=parts.join('?');
    if(q.includes('SELECT product_id, name, price'))return [{product_id:'test-1',name:'Teststück',price:subtotal,status:'available',version:'2026-12-17T00:00:00Z'}];
    if(q.includes('SELECT code, balance, status'))return [{code:'DRGTEST',balance:1500,status:'active',reserved:false}];
    if(q.includes('INSERT INTO paypal_orders'))snapshot=JSON.parse(vals.find(v=>typeof v==='string'&&v.startsWith('{"items"')));
    return [];
  };
  const res={setHeader(){},status(n){this.code=n;return this;},json(v){this.body=v;return this;}};
  const req={method:'POST',headers:{origin:'https://dragemor-pottery.de','content-type':'application/json'},body:{action:'create',items:[{id:'test-1',price:1}],delivery,total:1,...extra}};
  await paypalCheckout(req,res,{cfg,sql,api:async(_cfg,_path,opt)=>{payload=opt.body;return {id:'TESTORDER123456',links:[{rel:'approve',href:'https://www.sandbox.paypal.com/checkoutnow?token=TESTORDER123456'}]};}});
  return {res,payload,snapshot};
}
test('PayPal trusts database price, not client price; snapshots shipping incl. voucher threshold and pickup',async()=>{
  for(const [subtotal,method,shipping] of [[6499,'shipping',699],[6500,'shipping',0],[6501,'shipping',0],[2000,'pickup',0]]){
    const {res,payload,snapshot}=await createPayPal(subtotal,method,{voucherCode:'DRGTEST',...(method==='pickup'?{billing}:{})});
    assert.equal(res.code,200);
    assert.equal(snapshot.shipping,shipping);
    assert.equal(snapshot.total,subtotal+shipping-1500);
    assert.equal(payload.purchase_units[0].amount.breakdown.shipping.value,(shipping/100).toFixed(2));
    assert.equal(payload.payment_source.paypal.experience_context.shipping_preference,method==='pickup'?'NO_SHIPPING':'GET_FROM_FILE');
    if(method==='pickup'){
      const id='TESTORDER123456',checkout_id='test-checkout'; const total=(snapshot.total/100).toFixed(2);
      const order={id,intent:'CAPTURE',payer:{email_address:'test@example.test'},purchase_units:[{custom_id:checkout_id,payee:{merchant_id:cfg.merchantId},amount:{currency_code:'EUR',value:total},payments:{captures:[{id:'TESTCAPTURE1234',status:'COMPLETED',final_capture:true,amount:{currency_code:'EUR',value:total}}]}}]};
      const session=paidSession(order,{id,checkout_id,snapshot},cfg);
      assert.equal(session.metadata.dragemor_delivery,'pickup');
      assert.equal(session.total_details.amount_shipping,0);
      assert.equal(session.customer_details.address.city,billing.city);
      assert.equal(session.customer_details.email,'test@example.test');
    }
  }
  const missing=await createPayPal(2000,'pickup');assert.equal(missing.res.code,400);
  const zero=await createPayPal(1500,'pickup',{billing,voucherCode:'DRGTEST'});assert.equal(zero.res.code,400);assert.equal(zero.payload,undefined);
});
test('pickup/customer and internal emails clearly identify collection and do not promise parcel shipment',async()=>{
  const original=globalThis.fetch, messages=[];
  globalThis.fetch=async(_url,req)=>{messages.push(JSON.parse(req.body));return {ok:true};};
  const session={id:'pickup-test',metadata:{dragemor_delivery:'pickup'},amount_subtotal:6500,amount_total:6500,total_details:{amount_shipping:0},customer_details:{name:'Test Kunde',email:'test@example.test',address:pickupBilling(billing).address}};
  try{
    await sendCustomerOrderEmail(session,[{description:'Teststück',amount_subtotal:6500}]);
    await sendInternalOrderEmail(session,[{description:'Teststück',amount_subtotal:6500}]);
    for(const msg of messages){assert.match(msg.text,/Selbstabholung/);assert.doesNotMatch(msg.text,/Sobald dein Paket/);}
    assert.match(messages[0].html,/Termin/);assert.doesNotMatch(messages[0].html,/Sobald dein Paket/);
    assert.match(messages[1].text,/kein Versand/);
  }finally{globalThis.fetch=original;}
});

test('WhatsApp contact is configured server side, encodes order reference, and appears only on pickup email',async()=>{
  const number='491234567890',env={PICKUP_WHATSAPP_NUMBER:number};
  assert.equal(pickupWhatsApp('test',{}),null);
  assert.equal(pickupWhatsApp('test',{PICKUP_WHATSAPP_NUMBER:'https://invalid'}),null);
  const url=new URL(pickupWhatsApp('order #42',env));
  assert.equal(url.origin,'https://wa.me');assert.equal(url.pathname,'/'+number);
  assert.match(url.searchParams.get('text'),/order #42/);
  const old=process.env.PICKUP_WHATSAPP_NUMBER, fetchOld=globalThis.fetch, messages=[];
  process.env.PICKUP_WHATSAPP_NUMBER=number;
  globalThis.fetch=async(_url,req)=>{messages.push(JSON.parse(req.body));return {ok:true};};
  const session={id:'order #42',metadata:{dragemor_delivery:'pickup'},amount_total:2000,customer_details:{name:'Test',email:'test@example.test'}};
  try{
    await sendCustomerOrderEmail(session,[]);
    await sendCustomerOrderEmail({...session,metadata:{dragemor_delivery:'shipping'}},[]);
    assert.match(messages[0].html,/Abholtermin über WhatsApp vereinbaren/);
    assert.ok(messages[0].text.includes(pickupWhatsApp(session.id)));
    assert.match(pickupEmailText(session.id),/wa.me/);
    assert.doesNotMatch(messages[1].html,/wa\.me/);
    assert.doesNotMatch(messages[1].text,/WhatsApp/);
  }finally{globalThis.fetch=fetchOld;if(old===undefined)delete process.env.PICKUP_WHATSAPP_NUMBER;else process.env.PICKUP_WHATSAPP_NUMBER=old;}
});
