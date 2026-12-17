export const FREE_SHIPPING_FROM = 6500;
export const SHIPPING_RATE = 699;
export function deliveryMethod(value) {
  if (value === undefined || value === null || value === 'shipping') return 'shipping';
  if (value === 'pickup') return 'pickup';
  throw Object.assign(new Error('Bitte wähle Versand oder Selbstabholung.'), {status:400});
}
export function shippingCents(subtotal, method = 'shipping') {
  if (!Number.isSafeInteger(subtotal) || subtotal < 0) throw new Error('Ungültiger Warenwert.');
  return deliveryMethod(method) === 'pickup' || subtotal >= FREE_SHIPPING_FROM || subtotal === 0 ? 0 : SHIPPING_RATE;
}
export function isPickup(session) { return session?.metadata?.dragemor_delivery === 'pickup'; }
export const PICKUP_NOTE = 'Deine Bestellung wird für dich zur kostenlosen Selbstabholung in Tielen vorbereitet. Ich melde mich per E-Mail bei dir, um einen Abholtermin zu vereinbaren. Bitte komm erst nach Terminabsprache vorbei.';
export function pickupBilling(value) {
  const clean = (key, max) => typeof value?.[key] === 'string' && value[key].trim().length <= max && !/[\r\n\x00-\x1f]/.test(value[key]) ? value[key].trim() : '';
  const name=clean('name',120), line1=clean('line1',120), postal_code=clean('postal_code',12), city=clean('city',100);
  if (!name || !line1 || !/^\d{5}$/.test(postal_code) || !city) throw Object.assign(new Error('Bitte gib für die PayPal-Abholung deine vollständige Rechnungsanschrift in Deutschland an.'),{status:400});
  return {name,address:{line1,postal_code,city,country:'DE'}};
}

export function applyStripeDelivery(params, subtotal, method) {
  const delivery=deliveryMethod(method), shipping=shippingCents(subtotal,delivery);
    params.set("billing_address_collection", delivery === "pickup" ? "required" : "auto");
    params.set("metadata[dragemor_delivery]", delivery);
    if (delivery === "shipping") {
      params.set("shipping_address_collection[allowed_countries][0]", "DE");
      params.set("shipping_options[0][shipping_rate_data][type]", "fixed_amount");
      params.set("shipping_options[0][shipping_rate_data][fixed_amount][amount]", String(shipping));
      params.set("shipping_options[0][shipping_rate_data][fixed_amount][currency]", "eur");
      params.set("shipping_options[0][shipping_rate_data][display_name]", shipping ? "DHL Paket – versicherter Versand" : "DHL Paket – kostenloser Versand");
    } else {
      params.set("custom_text[submit][message]", "Kostenlose Selbstabholung in Tielen nach persönlicher Terminabsprache. Es erfolgt kein Versand.");
    }

  return shipping;
}
