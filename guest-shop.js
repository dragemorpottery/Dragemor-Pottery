/* Guest favourites and informational reservation clocks. Never authorizes a purchase. */
(() => {
  const key = 'dragemorFavouritesV1';
  const valid = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(id);
  let memory = [];
  let temporary = false;
  function read() {
    if(temporary) return memory;
    try {
      const data = JSON.parse(localStorage.getItem(key) || '[]');
      if (Array.isArray(data)) memory = data.filter(x => x && valid(x.id) && typeof x.name === 'string').slice(0,200);
    } catch { temporary = true; }
    return memory;
  }
  function save(list) {
    memory = list;
    try { localStorage.setItem(key,JSON.stringify(list)); temporary = false; }
    catch { temporary = true; }
    sync();
  }
  function reservationText(until, own = false, now = Date.now()) {
    const end = typeof until === 'number' ? until : Date.parse(until || '');
    const minutes = Math.ceil((end-now)/60000);
    if (!Number.isFinite(minutes)) return own ? 'Dein Bezahlvorgang läuft. Die Reservierung endet bei Abbruch oder Ablauf.' : 'Dieses Einzelstück befindet sich in einem Bezahlvorgang.';
    if (minutes <= 0) return 'Zahlungsfrist abgelaufen – Verfügbarkeit wird geprüft. Ein Kauf ist erst nach Freigabe möglich.';
    return own ? 'Für deinen Bezahlvorgang noch ca. '+minutes+' Min. reserviert. Danach bleibt das Stück im Warenkorb, sofern verfügbar.' : 'Gerade in einem Bezahlvorgang. Voraussichtlich in '+minutes+' Min. wieder verfügbar, falls nicht verkauft.';
  }
  function sync() {
    const items = read();
    document.querySelectorAll('[data-dp-favourite]').forEach(button => {
      const saved = items.some(x=>x.id===button.dataset.dpFavourite);
      button.textContent = saved ? '♥ Gemerkt' : '♡ Stück merken';
      button.setAttribute('aria-pressed',String(saved));
    });
    document.querySelectorAll('[data-dp-favourites-open]').forEach(button=>{
      const label='Merkliste ('+items.length+')';
      button.textContent=button.hasAttribute('data-dp-favourites-compact')?'♡ '+items.length:'♡ '+label;
      button.setAttribute('aria-label',label);
    });
  }
  function toggle(id,name) {
    if(!valid(id)) return;
    const list=read();
    save(list.some(x=>x.id===id)?list.filter(x=>x.id!==id):[...list,{id,name:String(name||'Einzelstück').slice(0,250)}].slice(-200));
  }
  function open() {
    let dialog=document.getElementById('dp-favourites-dialog');
    if(!dialog){
      dialog=document.createElement('dialog');dialog.id='dp-favourites-dialog';dialog.setAttribute('aria-labelledby','dp-favourites-title');
      dialog.style.cssText='max-width:min(90vw,480px);width:100%;max-height:80vh;border:1px solid #c8d2c1;border-radius:16px;background:#faf8f3;color:#354333;padding:24px;z-index:2147483647';
      document.body.append(dialog);
    }
    function render(){
      dialog.replaceChildren();
      const heading=document.createElement('h2');heading.id='dp-favourites-title';heading.textContent='Deine gemerkten Stücke';
      const close=document.createElement('button');close.type='button';close.textContent='Schließen';close.onclick=()=>dialog.close();
      const hint=document.createElement('p');hint.textContent=temporary?'Speichern im Browser nicht möglich; die Liste gilt nur für diese Seite.':'Ohne Kundenkonto – nur in diesem Browser gespeichert. Merken ist keine Reservierung.';
      dialog.append(heading,close,hint);
      const items=read();
      if(!items.length){const empty=document.createElement('p');empty.textContent='Deine Merkliste ist noch leer.';dialog.append(empty);}
      for(const item of items){
        const row=document.createElement('div');row.style.cssText='display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 0;border-bottom:1px solid #d9e0d1';
        const link=document.createElement('a');link.href='/produkt/'+encodeURIComponent(item.id);link.textContent=item.name;
        const remove=document.createElement('button');remove.type='button';remove.textContent='Entfernen';remove.onclick=()=>{toggle(item.id,item.name);render();};
        row.append(link,remove);dialog.append(row);
      }
    }
    render();if(!dialog.open)dialog.showModal();
  }
  function tick() {
    document.querySelectorAll('[data-dp-reservation]').forEach(el=>{
      el.textContent=reservationText(el.dataset.dpReservation,el.dataset.dpOwn==='true');
    });
  }
  document.addEventListener('click',e=>{
    const button=e.target.closest?.('[data-dp-favourite],[data-dp-favourites-open]');
    if(!button)return;e.preventDefault();e.stopPropagation();
    if(button.hasAttribute('data-dp-favourites-open'))open();
    else toggle(button.dataset.dpFavourite,button.dataset.dpName);
  });
  window.addEventListener('storage',e=>{if(e.key===key)sync();});
  window.DragemorGuest={sync,reservationText,tick};
  let checking=false;
  async function checkSeo(){
    const label=document.getElementById('dp-seo-availability');
    if(!label||document.visibilityState==='hidden'||checking)return;
    checking=true;
    try{
      const response=await fetch('/api/products',{cache:'no-store'});if(!response.ok)return;
      const data=await response.json();if(!Array.isArray(data.products))return;
      const product=data.products.find(p=>p.product_id===label.dataset.dpProduct);
      label.textContent=product?.status==='available'?(product.reserved?'Kurzzeitig reserviert':'Einzelstück verfügbar'):(product?.status==='sold'?'Dieses Einzelstück wurde verkauft':'Dieses Einzelstück ist derzeit nicht verfügbar');
      let note=document.querySelector('[data-dp-reservation]');
      if(product?.status==='available'&&product.reserved){
        if(!note){note=document.createElement('p');note.className='shipping-info';label.after(note);}
        note.dataset.dpReservation=product.reservedUntil||'';
      }else if(note)note.remove();
      const link=document.getElementById('dp-seo-shop-link');
      const purchasable=product?.status==='available'&&!product.reserved&&Number.isInteger(Number(product.price))&&Number(product.price)>0;
      const panel=document.getElementById('dp-seo-purchase');
      if(panel)panel.hidden=!purchasable;
      if(link){link.href=product?.status==='available'?'/?product='+encodeURIComponent(label.dataset.dpProduct):'/';link.textContent=product?.status==='available'?'Zum Stück im Shop':'Weitere Keramik entdecken';link.hidden=purchasable;}
      tick();
    }catch{}finally{checking=false;}
  }
  function initSeoPurchase(){
    const panel=document.getElementById('dp-seo-purchase');
    if(!panel)return;
    const pp=panel.querySelector('[data-dp-buy="paypal"]');
    fetch('/api/create-checkout-session?provider=paypal',{cache:'no-store'}).then(r=>r.ok?r.json():null).then(cfg=>{if(pp)pp.hidden=!(cfg?.enabled&&cfg?.clientId);}).catch(()=>{});
    let navigating=false;
    panel.addEventListener('click',e=>{
      const button=e.target.closest?.('[data-dp-buy]');
      if(!button||button.disabled||panel.hidden||navigating)return;
      const id=panel.dataset.product,action=button.dataset.dpBuy;
      if(!valid(id)||!['cart','stripe','paypal'].includes(action))return;
      navigating=true;
      const status=document.getElementById('dp-seo-purchase-status');
      if(status)status.textContent='Dein Stück wird vorbereitet …';
      try{
        sessionStorage.setItem('dragemorSeoPurchaseIntent',JSON.stringify({id,action,createdAt:Date.now()}));
      }catch{if(status)status.textContent='Bitte wähle im Shop deine Zahlungsart.';}
      window.location.assign('/?product='+encodeURIComponent(id));
    });
    window.addEventListener('pageshow',()=>{navigating=false;const status=document.getElementById('dp-seo-purchase-status');if(status)status.textContent='';});
  }
  function syncExternalCart(){
    let count=0;
    try{const items=JSON.parse(localStorage.getItem('dragemorCart')||'[]');if(Array.isArray(items))count=items.length;}catch{}
    document.querySelectorAll('[data-dp-cart-count]').forEach(el=>{
      el.textContent=String(count);
      el.closest('a')?.setAttribute('aria-label','Warenkorb öffnen ('+count+' Artikel)');
    });
  }
  window.addEventListener('storage',e=>{if(e.key==='dragemorCart')syncExternalCart();});
  window.addEventListener('pageshow',syncExternalCart);
  function init(){syncExternalCart();sync();tick();setInterval(tick,15000);if(document.getElementById('dp-seo-availability')){initSeoPurchase();void checkSeo();setInterval(checkSeo,30000);window.addEventListener('focus',checkSeo);}}
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();


/* Cash payment is only available after choosing collection in the main cart. */
(() => {
  function initCashPickup(){
    if(!document.getElementById('cartDrawer')||typeof renderCart!=='function')return;
    const anchor=document.getElementById('cancelStripeCheckout');
    if(!anchor||document.getElementById('cashPickup'))return;
    anchor.insertAdjacentHTML('beforebegin',`    <div id="cashPickup" hidden>
      <button id="cashPickupChoose" type="button" class="cart-checkout" aria-haspopup="dialog" aria-controls="cashPickupDialog">Barzahlung bei Abholung</button>
      <dialog id="cashPickupDialog" aria-labelledby="cashPickupTitle">
        <div class="cash-dialog-header"><h2 id="cashPickupTitle">Barzahlung bei Abholung</h2><button id="cashPickupClose" type="button" aria-label="Abholformular schließen">×</button></div>
        <p id="cashPickupTotal"></p>
        <form id="cashPickupForm">
        <fieldset class="dp-pickup-billing" id="cashPickupFields">
          <legend>Rechnungsanschrift</legend>
          <p>Du bezahlst erst bei der vereinbarten Abholung in Tielen. Kein Versand.</p>
          <label>Vor- und Nachname<input id="cashName" autocomplete="name" maxlength="120" required></label>
          <label>Straße und Hausnummer<input id="cashStreet" autocomplete="street-address" maxlength="120" required></label>
          <label>Postleitzahl<input id="cashPostcode" autocomplete="postal-code" inputmode="numeric" pattern="[0-9]{5}" maxlength="5" required></label>
          <label>Ort<input id="cashCity" autocomplete="address-level2" maxlength="100" required></label>
          <label>E-Mail-Adresse<input id="cashEmail" type="email" autocomplete="email" maxlength="254" required></label>
          <p>Deutschland</p>
          <div id="cashCodePanel" hidden>
            <p>Wir haben dir einen sechsstelligen Code per E-Mail geschickt. Bitte prüfe auch deinen Spam-Ordner.</p>
            <label>Bestätigungscode<input id="cashCode" autocomplete="one-time-code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6"></label>
            <button type="button" id="cashCodeResend" class="cart-checkout">Neuen Code anfordern</button>
          </div>
          <button id="cashPickupSubmit" type="submit" class="cart-checkout">Bestätigungscode anfordern</button>
          <p id="cashCodeNote">Dein Artikel bleibt bis zur bestätigten Bestellung verfügbar.</p>
        </fieldset>
      </form>
      <p class="cart-note" id="cashPickupStatus" role="status" aria-live="polite"></p>
      </dialog>
      <p class="cart-note" id="cashPickupNotice" role="status"></p>
    </div>
`);
    const dialog=document.getElementById('cashPickupDialog'),form=document.getElementById('cashPickupForm');
    // Explicit display override for hidden containers, independent of shop styles.
    const style=document.createElement('style');style.textContent=`
      #cashPickup[hidden],#cashCodePanel[hidden],#cashPickupDialog:not([open]){display:none!important}
      #cashPickupDialog{position:fixed;inset:0;margin:auto!important;box-sizing:border-box;width:min(460px,calc(100vw - 24px));max-width:calc(100vw - 24px);max-height:calc(100dvh - 24px);overflow-y:auto;overscroll-behavior:contain;border:1px solid #aeb8a7;border-radius:20px;padding:18px;background:#f8f6ef;color:#354333;box-shadow:0 12px 48px #17281944}
      #cashPickupDialog::backdrop{background:rgba(18,25,17,.68)}
      #cashPickupDialog .cash-dialog-header{display:flex;align-items:center;gap:12px;justify-content:space-between}
      #cashPickupDialog .cash-dialog-header h2{font-size:1.28rem;margin:0;color:#354333}
      #cashPickupDialog #cashPickupClose{width:44px;height:44px;min-width:44px;padding:0;border:1px solid #aeb8a7;border-radius:50%;background:#fff;color:#354333;font-size:1.5rem;cursor:pointer}
      #cashPickupDialog #cashPickupTotal{font-weight:600;margin:12px 0}
      #cashPickupDialog #cashPickupStatus{margin:8px 0;color:#354333;font-size:.9rem;line-height:1.5}
      #cashPickupDialog #cashPickupStatus:empty{display:none}
      #cashPickupDialog input{font-size:16px!important;box-sizing:border-box}
      @media(max-width:600px){#cashPickupDialog{padding:14px;max-height:calc(100dvh - 16px)}}
    `;document.head.append(style);
    const choose=document.getElementById('cashPickupChoose'),close=document.getElementById('cashPickupClose');
    choose.addEventListener('click',()=>{
      if(choose.disabled||currentDeliveryMethod()!=='pickup')return;
      document.getElementById('cashPickupTotal').textContent='Gesamtbetrag: '+document.getElementById('cartGrandTotal').textContent+' · vor Ort zu bezahlen';
      document.getElementById('cashPickupStatus').textContent='';
      try{if(!dialog.open)dialog.showModal();}catch(e){dialog.setAttribute('open','');}
      dialog.scrollTop=0;
      close.focus({preventScroll:true});
    });
    function closeCashDialog(){if(!stripeCheckoutStarting&&dialog.open)dialog.close();}
    close.addEventListener('click',closeCashDialog);
    dialog.addEventListener('cancel',e=>{if(stripeCheckoutStarting)e.preventDefault();});
    dialog.addEventListener('close',()=>{if(!choose.disabled&&!choose.closest('[hidden]'))choose.focus({preventScroll:true});});
    form.addEventListener('submit',startCashPickup);
    document.getElementById('cashCodeResend').addEventListener('click',event=>startCashPickup(event,true));
    for(const id of ['cashName','cashStreet','cashPostcode','cashCity','cashEmail'])document.getElementById(id).addEventListener('input',()=>{
      clearCashCode();
      try{sessionStorage.removeItem('dpCashOrder');}catch(_){}
    });
    const originalRender=renderCart;
    renderCart=function(...args){const result=originalRender.apply(this,args);syncCashPickup();return result;};
    const originalSelect=selectCartDelivery;
    selectCartDelivery=function(...args){if(dialog.open&&!stripeCheckoutStarting)dialog.close();return originalSelect.apply(this,args);};
    const overlay=document.getElementById('orderSuccessOverlay');
    const originalPayment=overlay?.querySelector('.order-success-card > p:nth-of-type(2)')?.textContent;
    const originalEmail=overlay?.querySelector('.order-success-card > p:nth-of-type(3)')?.textContent;
    const originalClose=closeOrderSuccess;
    closeOrderSuccess=function(...args){
      const result=originalClose.apply(this,args);
      overlay.querySelector('.order-success-card > p:nth-of-type(2)').textContent=originalPayment;
      overlay.querySelector('.order-success-card > p:nth-of-type(3)').textContent=originalEmail;
      document.getElementById('orderSuccessTitle').textContent='Vielen Dank für deine Bestellung ♡';
      return result;
    };
    syncCashPickup();
  }
  function syncCashPickup(){
  const cashBox=document.getElementById('cashPickup'),pickup=currentDeliveryMethod()==='pickup',checkout=document.getElementById('cartCheckout'),prepared=currentPreparedStripeCheckout(false);
  cashBox.hidden=!pickup;
  const cashDisabled=checkout.disabled||!!prepared||hasPendingPayPalExpress()||!!window.isPayPalCheckoutBusy?.()||!!dragemorVoucher;
  document.getElementById('cashPickupChoose').disabled=cashDisabled;
  document.getElementById('cashPickupFields').disabled=cashDisabled;
  document.getElementById('cashPickupNotice').textContent=pickup&&dragemorVoucher?'Für Bestellungen mit Gutschein ist eine Online-Zahlung erforderlich.':'';
  if(!pickup&&document.getElementById('cashPickupDialog').open)document.getElementById('cashPickupDialog').close();

  }
function clearCashCode(){
  document.getElementById('cashCodePanel').hidden=true;
  const code=document.getElementById('cashCode');code.required=false;code.value='';
  document.getElementById('cashPickupSubmit').textContent='Bestätigungscode anfordern';
}
function showCashCode(){
  document.getElementById('cashCodePanel').hidden=false;
  document.getElementById('cashCode').required=true;
  document.getElementById('cashPickupSubmit').textContent='Zahlungspflichtig bestellen';
}
async function startCashPickup(event,resend=false){
  event.preventDefault();
  const status=document.getElementById('cashPickupStatus');
  if(cartDelivery!=='pickup'||stripeCheckoutStarting||document.getElementById('cashPickupChoose').disabled||hasPendingPayPalExpress()||window.isPayPalCheckoutBusy?.()||currentPreparedStripeCheckout(false)||dragemorVoucher){status.textContent='Die Bestellung ist gerade nicht möglich. Bitte prüfe deinen Warenkorb und die Zahlungsart.';return;}
  const val=id=>document.getElementById(id).value.trim();
  const billing={name:val('cashName'),line1:val('cashStreet'),postal_code:val('cashPostcode'),city:val('cashCity')};
  const form=document.getElementById('cashPickupForm');
  const codeInput=document.getElementById('cashCode');
  if(resend){codeInput.required=false;codeInput.value='';}
  if(!form.reportValidity()){if(resend)codeInput.required=true;return;}
  stripeCheckoutStarting=true;
  let focusCode=false;
  status.textContent='Bitte warte einen Moment …';
  document.getElementById('cashPickupClose').disabled=true;
  lockCartDelivery();
  document.getElementById('cashPickupFields').disabled=true;
  document.getElementById('cashPickupChoose').disabled=true;
  document.getElementById('cartCheckout').disabled=true;
  window.refreshPayPalCheckout?.(true);
  window.DragemorCheckoutLoader?.show('Deine Anfrage wird verarbeitet …');
  try{
    const raw=JSON.stringify([currentCheckoutFingerprint(),val('cashEmail').toLowerCase(),billing]);
    const fingerprint=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(raw))),x=>x.toString(16).padStart(2,'0')).join('');
    let pending;
    try{pending=JSON.parse(sessionStorage.getItem('dpCashOrder')||'null');}catch(_){}
    if(pending?.fingerprint!==fingerprint){pending={fingerprint,token:crypto.randomUUID(),codeSent:false};clearCashCode();}
    if(!resend&&pending.codeSent&&document.getElementById('cashCodePanel').hidden){showCashCode();focusCode=true;status.textContent='Bitte gib den zuvor per E-Mail erhaltenen Code ein.';return;}
    const requestCode=resend||!pending.codeSent;
    if(resend)pending={fingerprint,token:crypto.randomUUID(),codeSent:false};
    try{sessionStorage.setItem('dpCashOrder',JSON.stringify(pending));}catch(_){}
    const response=await fetch('/api/create-checkout-session?provider=cash',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:requestCode?'request-code':'place-order',token:pending.token,delivery:cartDelivery,items:dragemorCart.map(x=>({id:x.id})),email:val('cashEmail'),billing,...(!requestCode?{code:val('cashCode')}:{})})});
    const data=await response.json();
    if(!response.ok||!data.ok)throw Error(data.error||'Bestellung konnte nicht bestätigt werden.');
    if(requestCode){
      pending.codeSent=true;try{sessionStorage.setItem('dpCashOrder',JSON.stringify(pending));}catch(_){}
      showCashCode();codeInput.value='';focusCode=true;
      status.textContent='Der Code wurde versendet und ist 15 Minuten gültig. Es wurde noch keine Bestellung ausgelöst.';
      return;
    }
    try{sessionStorage.removeItem('dpCashOrder');localStorage.removeItem('dragemorCart');}catch(_){}
    dragemorCart=[];
    closeCart();
    document.getElementById('cashPickupForm').reset();clearCashCode();
    document.getElementById('cashPickupDialog').close();
    status.textContent='';
    const overlay=document.getElementById('orderSuccessOverlay');
    document.getElementById('orderSuccessTitle').textContent=data.preview?'Test: Vielen Dank für deine Bestellung ♡':'Vielen Dank für deine Bestellung ♡';
    overlay.querySelector('.order-success-card > p:nth-of-type(2)').textContent='Deine Abholbestellung ist eingegangen. Du bezahlst bar bei der vereinbarten Abholung.';
    overlay.querySelector('.order-success-card > p:nth-of-type(3)').textContent=data.preview?'Testmodus: Nur der Bestätigungscode wird per E-Mail verschickt.':data.emailed?'Bestellbestätigung und Rechnung erhältst du per E-Mail. Bitte prüfe auch deinen Spam-Ordner.':'Deine Bestellung ist gespeichert. Der E-Mail-Versand konnte noch nicht vollständig bestätigt werden. Bitte bestelle nicht erneut; ich prüfe den Versand.';
    setOrderDeliveryNote('pickup');
    window.showPickupWhatsApp?.(data.pickupWhatsApp);
    document.getElementById('review-invite-panel').hidden=true;
    overlay.classList.add('active');overlay.setAttribute('aria-hidden','false');overlay.style.setProperty('z-index','2147483647','important');document.body.style.overflow='hidden';
    void refreshShopProductData(true);
  }catch(error){status.textContent=error.message;}
  finally{stripeCheckoutStarting=false;document.getElementById('cashPickupClose').disabled=false;lockCartDelivery();window.DragemorCheckoutLoader?.hide();const message=status.textContent;renderCart();if(message)status.textContent=message;if(!document.getElementById('cashCodePanel').hidden)codeInput.required=true;if(focusCode)codeInput.focus();}
}

  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',initCashPickup,{once:true});else initCashPickup();
})();

// Only render a contact button when the checkout server confirmed a pickup order.
window.showPickupWhatsApp=function(raw){
  const note=document.getElementById('orderDeliveryNote');
  if(!note || !raw)return;
  let url;
  try {url=new URL(raw);if(url.origin!=='https://wa.me'||!/^\/[1-9][0-9]{7,14}$/.test(url.pathname))return;}catch(_){return;}
  const message='Ich bereite dein Lieblingsstück zur Selbstabholung in Tielen vor. Bitte vereinbare deinen Abholtermin über WhatsApp und komm erst nach Absprache vorbei.';
  note.textContent=message;
  if(!note.dataset.pickupObserver){note.dataset.pickupObserver='1';new MutationObserver(()=>{if(document.getElementById('pickupWhatsAppButton')&&note.textContent!==message)note.textContent=message;}).observe(note,{childList:true,subtree:true,characterData:true});}
  let a=document.getElementById('pickupWhatsAppButton');
  if(!a){a=document.createElement('a');a.id='pickupWhatsAppButton';a.className='order-success-button';a.style.cssText='display:block;width:fit-content;max-width:100%;margin:12px auto;text-decoration:none;box-sizing:border-box';note.insertAdjacentElement('afterend',a);}
  a.textContent='Abholtermin über WhatsApp vereinbaren';a.href=url.href;a.target='_blank';a.rel='noopener noreferrer';
};
document.addEventListener('DOMContentLoaded',()=>{
  const params=new URLSearchParams(location.search);
  const proof=window.dragemorReviewSession;
  if(params.get('checkout')!=='success'||params.get('delivery')!=='pickup'||!proof)return;
  fetch('/api/create-checkout-session',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'pickup-contact',...proof})})
    .then(r=>r.ok?r.json():null).then(data=>{if(document.getElementById('orderSuccessOverlay')?.classList.contains('active'))window.showPickupWhatsApp(data?.pickupWhatsApp);}).catch(()=>{});
});
document.addEventListener('click',e=>{if(e.target.closest?.('[onclick="closeOrderSuccess()"]'))document.getElementById('pickupWhatsAppButton')?.remove();});
