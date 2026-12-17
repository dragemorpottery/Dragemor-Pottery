import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import assert from 'node:assert/strict';
test('Admin pickup buttons render correct statuses and reload after action',async()=>{
const html=fs.readFileSync(new URL('../admin.html',import.meta.url),'utf8');
const source=html.slice(html.indexOf('async function loadCashPickupOrders()'),html.indexOf('function alleBereicheSchliessen()'));
class E {
  constructor(){this.children=[];this.style={};this.textContent='';this.disabled=false;}
  append(el){this.children.push(el);}
  replaceChildren(){this.children=[];this.textContent='';}
}
const box=new E(), status=new E();
const orders=['pending','pending'].map((state,i)=>({id:'sandbox-'+i,status:state,created_at:'2026-12-17T11:00:00Z',session:{customer_details:{name:'Test',email:'test@example.test'},amount_total:1900},items:[{description:'Teststück '+i}],invoice_number:'TEST-'+i,customer_sent:true,invoice_sent:true,internal_sent:true}));
const actions=[];
const context=vm.createContext({document:{getElementById:id=>id==='cashPickupOrders'?box:status,createElement:()=>new E()},confirm:()=>true,fetch:async(url,opt)=>{
  assert.equal(url,'/api/admin-products?resource=cash-pickup');
  if(opt?.method==='POST'){const body=JSON.parse(opt.body);actions.push(body);const order=orders.find(o=>o.id===body.id);order.status=body.action;return {ok:true,json:async()=>({ok:true})};}
  return {ok:true,json:async()=>({orders,preview:true})};
}});
vm.runInContext(source,context);
const buttons=card=>card.children.filter(x=>typeof x.onclick==='function');
await context.loadCashPickupOrders();
assert.equal(box.children.length,2);
assert.equal(buttons(box.children[0])[0].textContent,'Barzahlung bestätigen');
await buttons(box.children[0])[0].onclick();
assert.equal(orders[0].status,'paid');
assert.match(box.children[0].children[0].textContent,/Bezahlt/);
assert.equal(buttons(box.children[0]).length,0);
assert.equal(buttons(box.children[1])[1].textContent,'Stornieren und Bestand freigeben');
await buttons(box.children[1])[1].onclick();
assert.equal(orders[1].status,'cancelled');
assert.match(box.children[1].children[0].textContent,/Storniert/);
assert.match(box.children[1].children[4].textContent,/Testmodus/);
assert.deepEqual(actions,[{action:'paid',id:'sandbox-0'},{action:'cancelled',id:'sandbox-1'}]);
});
