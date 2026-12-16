import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync(new URL('../paypal-checkout.js',import.meta.url),'utf8');
const pendingOrder={orderId:'PAYPALORDER123',token:'a'.repeat(64),items:[{id:'tasse-1'}],voucherCode:'DRG-TEST-15'};
const approvalUrl='https://www.paypal.com/checkoutnow?token=PAYPALORDER123';
function harness({enabled=true,pending=null,result='paid',search='',stripe=false,failStorage=false,link=approvalUrl,newTab=false,blocked=false}={}) {
  const nodes=new Map(),requests=[],events={};let redirect,cleanedUrl,cartOpens=0;
  function node(id) {if(!nodes.has(id))nodes.set(id,{hidden:true,disabled:false,textContent:'',style:{setProperty(k,v){this[k]=v;}},classList:{contains:()=>true,add(){}},setAttribute(){},addEventListener(k,v){this[k]=v;}});return nodes.get(id);}
  const saved=new Map(pending?[['dragemorPayPalPending',JSON.stringify(pending)]]:[]);
  const storage={getItem:k=>saved.get(k),setItem:(k,v)=>{if(failStorage)throw Error('Storage disabled');saved.set(k,v);},removeItem:k=>saved.delete(k)};
  const context={console,Set,JSON,URL,sessionStorage:storage,localStorage:{...storage},
    location:{href:'https://www.dragemor-pottery.de/'+search,assign(url){redirect=url;}},
    history:{replaceState(_state,_title,url){cleanedUrl=url;}},
    addEventListener(k,v){events[k]=v;},openCart(){cartOpens++;context.refreshPayPalCheckout(false);},
    dragemorCart:[{id:'tasse-1'},{id:'extra'}],dragemorVoucher:{code:'DRG-TEST-15'},saveVoucher(){},clearPreparedStripeCheckout(){},renderCart(){},closeCart(){},
    isStripeCheckoutActive:()=>stripe,
    document:{getElementById:node,body:{style:{}}},
    fetch:async(_url,opts)=>{if(!opts?.method)return{ok:true,json:async()=>({enabled,clientId:'public-client'})};
      const body=JSON.parse(opts.body);requests.push(body);return{ok:true,json:async()=>body.action==='create'?{orderId:'PAYPALORDER123',token:'a'.repeat(64),approvalUrl:link}:{status:result}};}};
  const childSaved=new Map();
  const child={closed:false,opener:context,document:{title:'',body:{}},
    sessionStorage:{setItem:(k,v)=>childSaved.set(k,v),getItem:k=>childSaved.get(k)},
    location:{replace(url){redirect=url;}},close(){this.closed=true;}};
  if(newTab)context.open=()=>blocked?null:child;
  context.window=context;vm.createContext(context);vm.runInContext(source,context);
  return{context,node,requests,saved,events,child,childSaved,get redirect(){return redirect},get cleanedUrl(){return cleanedUrl},get cartOpens(){return cartOpens},async open(){context.refreshPayPalCheckout(false);await new Promise(r=>setImmediate(r));}};
}
test('disabled config hides PayPal; one click creates and persists only one order before redirect',async()=>{
  const off=harness({enabled:false});await off.open();assert.equal(off.node('paypalCheckout').hidden,true);
  const h=harness();await h.open();assert.equal(h.node('paypalCheckout').hidden,false);
  await h.node('paypalChoose').click();assert.equal(h.redirect,approvalUrl);
  assert.equal(h.requests[0].voucherCode,'DRG-TEST-15');
  assert.equal(JSON.parse(h.saved.get('dragemorPayPalPending')).orderId,'PAYPALORDER123');
  await h.node('paypalChoose').click();assert.equal(h.requests.length,1);
});
test('matching return captures automatically and preserves unrelated cart items',async()=>{
  const h=harness({pending:pendingOrder,search:'?paypal=return&token=PAYPALORDER123&PayerID=buyer#shop'});
  await h.open();assert.equal(h.requests[0].action,'capture');assert.equal(h.requests[0].token,pendingOrder.token);
  assert.equal(h.cleanedUrl,'https://www.dragemor-pottery.de/#shop');
  assert.deepEqual(JSON.parse(JSON.stringify(h.context.dragemorCart)),[{id:'extra'}]);
  assert.equal(h.context.dragemorVoucher,null);assert.equal(h.saved.has('dragemorPayPalPending'),false);
});
test('cancel return asks server and keeps cart and voucher',async()=>{
  const h=harness({pending:pendingOrder,result:'cancelled',search:'?paypal=cancel&token=PAYPALORDER123'});
  await h.open();assert.equal(h.requests[0].action,'cancel');assert.equal(h.context.dragemorCart.length,2);
  assert.equal(h.context.dragemorVoucher.code,'DRG-TEST-15');assert.equal(h.saved.has('dragemorPayPalPending'),false);
});
test('missing or mismatched return does not capture or start another payment',async()=>{
  for(const pending of [null,pendingOrder]){
    const h=harness({pending,search:'?paypal=return&token=OTHER'});await h.open();
    assert.equal(h.requests.length,0);assert.equal(h.node('paypalCheckout').hidden,false);
    assert.equal(h.context.isPayPalCheckoutBusy(),true);assert.match(h.node('paypalStatus').textContent,/ursprünglichen Shop-Tab/);
    await h.node('paypalChoose').click();assert.equal(h.requests.length,0);
  }
});
test('pending payment survives reload and keeps the cart until server confirms cancellation',async()=>{
  const h=harness({pending:pendingOrder,result:'pending'});await h.open();
  assert.equal(h.node('paypalChoose').disabled,true);await h.node('paypalRetry').click();
  assert.equal(h.requests[0].action,'capture');assert.equal(h.context.dragemorCart.length,2);assert.ok(h.saved.has('dragemorPayPalPending'));
  const c=harness({pending:pendingOrder,result:'cancelled'});await c.open();await c.node('paypalCancel').click();
  assert.equal(c.requests[0].action,'cancel');assert.equal(c.context.dragemorCart.length,2);assert.equal(c.saved.has('dragemorPayPalPending'),false);
});
test('product shortcut prepares only first-party configuration then redirects on explicit choice',async()=>{
  const h=harness();await h.context.preparePayPalExpress();assert.equal(h.context.isPayPalExpressAvailable(),true);assert.equal(h.requests.length,0);
  await h.open();await h.context.beginPayPalCheckout();assert.equal(h.redirect,approvalUrl);assert.equal(h.requests.length,1);
});
test('active Stripe checkout and blocked storage prevent PayPal order creation',async()=>{
  for(const options of [{stripe:true},{failStorage:true}]){
    const h=harness(options);await h.open();await h.context.beginPayPalCheckout();assert.equal(h.requests.length,0);assert.equal(h.redirect,undefined);
  }
});
test('invalid approval URL retains recovery state and does not redirect',async()=>{
  const h=harness({link:'https://evil.example/checkout'});await h.open();await h.context.beginPayPalCheckout();
  assert.equal(h.redirect,undefined);assert.ok(h.saved.has('dragemorPayPalPending'));
});
test('browser back from cached redirect restores recovery controls',async()=>{
  const h=harness();await h.open();await h.context.beginPayPalCheckout();
  h.events.pageshow({persisted:true});
  assert.equal(h.node('paypalRetry').hidden,false);assert.equal(h.node('paypalRetry').disabled,false);
  await h.node('paypalRetry').click();assert.equal(h.requests[1].action,'capture');
});

test('new PayPal tab keeps original shop active and permits explicit cancellation',async()=>{
  const h=harness({newTab:true,result:'cancelled'});await h.open();
  await h.context.beginPayPalCheckout();
  assert.equal(h.redirect,approvalUrl);assert.equal(h.child.opener,null);
  assert.equal(JSON.parse(h.childSaved.get('dragemorPayPalPending')).token,pendingOrder.token);
  assert.equal(h.node('paypalCancel').hidden,false);assert.equal(h.node('paypalCancel').disabled,false);
  h.child.closed=true;h.events.focus();
  assert.match(h.node('paypalStatus').textContent,/geschlossen/);
  await h.node('paypalCancel').click();assert.equal(h.requests.at(-1).action,'cancel');
  assert.equal(h.context.dragemorCart.length,2);assert.equal(h.saved.has('dragemorPayPalPending'),false);
});
test('blocked new tab offers direct continuation of the existing order without popup permission',async()=>{
  const h=harness({newTab:true,blocked:true});await h.open();await h.context.beginPayPalCheckout();
  assert.equal(h.redirect,undefined);assert.equal(h.node('paypalCancel').hidden,false);
  assert.match(h.node('paypalRetry').textContent,/ohne Pop-up/);
  const pending=JSON.parse(h.saved.get('dragemorPayPalPending'));
  assert.equal(pending.fallbackApprovalUrl,approvalUrl);
  const reloaded=harness({pending});await reloaded.open();
  assert.match(reloaded.node('paypalRetry').textContent,/ohne Pop-up/);
  reloaded.node('paypalRetry').click();
  assert.equal(reloaded.redirect,approvalUrl);assert.equal(reloaded.requests.length,0);
  assert.equal(JSON.parse(reloaded.saved.get('dragemorPayPalPending')).fallbackApprovalUrl,undefined);
  h.node('paypalRetry').click();
  assert.equal(h.redirect,approvalUrl);assert.equal(h.requests.length,1);
  assert.equal(JSON.parse(h.saved.get('dragemorPayPalPending')).token,pendingOrder.token);
});
test('other tab result is verified via server without a second capture',async()=>{
  const h=harness({newTab:true});await h.open();await h.context.beginPayPalCheckout();
  h.events.storage({key:'dragemorPayPalResult',newValue:JSON.stringify({orderId:pendingOrder.orderId})});
  await new Promise(r=>setImmediate(r));assert.equal(h.requests.at(-1).action,'status');
  assert.equal(h.saved.has('dragemorPayPalPending'),false);
});
