/* Direct PayPal checkout with a separate approval tab and verified return. */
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
  let approvalTab = null;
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
  function closeApprovalTab() {
    try { if (approvalTab && !approvalTab.closed) approvalTab.close(); } catch (_) {}
    approvalTab = null;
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
  function offerSameTab(approvalUrl) {
    setPending({ ...pending, fallbackApprovalUrl: approvalUrl });
    message('Dein Browser hat den neuen Tab nicht geöffnet. Wähle „Weiter zu PayPal“, um die Zahlung ohne Pop-up fortzusetzen. Deine Artikel bleiben bei einem Abbruch im Warenkorb.');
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
  function success() {
    const completed = pending;
    if (!completed) return;
    setPending(null);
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
    message('PayPal-Zahlung wird sicher geprüft …');
    try {
      const orderId = pending.orderId;
      const result = await request({ action, orderId, token: pending.token });
      if (result.status === 'paid') {
        success(); closeApprovalTab(); notifyOtherTab(orderId);
      } else if (result.status === 'cancelled') {
        setPending(null); closeApprovalTab(); notifyOtherTab(orderId);
        message('PayPal-Zahlung abgebrochen. Deine Artikel bleiben im Warenkorb.');
      } else if (result.status === 'denied') {
        setPending(null); closeApprovalTab(); notifyOtherTab(orderId);
        message('PayPal hat die Zahlung abgelehnt. Bitte wähle eine andere Zahlungsart oder versuche es erneut.');
      } else {
        message('Deine Zahlung ist noch nicht bestätigt. Bitte prüfe den Status hier erneut, bevor du eine neue Zahlung startest.');
      }
    } catch (e) { message(e.message); }
    finally { busy = false; refresh(); }
  }
  retry.addEventListener('click', () => {
    if (!pending?.fallbackApprovalUrl) return check('capture');
    if (busy || loading || window.isStripeCheckoutActive?.()) return;
    const url = validApprovalUrl(pending.fallbackApprovalUrl);
    if (!url) { message('Ungültiger Zahlungslink. Bitte brich den Vorgang ab.'); return; }
    const { fallbackApprovalUrl, ...activeOrder } = pending;
    setPending(activeOrder);
    refresh();
    window.location.assign(url);
  });
  cancel.addEventListener('click', () => check('cancel'));
  async function beginPayPalCheckout() {
    if (loading || busy || unavailable || pending || unmatchedReturn) return;
    if (window.isStripeCheckoutActive?.()) { message('Ein Bezahlvorgang ist bereits offen.'); return; }
    loading = true; refresh();
    message('PayPal wird geöffnet …');
    let redirecting = false;
    // Open synchronously during the click, not after the asynchronous order creation.
    // Keep the original cart reachable even if the mobile PayPal tab is closed.
    try {
      if (typeof window.open === 'function') {
        approvalTab = window.open('about:blank', '_blank');
        if (approvalTab) {
          approvalTab.opener = null;
          approvalTab.document.title = 'PayPal wird geöffnet – Dragemor Pottery';
          approvalTab.document.body.textContent = 'PayPal wird geöffnet …';
        }
      }
    } catch (_) { closeApprovalTab(); }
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
      const result = await request({ action: 'create', items, voucherCode });
      if (!result.orderId || !result.token) throw new Error('PayPal hat keine gültige Zahlungssitzung geliefert.');
      setPending({ orderId: result.orderId, token: result.token, items, voucherCode });
      const saved = JSON.parse(sessionStorage.getItem(storageKey) || 'null');
      if (saved?.orderId !== pending.orderId || saved?.token !== pending.token) throw new Error('Der Browser konnte die Zahlungssitzung nicht speichern. Bitte den offenen Vorgang abbrechen.');
      const approvalUrl = validApprovalUrl(result.approvalUrl);
      if (!approvalUrl) throw new Error('PayPal hat keinen gültigen Zahlungslink geliefert.');
      if (window.isStripeCheckoutActive?.()) throw new Error('Ein anderer Bezahlvorgang ist offen. Bitte zuerst die PayPal-Zahlung abbrechen.');
      if (approvalTab && !approvalTab.closed) {
        try {
          // about:blank inherits this origin. Seed the child tab before leaving it.
          approvalTab.sessionStorage.setItem(storageKey, JSON.stringify(pending));
          const copied = JSON.parse(approvalTab.sessionStorage.getItem(storageKey) || 'null');
          if (copied?.orderId !== pending.orderId || copied?.token !== pending.token) throw new Error('Zahlungssitzung konnte nicht übertragen werden.');
          approvalTab.location.replace(approvalUrl);
          message('PayPal ist in einem neuen Tab geöffnet. Du kannst die Zahlung hier abbrechen oder den Status prüfen.');
        } catch (_) {
          closeApprovalTab();
          offerSameTab(approvalUrl);
        }
      } else if (typeof window.open === 'function') {
        // Keep the cart reachable; a direct click can continue this same order without a popup.
        offerSameTab(approvalUrl);
      } else {
        window.location.assign(approvalUrl);
        redirecting = true;
      }
    } catch (e) { closeApprovalTab(); message(e.message || 'PayPal konnte nicht geöffnet werden.'); }
    finally { if (!redirecting) { loading = false; refresh(); } }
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
      openCart();
      box.hidden = false;
      message('Die PayPal-Rückkehr konnte keiner Zahlung in diesem Tab zugeordnet werden. Bitte kehre zum ursprünglichen Shop-Tab zurück und prüfe deine PayPal-Aktivitäten, bevor du erneut bezahlst.');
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
    if (approvalTab?.closed) message('Der PayPal-Tab wurde geschlossen. Du kannst den Zahlungsstatus prüfen oder den Vorgang abbrechen.');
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
