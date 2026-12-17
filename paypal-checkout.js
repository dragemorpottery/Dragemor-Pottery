/* Direct PayPal checkout in the same tab, with server-verified return. */
(() => {
  const endpoint = '/api/create-checkout-session?provider=paypal';
  const box = document.getElementById('paypalCheckout');
  const choose = document.getElementById('paypalChoose');
  const buttons = document.getElementById('paypalButtons');
  const status = document.getElementById('paypalStatus');
  const retry = document.getElementById('paypalRetry');
  const cancel = document.getElementById('paypalCancel');
  if (!box) return;
  let configPromise, busy = false, loading = false, enabled = false, pending = null, unavailable = true;
  const returnUrl = new URL(window.location.href);
  const paypalReturn = returnUrl.searchParams.get('paypal');
  const isReturn = paypalReturn === 'return' || paypalReturn === 'cancel';
  let unmatchedReturn = false;
  const storageKey = 'dragemorPayPalPending';
  const resultKey = 'dragemorPayPalResult';
  try { pending = JSON.parse(sessionStorage.getItem(storageKey) || 'null'); } catch (_) {}
  if (pending && (!pending.orderId || !pending.token || !Array.isArray(pending.items))) pending = null;

  function setPending(value) {
    pending = value;
    try { if (value) sessionStorage.setItem(storageKey, JSON.stringify(value)); else sessionStorage.removeItem(storageKey); } catch (_) {}
  }
  function message(text) { status.textContent = text; }
  function notifyOtherTab(orderId) {
    // The other tab independently verifies the status using its own capability.
    try { localStorage.setItem(resultKey, JSON.stringify({orderId, at: Date.now()})); } catch (_) {}
  }
  async function request(body) {
    const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'PayPal konnte noch nicht bestätigt werden.');
    return data;
  }
  function validApprovalUrl(raw) {
    try {
      const url = new URL(raw);
      if (['https://www.paypal.com', 'https://www.sandbox.paypal.com'].includes(url.origin) && !url.username && !url.password) return url.href;
    } catch (_) {}
    return null;
  }
  function refresh() {
    choose.disabled = loading || busy || unavailable || !!pending || unmatchedReturn;
    retry.hidden = !pending;
    retry.disabled = busy;
    retry.textContent = pending?.fallbackApprovalUrl ? 'Weiter zu PayPal (ohne Pop-up)' : 'Zahlung fortsetzen / Status prüfen';
    cancel.hidden = !pending; cancel.disabled = busy;
    buttons.style.pointerEvents = busy || unavailable || pending ? 'none' : '';
    buttons.style.opacity = busy || unavailable || pending ? '.5' : '';
    window.updateExpressBuyButton?.();
    if(typeof lockCartDelivery==='function')lockCartDelivery();
  }
  window.refreshPayPalCheckout = function (disabled) {
    unavailable = !!disabled;
    refresh();
    if (!document.getElementById('cartDrawer')?.classList.contains('open')) return;
    void prepareConfig();
  };
  function prepareConfig() {
    if (!configPromise) {
      configPromise = fetch(endpoint, { cache: 'no-store' }).then(r => { if (!r.ok) throw new Error(); return r.json(); }).then(cfg => {
        enabled = !!(cfg.enabled && cfg.clientId); box.hidden = !enabled && !pending && !isReturn; refresh(); return cfg;
      }).catch(() => { enabled = false; box.hidden = !pending && !isReturn; configPromise = null; refresh(); return null; });
    }
    return configPromise;
  }
  window.preparePayPalExpress = prepareConfig;
  window.isPayPalExpressAvailable = () => enabled;
  window.isPayPalCheckoutBusy = () => loading || busy || !!pending || unmatchedReturn;
  function success(delivery, pickupWhatsApp) {
    const completed = pending;
    if(typeof setOrderDeliveryNote==='function')setOrderDeliveryNote(delivery || completed?.delivery);
    window.showPickupWhatsApp?.(pickupWhatsApp);
    if (!completed) return;
    setPending(null);
    window.showReviewInvitation?.({provider:'paypal',orderId:completed.orderId,token:completed.token});
    const purchasedIds = new Set(completed.items.map(i => i.id));
    // Another tab may have added products while the approval page was open.
    try {
      const current = JSON.parse(localStorage.getItem('dragemorCart') || 'null');
      if (Array.isArray(current)) dragemorCart = current;
      const voucher = localStorage.getItem('dragemorVoucher');
      if (voucher !== null && voucher !== undefined) dragemorVoucher = JSON.parse(voucher);
    } catch (_) {}
    dragemorCart = dragemorCart.filter(i => !purchasedIds.has(i.id));
    if (dragemorVoucher?.code === completed.voucherCode) { dragemorVoucher = null; saveVoucher(); }
    try { localStorage.setItem('dragemorCart', JSON.stringify(dragemorCart)); } catch (_) {}
    clearPreparedStripeCheckout();
    renderCart();
    closeCart();
    const overlay = document.getElementById('orderSuccessOverlay');
    if (overlay) {
      overlay.classList.add('active'); overlay.setAttribute('aria-hidden', 'false');
      overlay.style.setProperty('display', 'flex', 'important');
      overlay.style.setProperty('visibility', 'visible', 'important');
      overlay.style.setProperty('opacity', '1', 'important');
      overlay.style.setProperty('z-index', '2147483647', 'important');
      document.body.style.overflow = 'hidden';
    }
    message('Deine PayPal-Zahlung ist bestätigt. Vielen Dank!');
  }
  async function check(action) {
    if (!pending || busy) return;
    busy = true; refresh();
    window.DragemorCheckoutLoader?.show(action==='cancel'?'Dein Bezahlvorgang wird beendet …':'Deine Zahlung wird bestätigt …');
    message('PayPal-Zahlung wird sicher geprüft …');
    try {
      const orderId = pending.orderId;
      const result = await request({ action, orderId, token: pending.token });
      if (result.status === 'paid') {
        success(result.delivery, result.pickupWhatsApp); notifyOtherTab(orderId);
      } else if (result.status === 'cancelled') {
        setPending(null); notifyOtherTab(orderId);
        message('PayPal-Zahlung abgebrochen. Deine Artikel bleiben im Warenkorb.');
      } else if (result.status === 'denied') {
        setPending(null); notifyOtherTab(orderId);
        message('PayPal hat die Zahlung abgelehnt. Bitte wähle eine andere Zahlungsart oder versuche es erneut.');
      } else {
        message('Deine Zahlung ist noch nicht bestätigt. Bitte prüfe den Status hier erneut, bevor du eine neue Zahlung startest.');
      }
    } catch (e) { message(e.message); }
    finally { window.DragemorCheckoutLoader?.hide(); busy = false; refresh(); }
  }
  retry.addEventListener('click', () => {
    if (!pending?.fallbackApprovalUrl) return check('capture');
    if (busy || loading || window.isStripeCheckoutActive?.()) return;
    const url = validApprovalUrl(pending.fallbackApprovalUrl);
    if (!url) { message('Ungültiger Zahlungslink. Bitte brich den Vorgang ab.'); return; }
    const { fallbackApprovalUrl, ...activeOrder } = pending;
    setPending(activeOrder);
    refresh();
    window.DragemorCheckoutLoader?.show('Du wirst sicher zu PayPal weitergeleitet …');
    try{window.location.assign(url);}catch(e){window.DragemorCheckoutLoader?.hide();message('PayPal konnte nicht geöffnet werden. Bitte versuche es erneut.');}
  });
  cancel.addEventListener('click', () => check('cancel'));
  async function beginPayPalCheckout() {
    if (loading || busy || unavailable || pending || unmatchedReturn) return;
    if (window.isStripeCheckoutActive?.()) { message('Ein Bezahlvorgang ist bereits offen.'); return; }
    const delivery=typeof currentDeliveryMethod==='function'?currentDeliveryMethod():'shipping';
    let billing;
    if(delivery==='pickup'){
      const fields=document.getElementById('paypalPickupBilling');
      if(fields.hidden){fields.hidden=false;fields.scrollIntoView({block:'nearest',behavior:'smooth'});document.getElementById('pickupName').focus();message('Bitte gib deine Rechnungsanschrift ein und tippe anschließend erneut auf „Mit PayPal bezahlen“.');return;}
      billing={name:document.getElementById('pickupName').value.trim(),line1:document.getElementById('pickupStreet').value.trim(),postal_code:document.getElementById('pickupPostcode').value.trim(),city:document.getElementById('pickupCity').value.trim()};
      if(!billing.name||!billing.line1||!/^\d{5}$/.test(billing.postal_code)||!billing.city){message('Bitte vervollständige deine Rechnungsanschrift.');return;}
    }
    loading = true; refresh();
    window.DragemorCheckoutLoader?.show('Deine Bestellung wird vorbereitet …');
    message('PayPal wird geöffnet …');
    let redirecting = false;
    try {
      const cfg = await prepareConfig();
      if (!cfg?.enabled) throw new Error('PayPal ist momentan nicht verfügbar.');
      if (unavailable || pending || window.isStripeCheckoutActive?.()) throw new Error('Ein Bezahlvorgang ist bereits offen oder der Warenkorb hat sich geändert.');
      const probe = storageKey + 'Probe';
      sessionStorage.setItem(probe, '1');
      if (sessionStorage.getItem(probe) !== '1') throw new Error('Der Browser konnte die Zahlungssitzung nicht speichern.');
      sessionStorage.removeItem(probe);
      const items = dragemorCart.map(i => ({ id: i.id }));
      const voucherCode = dragemorVoucher?.code || '';
      const result = await request({ action: 'create', items, voucherCode, delivery, ...(billing?{billing}:{}) });
      if (!result.orderId || !result.token) throw new Error('PayPal hat keine gültige Zahlungssitzung geliefert.');
      setPending({ orderId: result.orderId, token: result.token, items, voucherCode, delivery });
      const saved = JSON.parse(sessionStorage.getItem(storageKey) || 'null');
      if (saved?.orderId !== pending.orderId || saved?.token !== pending.token) throw new Error('Der Browser konnte die Zahlungssitzung nicht speichern. Bitte den offenen Vorgang abbrechen.');
      const approvalUrl = validApprovalUrl(result.approvalUrl);
      if (!approvalUrl) throw new Error('PayPal hat keinen gültigen Zahlungslink geliefert.');
      if (window.isStripeCheckoutActive?.()) throw new Error('Ein anderer Bezahlvorgang ist offen. Bitte zuerst die PayPal-Zahlung abbrechen.');
      window.DragemorCheckoutLoader?.show('Du wirst sicher zu PayPal weitergeleitet …');
      window.location.assign(approvalUrl);
      redirecting = true;
    } catch (e) { message(e.message || 'PayPal konnte nicht geöffnet werden.'); }
    finally { if (!redirecting) { window.DragemorCheckoutLoader?.hide(); loading = false; refresh(); } }
  }
  choose.addEventListener('click', beginPayPalCheckout);
  window.beginPayPalCheckout = beginPayPalCheckout;
  if (document.getElementById('productPayPalButton')?.id === 'productPayPalButton') void prepareConfig();
  if (pending) {
    message(pending.fallbackApprovalUrl ? 'Deine PayPal-Zahlung ist vorbereitet. Du kannst ohne Pop-up fortfahren oder sie abbrechen.' : 'Eine PayPal-Zahlung ist noch offen. Du kannst sie prüfen oder abbrechen.');
    if (!isReturn) { openCart(); box.hidden = false; }
  }
  refresh();
  if (isReturn) {
    const orderId = returnUrl.searchParams.get('token');
    if (pending && orderId === pending.orderId) {
      for (const key of ['paypal', 'token', 'PayerID']) returnUrl.searchParams.delete(key);
      window.history.replaceState(window.history.state, '', returnUrl.href);
      openCart();
      box.hidden = false;
      void check(paypalReturn === 'return' ? 'capture' : 'cancel');
    } else {
      unmatchedReturn = true;
      window.DragemorCheckoutLoader?.hide();
      openCart();
      box.hidden = false;
      message('Die PayPal-Rückkehr konnte keiner Zahlung in diesem Tab zugeordnet werden. Bitte prüfe deine PayPal-Aktivitäten oder kehre zum ursprünglichen Shop-Tab zurück, bevor du erneut bezahlst.');
      refresh();
    }
  }
  window.addEventListener('storage', event => {
    if (event.key !== resultKey || !pending || busy) return;
    try {
      if (JSON.parse(event.newValue || 'null')?.orderId === pending.orderId) void check('status');
    } catch (_) {}
  });
  window.addEventListener('focus', () => {
    if (!pending || busy || loading || isReturn) return;
    openCart(); box.hidden = false;
    refresh();
  });
  window.addEventListener('pageshow', event => {
    if (!event.persisted) return;
    try {
      const restored = JSON.parse(sessionStorage.getItem(storageKey) || 'null');
      pending = restored?.orderId && restored?.token && Array.isArray(restored.items) ? restored : null;
    } catch (_) { /* Keep in-memory recovery state if storage is unavailable. */ }
    busy = false; loading = false;
    if (!unmatchedReturn) message(pending ? 'Eine PayPal-Zahlung ist noch offen. Bitte zuerst den Status prüfen.' : '');
    if (pending) { openCart(); box.hidden = false; }
    refresh();
  });
})();
