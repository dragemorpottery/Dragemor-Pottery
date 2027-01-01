import { shippingCents } from './delivery.js';
import { productPhotoUrls } from './product-images.js';
// Eigenständige, serverseitig gerenderte Produktseiten für Google und Kundinnen/Kunden.
// Bestehende Shop-Funktionen und Checkout bleiben auf der Startseite.
import { neon } from '@neondatabase/serverless';
import { refreshExpiredStripeClaims } from './checkout-stock.js';

const BASE = 'https://www.dragemor-pottery.de';

const fallbackPhotos = {
  "keramik-1": "bilder/Keramik01.jpg",
  "keramik-4": "bilder/Keramik04.jpg",
  "keramik-7": "bilder/Keramik07.jpg",
  "keramik-9": "bilder/Keramik09.jpg",
  "keramik-12": "bilder/Keramik012.jpg",
  "keramik-14": "bilder/Keramik014.jpg",
  "keramik-22": "bilder/Keramik022.jpg",
  "keramik-24": "bilder/Keramik024.jpg",
  "keramik-30": "bilder/Keramik030.jpg",
  "keramik-33": "bilder/Keramik034.jpg",
  "keramik-37": "bilder/Keramik037.jpg",
  "keramik-40": "bilder/Keramik040.jpg",
  "keramik-49": "bilder/Keramik049.jpg",
  "keramik-56": "bilder/Keramik056.jpg",
  "keramik-58": "bilder/Keramik058.jpg",
  "leder-1": "bilder/leder-galerie-01.jpg",
  "leder-2": "bilder/leder-galerie-02.jpg",
  "leder-3": "bilder/leder-galerie-03.jpg",
  "leder-4": "bilder/leder-galerie-04.jpg",
  "leder-5": "bilder/leder-galerie-05.jpg",
  "leder-6": "bilder/leder-galerie-06.jpg",
  "leder-7": "bilder/leder-galerie-07.jpg",
  "leder-8": "bilder/leder-galerie-08.jpg",
  "leder-9": "bilder/leder-galerie-09.jpg",
  "leder-10": "bilder/leder-galerie-10.jpg",
  "leder-11": "bilder/leder-galerie-11.jpg",
  "leder-12": "bilder/leder-galerie-12.jpg"
};
const publishedLegacyProductIds = new Set(["keramik-1","keramik-4","keramik-7","keramik-9","keramik-12","keramik-14","keramik-22","keramik-24","keramik-26","keramik-30","keramik-33","keramik-37","keramik-40","keramik-49","keramik-53","keramik-56","keramik-58","leder-1","leder-2","leder-3","leder-4","leder-5","leder-6","leder-7","leder-8","leder-9","leder-10","leder-11","leder-12"]);
// IDs, die vom bestehenden Checkout ausdrücklich ausgemustert wurden.
const retiredProductIds = new Set(['keramik-17','keramik-29','keramik-37','keramik-55']);

const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[ch]));

// Natürliche, möglichst eindeutige Titel und Beschreibungen für Suchergebnisse.
function seoExcerpt(text, maxLength = 155) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLength) return clean;
  const short = clean.slice(0, maxLength - 1);
  const space = short.lastIndexOf(' ');
  return short.slice(0, space > maxLength * 0.7 ? space : short.length)
    .replace(/[\s,;:.!?]+$/, '') + '…';
}


// Stückart aus eindeutigem Produkttext, ohne Seriennamen zu ersetzen.
const dragemorProductKindRules = [
 ['Keramiklöffel', /\b(?:tee|kaffee|keramik)?löffel(?:s|n)?\b/i],
 ['Seifenschale', /\bseifenschale(?:n|s)?\b/i],
 ['Teeschale', /\bteeschale(?:n|s)?\b/i],
 ['Blumentopf', /\bblumentopf\b|\bblumentöpfe\b/i],
 ['Keramikbecher', /\b(?:keramik|trink|cappuccino|latte)?becher(?:n|s)?\b/i],
 ['Keramiktasse', /\b(?:keramik|espresso|kaffee|cappuccino|tee)?tasse(?:n|s)?\b/i],
 ['Keramikschale', /\b(?:keramik|steinzeug|müsli|salat)?schale(?:n|s)?\b/i],
 ['Keramikteller', /\b(?:keramik|steinzeug)?teller(?:n|s)?\b/i],
 ['Keramikvase', /\b(?:keramik|steinzeug)?vase(?:n|s)?\b/i],
 ['Keramikkrug', /\b(?:keramik|steinzeug)?krug(?:s|e)?\b|\bkrüge\b/i],
 ['Keramikkännchen', /\bkännchen\b/i],
 ['Keramikkanne', /\b(?:keramik)?kanne(?:n|s)?\b/i],
 ['Keramikschüssel', /\b(?:keramik)?schüssel(?:n|s)?\b/i],
 ['Kerzenhalter', /\b(?:[a-zäöüß]+)?kerzenhalter\b/i],
 ['Windlicht', /\bwindlicht(?:er)?\b/i],
 ['Adventskranz', /\badventskranz\b|\badventskränze\b/i]
];
function dragemorReadableProductName(name, description, isLeather = false, productId = '') {
 const original = String(name || '').replace(/\s+/g,' ').trim();
 if (!original || isLeather || /\b(?:set|ensemble)\b/i.test(original)) return original;
 const evidence = String(description || '').replace(/<[^>]*>/g,' ').slice(0,950);
 if (/\b(?:tassen[- ]*)?stövchen\b/i.test(evidence)) {
   return /\bstövchen\b/i.test(original) ? original : original + ' – Tassen-Stövchen';
 }
 if (/\bhenkelschale(?:n|s)?\b/i.test(evidence)) {
   return /\bhenkelschale\b/i.test(original) ? original : original + ' – Henkelschale';
 }
 if (dragemorProductKindRules.some(([,rx]) => rx.test(original))) return original;
 if (productId === 'keramik-7' && original === 'Erdtanz') return original + ' – Keramikkrug';
 const matches = dragemorProductKindRules.filter(([,rx]) => rx.test(evidence));
 return matches.length === 1 ? original + ' – ' + matches[0][0] : original;
}


// Deterministische Such-/Shopping-Titel; die Produktnamen im Shop bleiben unverändert.
// Nur nachweisbare Produktarten und vorhandene Maße, keine erfundenen Eigenschaften.
export function merchantProductTitle(product, maxLength = 150) {
  const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
  const name = clean(product.name);
  const measure = clean(product.measure);
  const slug = productCategorySlug(product);
  const description = clean(product.description).replace(/<[^>]*>/g, ' ');
  const isSet = slug === 'keramik-geschenksets';
  const kinds = [
    ['Handgemachter Keramiklöffel', /löffel/i],
    ['Handgemachte Seifenschale aus Keramik', /seifenschale/i],
    ['Handgemachtes Keramik-Stövchen', /stövchen/i],
    ['Handgemachte Henkelschale aus Keramik', /henkelschale/i],
    ['Handgemachte Teeschale aus Keramik', /teeschale/i],
    ['Handgemachter Keramik-Adventskranz', /adventskranz|adventskränze/i],
    ['Handgemachter Keramik-Adventsleuchter', /adventsleuchter/i],
    ['Handgemachter Keramik-Stabkerzenhalter', /stabkerzenhalter/i],
    ['Handgemachtes Keramik-Windlicht', /windlicht/i]
  ];
  const byCategory = {
    'handgemachte-keramiktassen': ['Handgemachte Keramiktasse', /tasse/i],
    'keramikbecher': ['Handgemachter Keramikbecher', /becher/i],
    'keramikschalen': ['Handgemachte Keramikschale', /schale|schüssel/i],
    'keramikteller': ['Handgemachter Keramikteller', /teller/i],
    'keramikvasen': ['Handgemachte Keramikvase', /vase/i],
    'kerzenhalter': ['Handgemachter Keramik-Kerzenhalter', /kerzenhalter|kerzenleuchter/i],
    'keramik-geschenksets': ['Set mit handgemachter Keramik', /set|ensemble/i]
  };
  // Eindeutige Spezialformen im Namen haben Vorrang. Bei Sets niemals einen
  // darin enthaltenen Einzelartikel als das ganze Angebot ausgeben.
  const named = kinds.filter(([, rx]) => rx.test(name));
  const described = kinds.filter(([, rx]) => rx.test(description));
  const kind = String(product.product_id || '') === 'keramik-7' ? ['Handgemachter Keramikkrug', /krug/i]
    : isSet ? byCategory[slug] : named.length === 1 ? named[0]
    : !slug && described.length === 1 ? described[0] : byCategory[slug];
  const handcrafted = /handgemach|handgefertig|handgetöpfer|handgeform|handarbeit/i.test(name);
  const material = /keramik|steinzeug/i.test(name);
  const suffix = name.match(/^(.*?)\s*[–—]\s*(?:Keramik)?(?:tasse|becher|schale|teller|vase|kerzenhalter)$/i);
  let title = name;
  if (!name) title = 'Handgemachte Keramik';
  else if (!handcrafted) {
    if (kind && suffix && kind[1].test(suffix[0].slice(suffix[1].length))) title = kind[0] + ' – ' + suffix[1];
    else if (kind && !kind[1].test(name)) title = kind[0] + ' – ' + name;
    else if (!material) title = name + ' – handgemachte Keramik';
    else title = name + ' – handgemacht';
  }
  // Varianten nach vorhandenen Maßen trennen; keine Maße erfinden oder doppeln.
  if (!isSet && measure && measure.length <= 40 && /\d/.test(measure) &&
      !title.toLowerCase().includes(measure.toLowerCase()) &&
      title.length + measure.length + 3 <= maxLength) title += ' · ' + measure;
  return seoExcerpt(title, maxLength);
}

export async function loadSeriesProducts(sql, product, hasStockTable = false) {
  const name = String(product.name || '').trim();
  if (!name) return [];
  const [rows, table] = await Promise.all([
    sql.query(
      "SELECT product_id, name, category, price, measure, " +
      "CASE WHEN jsonb_typeof(to_jsonb(images)) = 'array' THEN jsonb_array_length(to_jsonb(images)) ELSE 0 END AS image_count " +
      "FROM products WHERE status = 'available' AND btrim(name) = $1 AND product_id <> $2 " +
      (hasStockTable ? "AND NOT EXISTS (SELECT 1 FROM stripe_stock_claims s WHERE s.status = 'active' AND products.product_id = ANY(s.product_ids)) " : "") +
      "ORDER BY updated_at DESC, product_id",
      [name, String(product.product_id)]
    ),
    sql.query("SELECT to_regclass('public.deleted_products') AS relation")
  ]);
  const deleted = new Set(table[0]?.relation ? (await sql.query('SELECT product_id FROM deleted_products')).map(row => String(row.product_id)) : []);
  return rows.filter(row => {
    const id = String(row.product_id || '');
    return /^[A-Za-z0-9_-]{1,100}$/.test(id) &&
      (id.startsWith('produkt-') || publishedLegacyProductIds.has(id)) &&
      !retiredProductIds.has(id) && !deleted.has(id) &&
      Number.isInteger(Number(row.price)) && Number(row.price) > 0 &&
      (Number(row.image_count || 0) > 0 || Boolean(fallbackPhotos[id]));
  });
}
export function renderProduct(product, series = []) {
  const id = String(product.product_id);
  const name = String(product.name || 'Handgemachtes Keramikstück').trim();
  const category = String(product.category || 'Keramik').trim();
  const description = String(product.description || 'Ein liebevoll von Hand gefertigtes Einzelstück aus der Dragemor Pottery Manufaktur.').trim();
  const type = id.startsWith('leder-') || category.toLowerCase() === 'leder'
    ? 'Handgemachte Lederarbeit' : 'Handgemachte Keramik';
  const isLeather = type === 'Handgemachte Lederarbeit';
  const isBracelet = isLeather && /armband|armbänder/i.test([name, description].join(' '));
  const displayName = dragemorReadableProductName(name, description, isLeather, id);
  const linkedCategory = productCategorySlug(product);
  const detail = String(product.measure || '').trim();
  const careLines = [], otherLines = [];
  for (const line of description.split(/\r?\n/)) {
    if (/^\s*(?:Pflege\s*:|(?:Nur\s+)?Handwäsche(?:[\s;.,!]|$)|(?:Nicht\s+)?(?:Geschirrspüler|Spülmaschine[n]?|Mikrowelle[n]?)(?:[\s-]*(?:geeignet|fest|sicher)|\s*[:;.,!]|$))/i.test(line)) {
      careLines.push(line.trim().replace(/^Pflege\s*:\s*/i, ''));
    } else otherLines.push(line);
  }
  const story = otherLines.join('\n').trim() || 'Handgefertigtes Einzelstück.';
  // Maße unterscheiden z. B. verschiedene WaterDragon-Stücke mit gleichem Namen.
  const measureInTitle = detail && detail.length <= 18 ? ' · ' + detail : '';
  const titleWithMeasure = displayName + measureInTitle + ' | ' + type + ' | Dragemor Pottery';
  const title = isLeather ? (titleWithMeasure.length <= 75
    ? titleWithMeasure : displayName + ' | ' + type + ' | Dragemor Pottery')
    : merchantProductTitle(product, 95) + ' | Dragemor Pottery';
  const summary = seoExcerpt(
    displayName + ' – ' + type[0].toLowerCase() + type.slice(1) + ' von Dragemor Pottery. ' +
    (detail ? 'Maße/Volumen: ' + detail.replace(/[.\s]+$/, '') + '. ' : '') + description
  );
  const url = BASE + '/produkt/' + encodeURIComponent(id);
  const shopUrl = BASE + '/#' + encodeURIComponent(id);
  // Ältere Artikel haben ihre Fotos noch als lokale Bilddateien – auch in der Verwaltung.
  const legacyPhoto = fallbackPhotos[id] || '';
  const photoUrls = productPhotoUrls(BASE, id, product.image_count, legacyPhoto);
  const image = photoUrls[0] || '';
  const hasImage = Boolean(image);
  const available = String(product.status).toLowerCase() === 'available';
  const reserved = available && product.reserved === true;
  // Alle Produktpreise stehen in der Datenbank in Cent, wie beim Stripe-Checkout.
  const priceInCents = Number(product.price);
  const validPrice = Number.isInteger(priceInCents) && priceInCents > 0;
  const price = priceInCents / 100;
  const priceLabel = validPrice ? price.toLocaleString('de-DE', { style: 'currency', currency: 'EUR' }) : '';
  const shippingDays = { '@type': 'QuantitativeValue', minValue: 1, maxValue: 2, unitCode: 'DAY' };
  const shippingDetails = {
    '@type': 'OfferShippingDetails',
    shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'DE' },
    shippingRate: { '@type': 'MonetaryAmount', value: validPrice ? shippingCents(priceInCents)/100 : 6.99, currency: 'EUR' },
    deliveryTime: {
      '@type': 'ShippingDeliveryTime',
      // Die veröffentlichte Bearbeitungszeit gilt für vorrätige Keramik.
      ...(available && hasImage && type === 'Handgemachte Keramik' ? { handlingTime: shippingDays } : {}),
      transitTime: shippingDays
    }
  };
  const hasMerchantReturnPolicy = {
    '@type': 'MerchantReturnPolicy',
    applicableCountry: 'DE',
    returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
    merchantReturnDays: 14,
    returnMethod: 'https://schema.org/ReturnByMail',
    returnFees: 'https://schema.org/ReturnFeesCustomerResponsibility',
    merchantReturnLink: BASE + '/#widerruf'
  };
  const productJson = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: displayName,
    description: description.slice(0, 4000),
    sku: id,
    url,
    brand: { '@type': 'Brand', name: 'Dragemor Pottery' },
    ...(hasImage ? { image: photoUrls } : {}),
    ...(validPrice ? { offers: {
      '@type': 'Offer',
      price: price.toFixed(2),
      priceCurrency: 'EUR',
      availability: available && !reserved ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
      url: shopUrl,
      itemCondition: 'https://schema.org/NewCondition',
      shippingDetails,
      hasMerchantReturnPolicy
    }} : {})
  };
  const json = JSON.stringify(productJson).replace(/</g, '\\u003c');
  const photo = hasImage
    ? '<img class="product-photo" src="' + esc(image.slice(BASE.length)) + '" alt="' + esc(displayName + ' – ' + type + (detail ? ' · ' + detail : '')) + '" loading="eager">'
    : '<div class="placeholder" aria-label="Noch kein Produktfoto">Dragemor Pottery</div>';
  // Die Miniaturen sind echte Links: Auch ohne JavaScript bleibt jedes Foto erreichbar.
  // Nur das Hauptfoto wird sofort geladen; Miniaturen laden bei Bedarf.
  const galleryThumbs = photoUrls.length > 1 ? photoUrls.map((url, i) => {
    const number = i + 1;
    const relativeUrl = esc(url.slice(BASE.length));
    return '<a class="photo-thumb" data-dp-photo-thumb href="' + relativeUrl +
      '" target="_blank" rel="noopener" aria-label="Foto ' + number + ' von ' +
      photoUrls.length + ' anzeigen"' + (i === 0 ? ' aria-current="true"' : '') +
      '><img src="' + relativeUrl + '" alt="" width="64" height="64" loading="lazy" decoding="async"></a>';
  }).join('') : '';
  const gallery = hasImage
    ? '<div class="photo-stage" id="dp-photo-stage"><a class="photo-link" id="dp-full-photo-link" href="' +
      esc(image.slice(BASE.length)) + '" target="_blank" rel="noopener" aria-label="Produktfoto vergrößern">' + photo + '</a>' +
      (galleryThumbs ? '<button class="photo-arrow photo-prev" id="dp-photo-prev" type="button" aria-label="Vorheriges Produktfoto" hidden>‹</button><button class="photo-arrow photo-next" id="dp-photo-next" type="button" aria-label="Nächstes Produktfoto" hidden>›</button>' : '') +
      '</div><p class="photo-hint"><span id="dp-photo-count" aria-live="polite">' +
      (galleryThumbs ? 'Foto 1 von ' + photoUrls.length + ' · ' : '') +
      '</span>Antippen zum Vergrößern</p>' +
      (galleryThumbs ? '<div class="photo-thumbs" id="dp-photo-thumbs" role="group" aria-label="Weitere Produktfotos">' + galleryThumbs + '</div>' : '')
    : photo;
  const availability = reserved ? 'Kurzzeitig reserviert' : available ? 'Einzelstück verfügbar' : 'Dieses Einzelstück ist derzeit nicht verfügbar';
  const canBuy = available && !reserved && validPrice;
  const quickFacts = [isLeather ? 'Leder' : 'Steinzeug', detail.replace(/(\d)(?=(?:ml|cl|mm|cm|l)\b)/gi, '$1 '), 'Handgefertigt']
    .filter(Boolean).map(esc).join(' · ');
  const readyToShip = available && validPrice && hasImage && !isLeather;
  const seriesCards = series.map(piece => {
    const pieceId = String(piece.product_id);
    const picture = Number(piece.image_count || 0) > 0
      ? '/api/products?image=1&id=' + encodeURIComponent(pieceId) : '/' + fallbackPhotos[pieceId];
    return '<li><a href="/produkt/' + encodeURIComponent(pieceId) + '"><img src="' + esc(picture) +
      '" alt="' + esc(piece.name || name) + '" loading="lazy" width="160" height="160"><span>' +
      esc(piece.measure || piece.name || name) + '</span><strong>' +
      esc((Number(piece.price)/100).toLocaleString('de-DE',{style:'currency',currency:'EUR'})) +
      '</strong></a></li>';
  }).join('');
  const action = available ? 'Zum Stück im Shop' : 'Weitere Keramik entdecken';
  const destination = available ? '/?product=' + encodeURIComponent(id) : '/';
  return [
    '<!doctype html><html lang="de"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png">',
    '<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">',
    '<link rel="manifest" href="/site.webmanifest">',
    '<meta name="robots" content="' + (!id.startsWith('sandbox-live-checkout-') && available && validPrice && hasImage && name ? 'index,follow' : 'noindex,follow') + '">',
    '<title>' + esc(title) + '</title>',
    '<meta name="description" content="' + esc(summary) + '">',
    '<link rel="canonical" href="' + esc(url) + '">',
    '<meta property="og:type" content="product">',
    '<meta property="og:title" content="' + esc(title) + '">',
    '<meta property="og:description" content="' + esc(summary) + '">',
    '<meta property="og:url" content="' + esc(url) + '">',
    (hasImage ? '<meta property="og:image" content="' + esc(image) + '">' : ''),
    '<script type="application/ld+json">' + json + '</script>',
    '<style>',
    '*{box-sizing:border-box}body{margin:0;background:#fff;color:#26362e;font-family:Georgia,serif;line-height:1.65}',
    'a{color:inherit}header{padding:19px 5vw;background:#344e40;color:#fff}header a{text-decoration:none;letter-spacing:.18em;font-size:1.3rem}',
    'main{max-width:1060px;margin:54px auto;padding:0 24px;display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:48px;align-items:start}',
    '.product-photo,.placeholder{width:100%;display:block;object-fit:contain;max-height:640px;border-radius:14px;background:#fff}',
    '.placeholder{aspect-ratio:1;display:flex;align-items:center;justify-content:center;color:#687869;font-size:1.5rem;letter-spacing:.1em}',
    '.eyebrow{text-transform:uppercase;letter-spacing:.18em;font:12px Arial,sans-serif;color:#667c70}',
    'h1{font-weight:400;line-height:1.2;font-size:clamp(2.2rem,4vw,3.4rem);margin:14px 0 20px}',
    '.details{white-space:pre-line;overflow-wrap:anywhere}.price{font-size:1.45rem;margin:18px 0}',
    '.shipping-info{font:13px Arial,sans-serif;line-height:1.5;color:#536f5a;margin:-8px 0 16px}',
    '.availability{color:#45604b;font:600 14px Arial,sans-serif;margin:0 0 8px}',
    '.purchase-panel{background:#fff;border:1px solid #e0e5df;border-radius:14px;padding:18px;margin:12px 0 24px}',
    '.purchase-panel .price{font-size:2rem;line-height:1.2;margin:8px 0 16px}.purchase-panel .shipping-info{margin:8px 0}.purchase-panel .button{display:block;text-align:center}',
    '.product-facts{margin:8px 0 24px}.product-facts>div{display:grid;grid-template-columns:minmax(95px,.75fr) minmax(0,1.25fr);gap:10px;padding:10px 0;border-bottom:1px solid #d9e0d1}.product-facts dt{font-weight:bold;font-size:.88rem}.product-facts dd{margin:0;white-space:pre-line;overflow-wrap:anywhere;font-size:.93rem}h2{font-size:1.3rem;font-weight:400;margin:20px 0 8px}',
    '.purchase-confidence{border:1px solid #d9e0d1;background:#f0f3ed;border-radius:12px;padding:15px 18px;margin:20px 0 12px;font:13px Arial,sans-serif;line-height:1.65;color:#435b4a}',
    '.purchase-confidence p{margin:4px 0}.purchase-confidence a{color:#314b3d;text-decoration:underline;text-underline-offset:3px}',
    '.button{display:inline-block;background:#344e40;color:#fff;padding:14px 22px;border-radius:5px;text-decoration:none;margin-top:18px;font:14px Arial,sans-serif}',
    '.button:focus,.button:hover{background:#263a30}.back{display:block;margin-top:28px;font:13px Arial,sans-serif}',
    'footer{padding:35px 24px;text-align:center;color:#65776d;font-size:13px}',
    '[hidden]{display:none!important}header{display:flex;align-items:center;gap:14px;padding:12px 5vw}header a:nth-child(2){flex:1;font-size:1rem}header .header-heart{border:1px solid #aebba7;background:transparent;color:#fff;border-radius:20px;padding:8px 12px;white-space:nowrap;font:inherit;cursor:pointer}',
    'header .header-cart-link{display:inline-flex;align-items:center;justify-content:center;gap:4px;min-width:42px;min-height:40px;color:#fff;text-decoration:none;letter-spacing:0;font:600 .85rem Arial,sans-serif;flex-shrink:0}header .header-cart-link svg{flex-shrink:0}',
    '.photo-link{display:block}.photo-hint{margin:4px 0 0;text-align:center;color:#65776d;font-size:.75rem}.price-line{display:flex;align-items:center;justify-content:space-between;gap:10px}.purchase-panel .price{margin:0;font-size:1.75rem;white-space:nowrap}.price-line .availability{margin:0;text-align:right;font-size:.8rem}.purchase-panel{padding:14px;margin:10px 0 16px}.purchase-panel .shipping-info{margin:7px 0 12px;font-size:.8rem;line-height:1.4}',
    '.purchase-actions{display:grid;gap:8px}.purchase-panel .button{width:100%;margin:0;border:1px solid #344e40;border-radius:28px;cursor:pointer;font:600 1rem Georgia,serif;padding:11px 12px;min-height:44px}.purchase-panel .button.paypal-action{background:#ffc439;color:#003087;border-color:#ffc439}.purchase-panel .button.outline{background:transparent;color:#344e40}.purchase-panel .button:disabled{opacity:.6;cursor:wait}.remember-action{display:block;margin:10px auto 0;border:0;background:transparent;color:#344e40;cursor:pointer;font:inherit;text-decoration:underline;min-height:36px}',
    '.series-link{display:block;color:#344e40;font-size:.95rem;text-underline-offset:3px;margin:12px 0}.series-pieces{list-style:none;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(115px,1fr));gap:10px;margin:8px 0}.series-pieces li{min-width:0}.series-pieces a{display:flex;flex-direction:column;gap:4px;text-decoration:none;font-size:.85rem;overflow-wrap:anywhere}.series-pieces img{width:100%;height:auto;aspect-ratio:1;object-fit:contain;background:#eae8de;border-radius:8px}.series-pieces strong{color:#344e40}',
    '.info-section{border-bottom:1px solid #d9e0d1;padding:9px 0}.info-section summary{font-weight:600;cursor:pointer;padding:7px 0;min-height:40px}.info-section .details{font-size:.94rem;line-height:1.5;padding:4px 0 10px}.info-section .product-facts{margin:4px 0 8px}.purchase-confidence{margin:4px 0 8px;padding:10px 12px}.back{margin-top:14px}footer{padding:20px 16px}',
    '@media(max-width:720px){main{grid-template-columns:1fr;margin:14px auto;gap:12px;padding:0 16px}.product-photo,.placeholder{height:min(32vh,240px);max-height:240px;object-fit:contain}header{padding:10px 16px}header a{font-size:1rem}header a:nth-child(2){font-size:.86rem;letter-spacing:.12em}.eyebrow{font-size:10px;letter-spacing:.12em}h1{font-size:clamp(1.65rem,6vw,2.1rem);margin:7px 0 10px}.purchase-panel{margin:8px 0 12px}.price-line .availability{font-size:.75rem}}',
    '.photo-section{min-width:0}.photo-stage{position:relative}.photo-stage .product-photo{height:clamp(300px,38vw,520px);object-fit:contain}.photo-arrow{position:absolute;top:50%;transform:translateY(-50%);z-index:1;border:1px solid #fff9;background:#344e40e8;color:#fff;border-radius:50%;width:44px;height:44px;display:grid;place-items:center;cursor:pointer;font:30px/1 Georgia,serif}.photo-prev{left:10px}.photo-next{right:10px}.photo-thumbs{display:flex;gap:8px;overflow-x:auto;padding:5px 3px 8px;scroll-padding-inline:3px;margin-top:3px}.photo-thumb{flex:0 0 64px;height:64px;border:2px solid transparent;border-radius:8px;padding:2px;background:#fff;overflow:hidden}.photo-thumb img{display:block;width:100%;height:100%;object-fit:contain;border-radius:4px}.photo-thumb[aria-current="true"]{border-color:#9c7944}.photo-thumb:focus-visible,.photo-arrow:focus-visible,.photo-link:focus-visible{outline:2px solid #344e40;outline-offset:2px}@media(max-width:720px){.photo-stage .product-photo{height:min(32vh,240px);max-height:240px}.photo-thumb{flex-basis:50px;height:50px}}',
    /* Ruhige Produktansicht: kurze Fakten, klare Kaufreihenfolge und kompakte Informationszeilen. */
    'body{font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55}header a,h1{font-family:Georgia,serif}h1{font-size:clamp(1.9rem,3vw,2.65rem);line-height:1.15;margin:0 0 12px;overflow-wrap:anywhere}.purchase-panel{margin:0 0 14px;padding:14px}.price-line{flex-wrap:wrap;gap:4px 12px}.price-line .availability{margin-left:auto}.price-line [data-dp-reservation]{flex-basis:100%}.purchase-panel .price{font:400 1.65rem/1.2 Georgia,serif}.quick-facts{margin:6px 0 8px;color:#40584b;font-size:.95rem;overflow-wrap:anywhere}.purchase-panel .compact-shipping{margin:0 0 10px;color:#52675a;font-size:.78rem;line-height:1.45}.compact-shipping span{display:block}.purchase-actions{gap:7px}.purchase-panel .button{font:600 .94rem/1.2 Arial,Helvetica,sans-serif;min-height:44px}.purchase-panel .express-action{background:transparent;color:#344e40;border:0;text-decoration:underline;text-underline-offset:3px;min-height:36px;padding:6px 10px;font-size:.85rem}.purchase-panel .express-action:hover,.purchase-panel .express-action:focus-visible{background:#e5ebe2}#dp-seo-purchase-status:empty{display:none}.remember-action{margin:1px auto 0;font-size:.88rem;min-height:36px}.info-section{padding:0}.info-section summary{min-height:46px;padding:13px 10px 13px 2px;font:600 .95rem/1.3 Arial,Helvetica,sans-serif;list-style:none;position:relative;padding-right:28px}.info-section summary::-webkit-details-marker{display:none}.info-section summary::after{content:"";position:absolute;right:9px;top:17px;width:8px;height:8px;border-right:2px solid #53675a;border-bottom:2px solid #53675a;transform:rotate(45deg)}.info-section[open] summary::after{transform:rotate(225deg);top:20px}.info-section summary:focus-visible{outline:2px solid #344e40;outline-offset:2px}.info-section .details{font-size:.94rem;line-height:1.6}.related-links{display:flex;flex-direction:column;gap:8px;margin-top:18px}.related-links .back{margin:0;font:14px/1.5 Arial,Helvetica,sans-serif;text-underline-offset:3px}@media(max-width:720px){main{gap:10px;margin:12px auto}h1{font-size:clamp(1.45rem,6vw,1.9rem);margin:2px 0 10px}.purchase-panel{padding:12px;margin:0 0 10px}.quick-facts{font-size:.88rem}.purchase-panel .compact-shipping{font-size:.75rem}.purchase-panel .price{font-size:1.5rem}.info-section summary{min-height:44px}}',
    '#dp-full-photo{position:fixed;inset:0;box-sizing:border-box;width:100%;height:100%;max-width:none;max-height:none;margin:0;padding:16px;border:0;background:#141813;color:#fff;overflow:hidden}#dp-full-photo[open]{display:grid;place-items:center}#dp-full-photo::backdrop{background:#141813}#dp-full-image{max-width:100%;max-height:calc(100dvh - 100px);object-fit:contain;touch-action:pan-y pinch-zoom}#dp-full-photo button{position:absolute;z-index:2;display:grid;place-items:center;width:48px;height:48px;border-radius:50%;border:1px solid #e8e4d8;background:#252a25dd;color:white;font:36px/1 Georgia,serif;cursor:pointer}#dp-full-close{top:12px;right:12px}#dp-full-prev{left:12px;top:50%;transform:translateY(-50%)}#dp-full-next{right:12px;top:50%;transform:translateY(-50%)}#dp-full-count{position:absolute;bottom:18px;left:50%;transform:translateX(-50%);background:#252a25dd;color:white;border-radius:20px;margin:0;padding:6px 15px;font:14px/1.5 Arial,sans-serif}#dp-full-photo [hidden]{display:none!important}#dp-full-photo button:focus-visible{outline:2px solid white;outline-offset:3px}',
    /* Klarer Kaufbereich: großes Warenkorb-Ziel, erkennbare Direktkauf-Optionen, weißer Hintergrund. */
    'header .header-cart-link{display:grid;grid-template-columns:30px auto;justify-content:center;justify-items:center;gap:0 4px;min-width:76px;min-height:54px;padding:5px 8px;background:#fff;color:#344e40;border-radius:10px;font-size:1rem}header .header-cart-link svg{width:30px;height:30px}header .header-cart-link .cart-label{grid-column:1/-1;font:700 .8rem/1.2 Arial,Helvetica,sans-serif}header .header-cart-link:focus-visible{outline:2px solid #fff;outline-offset:3px}.purchase-actions{gap:8px;margin:12px 0}.purchase-panel .cart-action{display:flex;align-items:center;justify-content:center;gap:10px;min-height:60px;padding:14px 12px;font:700 1.17rem/1.2 Arial,Helvetica,sans-serif;letter-spacing:.01em}.cart-action svg{width:27px;height:27px;flex-shrink:0}.purchase-panel .paypal-action{min-height:50px;font-size:1rem}.purchase-panel .express-action{border:1px solid #344e40;background:#fff;text-decoration:none;min-height:44px;font-size:.95rem}.purchase-panel .button:focus-visible{outline:2px solid #344e40;outline-offset:3px}.purchase-panel .compact-shipping{margin:12px 0 4px}.purchase-confidence{background:#fff}@media(max-width:720px){header{gap:8px}header a:nth-child(2){min-width:0;font-size:.8rem;letter-spacing:.08em}header .header-heart{padding:7px 9px}header .header-cart-link{padding:4px 6px;min-width:70px;min-height:52px}.purchase-panel .cart-action{min-height:58px;font-size:1.13rem}}',
    '</style></head><body>',
    '<header><a href="/produkte" aria-label="Zur Produktübersicht">←</a><a href="/">DRAGEMOR POTTERY</a><button type="button" class="header-heart" data-dp-favourites-open data-dp-favourites-compact aria-label="Merkliste">♡ 0</button><a class="header-cart-link" href="/?cart=open" aria-label="Warenkorb öffnen (0 Artikel)"><svg aria-hidden="true" focusable="false" width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 7h14l1.2 14H3.8L5 7Z"/><path d="M8.5 9V5.5a3.5 3.5 0 0 1 7 0V9"/></svg><span data-dp-cart-count>0</span><span class="cart-label">Warenkorb</span></a></header>',
    '<main><section class="photo-section">' + gallery + '</section><section>',
    '<h1>' + esc(displayName) + '</h1>',
    '<div class="purchase-panel">',
    '<div class="price-line">' + (priceLabel ? '<div class="price">' + esc(priceLabel) + '</div>' : '') + '<p class="availability" id="dp-seo-availability" data-dp-product="' + esc(id) + '">' + esc(availability) + '</p></div>',
    (reserved ? '<p class="shipping-info" data-dp-reservation="' + esc(product.reservedUntil ? new Date(product.reservedUntil).toISOString() : '') + '">Gerade in einem Bezahlvorgang. Eine Freigabe ist nur möglich, falls nicht verkauft.</p>' : ''),
    '<p class="quick-facts">' + quickFacts + '</p>',
    '<div id="dp-seo-purchase" class="purchase-actions" data-product="' + esc(id) + '"' + (canBuy ? '' : ' hidden') + '>',
    '<button type="button" class="button cart-action" data-dp-buy="cart"><svg aria-hidden="true" focusable="false" width="27" height="27" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 7h14l1.2 14H3.8L5 7Z"/><path d="M8.5 9V5.5a3.5 3.5 0 0 1 7 0V9"/></svg>In den Warenkorb</button>',
    '<button type="button" class="button paypal-action" data-dp-buy="paypal" hidden>Mit PayPal kaufen</button>',
    '<button type="button" class="button express-action" data-dp-buy="stripe">Direkt zur Kasse</button>',
    '</div>',
    '<p class="shipping-info" id="dp-seo-purchase-status" role="status" aria-live="polite"></p>',
    '<a class="button" id="dp-seo-shop-link" href="' + esc(destination) + '"' + (canBuy ? ' hidden' : '') + '>' + esc(action) + '</a>',
    '<noscript><a class="button" href="' + esc(destination) + '">Zum Shop</a></noscript>',
    (priceLabel ? '<p class="shipping-info compact-shipping"><span>DHL versichert: 6,99 € (DE) · ab 65 € kostenlos</span><span>Abholung kostenlos' + (readyToShip ? ' · Versandfertig in 1–2 Werktagen' : '') + '</span></p>' : ''),
    '<button type="button" class="remember-action" data-dp-favourite="' + esc(id) + '" data-dp-name="' + esc(displayName) + '">♡ Stück merken</button>',
    '</div>',
    '<details class="info-section"><summary>Über dieses Unikat</summary>',
    '<div class="details">' + esc(story) + '</div>',
    isBracelet ? '<p>createt by Andre</p>' : '',
    '</details><details class="info-section"><summary>Material &amp; Pflege</summary>',
    '<dl class="product-facts">',
    '<div><dt>Material</dt><dd>' + esc(isLeather ? 'Leder – Einzelheiten siehe Beschreibung' : 'Steinzeugkeramik') + '</dd></div>',
    (detail ? '<div><dt>Maße / Volumen</dt><dd>' + esc(detail) + '</dd></div>' : ''),
    '<div><dt>Herstellung</dt><dd>Handgefertigtes Einzelstück</dd></div>',
    (careLines.length ? '<div><dt>Pflege &amp; Verwendung</dt><dd>' + esc(careLines.join('\n')) + '</dd></div>' : ''),
    '</dl></details>',
    '<details class="info-section"><summary>Versand &amp; Widerruf</summary>',
    '<div class="purchase-confidence">',
    '<p>DHL versichert · Versand 6,99 € innerhalb Deutschlands, ab 65 € Warenwert kostenlos. Kostenlose Selbstabholung in Tielen nach Terminabsprache. Bei vorrätiger Keramik in der Regel Versand in 1–2 Werktagen nach Bestelleingang, zuzüglich DHL-Laufzeit.</p>',
    '<p><strong>Sicher bezahlen:</strong> Die verfügbaren sicheren Zahlarten siehst du im Warenkorb und an der Kasse.</p>',
    '<p><strong>Widerruf:</strong> Grundsätzlich gilt ein 14-tägiges Widerrufsrecht. <a href="' + BASE + '/#widerruf">Widerrufsrecht ansehen</a>.</p>',
    '<p>Fragen zum Einzelstück? <a href="/#kontakt">Persönlich Kontakt aufnehmen</a>.</p>',
    '</div></details>',
    (seriesCards ? '<details class="info-section" id="series-pieces"><summary>Weitere Stücke dieser Serie (' + series.length + ')</summary><ul class="series-pieces">' + seriesCards + '</ul></details>' : ''),
    '<nav class="related-links" aria-label="Weiter stöbern">',
    (linkedCategory && Object.hasOwn(categoryPages, linkedCategory) ? '<a class="back" href="/' + esc(linkedCategory) + '">Weitere ' + esc(categoryPages[linkedCategory].label) + ' entdecken</a>' : ''),
    '<a class="back" href="/produkte">Alle verfügbaren Stücke ansehen</a>',
    '<a class="back" href="/">← Zurück zu Dragemor Pottery</a>',
    '</nav></section></main><footer>Mit Liebe von Hand gefertigt · Dragemor Pottery</footer>',
    (hasImage ? '<dialog id="dp-full-photo" aria-label="Vergrößerte Produktfotos"><button id="dp-full-close" type="button" aria-label="Fotoansicht schließen">&times;</button><button id="dp-full-prev" type="button" aria-label="Vorheriges Produktfoto" hidden>‹</button><button id="dp-full-next" type="button" aria-label="Nächstes Produktfoto" hidden>›</button><img id="dp-full-image" alt="Vergrößertes Produktfoto"><p id="dp-full-count" aria-live="polite" hidden></p></dialog><script src="/product-photo-viewer.js" defer></script>' : ''),
    '<script src="/guest-shop.js" defer></script></body></html>'
  ].join('\n');
}

export async function serveProductPage(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).send('Methode nicht erlaubt');
  }
  const id = req.query?.id;
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(id)) {
    return res.status(404).send('Produkt nicht gefunden');
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=60');
  if (!process.env.DATABASE_URL) {
    return res.status(503).send('Der Produktkatalog ist derzeit nicht verfügbar.');
  }
  try {
    const sql = neon(process.env.DATABASE_URL);
    const rows = await sql.query(
      "SELECT product_id, status, name, category, price, measure, description, " +
      "CASE WHEN jsonb_typeof(to_jsonb(images)) = 'array' " +
      "THEN jsonb_array_length(to_jsonb(images)) ELSE 0 END AS image_count " +
      "FROM products WHERE product_id = $1 LIMIT 1",
      [id]
    );
    if (!rows.length) {
      res.setHeader('X-Robots-Tag', 'noindex');
      return res.status(404).send('Produkt nicht gefunden');
    }
    const product = rows[0];
    const stock = await sql.query("SELECT to_regclass('public.stripe_stock_claims') AS relation");
    if (stock[0]?.relation && product.status === 'available') {
      await refreshExpiredStripeClaims(sql);
      const claims = await sql.query("SELECT created_at + INTERVAL '31 minutes' AS reserved_until FROM stripe_stock_claims WHERE status='active' AND $1 = ANY(product_ids) LIMIT 1", [id]);
      product.reserved = claims.length > 0;
      product.reservedUntil = claims[0]?.reserved_until || null;
      if(product.reserved) res.setHeader('Cache-Control', 'private, no-store');
    }
    let series = [];
    try { series = await loadSeriesProducts(sql, product, Boolean(stock[0]?.relation)); }
    catch (err) { console.warn('Serienstücke konnten nicht geladen werden:', err?.message); }
    return res.status(200).send(renderProduct(product, series));
  } catch (err) {
    console.error('Produktseite:', err);
    return res.status(503).send('Produktseite vorübergehend nicht erreichbar.');
  }
}



/**
 * Google Merchant Center RSS 2.0 product feed.
 * Same publication rules as the search sitemap; prices come from Stripe cents.
 * Omits sold, removed, photo-less and unpublished products.
 * Do not include shipping costs here: configure shipping in Merchant Center.
 */
export async function serveMerchantFeed(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).send('Methode nicht erlaubt');
  }
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=300');
  if (!process.env.DATABASE_URL) {
    return res.status(503).send('Produktfeed vorübergehend nicht verfügbar.');
  }

  try {
    const sql = neon(process.env.DATABASE_URL);
    const [rows, table] = await Promise.all([
      sql.query(
        "SELECT product_id, name, category, price, measure, description, " +
        "CASE WHEN jsonb_typeof(to_jsonb(images)) = 'array' " +
        "THEN jsonb_array_length(to_jsonb(images)) ELSE 0 END AS image_count " +
        "FROM products WHERE status = 'available' ORDER BY product_id"
      ),
      sql.query("SELECT to_regclass('public.deleted_products') AS relation")
    ]);

    const deleted = new Set(
      table[0]?.relation
        ? (await sql.query('SELECT product_id FROM deleted_products')).map(row => String(row.product_id))
        : []
    );
    const eligible = rows.filter(row => {
      const id = String(row.product_id || '');
      const listed = id.startsWith('produkt-') || publishedLegacyProductIds.has(id);
      const hasImage = Number(row.image_count || 0) > 0 || Boolean(fallbackPhotos[id]);
      const validPrice = Number.isInteger(Number(row.price)) && Number(row.price) > 0;
      const category = String(row.category || '').toLowerCase();
      // First feed for the Dragemor ceramic line, not André's separately made leather goods.
      const ceramic = !id.startsWith('leder-') && category !== 'leder';
      return ceramic && /^[A-Za-z0-9_-]{1,100}$/.test(id) && listed &&
        !retiredProductIds.has(id) && !deleted.has(id) &&
        Boolean(String(row.name || '').trim()) && validPrice && hasImage;
    });

    const items = eligible.map(row => {
      const id = String(row.product_id);
      const title = merchantProductTitle(row);
      const desc = String(row.description || 'Handgefertigte Steinzeugkeramik aus der Keramikmanufaktur Dragemor Pottery.')
        .replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 5000);
      const image = Number(row.image_count || 0) > 0
        ? BASE + '/api/products?image=1&id=' + encodeURIComponent(id)
        : BASE + '/' + fallbackPhotos[id];
      const link = BASE + '/produkt/' + encodeURIComponent(id);
      const price = (Number(row.price) / 100).toFixed(2) + ' EUR';
      const item = [
        '<item>',
        '<g:id>' + esc(id) + '</g:id>',
        '<title>' + esc(title) + '</title>',
        '<description>' + esc(desc) + '</description>',
        '<link>' + esc(link) + '</link>',
        '<g:image_link>' + esc(image) + '</g:image_link>',
        '<g:availability>in_stock</g:availability>',
        '<g:price>' + price + '</g:price>',
        '<g:condition>new</g:condition>',
        '<g:brand>Dragemor Pottery</g:brand>',
        '<g:identifier_exists>no</g:identifier_exists>',
        ...(String(row.category || '').trim()
          ? ['<g:product_type>' + esc(row.category) + '</g:product_type>'] : []),
        '</item>'
      ];
      return item.join('\n');
    });

    return res.status(200).send([
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">',
      '<channel>',
      '<title>Dragemor Pottery – handgefertigte Keramik</title>',
      '<link>' + BASE + '/</link>',
      '<description>Aktuell verfügbare handgemachte Keramik-Unikate</description>',
      ...items,
      '</channel>',
      '</rss>'
    ].join('\n'));
  } catch (error) {
    console.error('Merchant Center Produktfeed:', error);
    return res.status(503).send('Produktfeed vorübergehend nicht verfügbar.');
  }
}

// Übersicht und Sitemap verwenden denselben aktuellen, veröffentlichten Bestand.
export async function loadPublishedProducts(sql) {
  const [rows, table] = await Promise.all([
    sql.query(
      "SELECT product_id, updated_at, name, category, price, measure, description, " +
      "CASE WHEN jsonb_typeof(to_jsonb(images)) = 'array' " +
      "THEN jsonb_array_length(to_jsonb(images)) ELSE 0 END AS image_count " +
      "FROM products WHERE status = 'available' ORDER BY updated_at DESC, product_id"
    ),
    sql.query("SELECT to_regclass('public.deleted_products') AS relation")
  ]);
  const deleted = new Set(table[0]?.relation
    ? (await sql.query('SELECT product_id FROM deleted_products')).map(row => String(row.product_id))
    : []);
  return rows.filter(row => {
    const id = String(row.product_id || '');
    const listed = id.startsWith('produkt-') || publishedLegacyProductIds.has(id);
    const pictureAvailable = Number(row.image_count || 0) > 0 || Boolean(fallbackPhotos[id]);
    return /^[A-Za-z0-9_-]{1,100}$/.test(id) && listed &&
      !retiredProductIds.has(id) && !deleted.has(id) &&
      Boolean(String(row.name || '').trim()) &&
      Number.isInteger(Number(row.price)) && Number(row.price) > 0 && pictureAvailable;
  });
}


const categoryPages = Object.freeze({
  'handgemachte-keramiktassen': { label: 'Tassen', title: 'Handgemachte Keramiktassen', intro: 'Eine Lieblingstasse für kleine Rituale: Kaffee am Morgen, Tee am Abend oder eine ruhige Pause. Entdecke handgefertigte Keramiktassen von Dragemor Pottery aus Tielen. Jede Tasse hat ihre eigene Form, Glasur und Persönlichkeit.', detail: 'Volumen, Maße und Pflegehinweise findest du beim jeweiligen Einzelstück. Die Auswahl wechselt mit den Arbeiten aus der Werkstatt.' },
  'keramikbecher': { label: 'Becher', title: 'Handgemachte Keramikbecher', intro: 'Keramikbecher mit lebendigen Glasuren, natürlichen Formen und fühlbaren Strukturen begleiten deinen Alltag. Entdecke individuelle Stücke aus der Werkstatt von Dragemor Pottery in Schleswig-Holstein.', detail: 'Die Becher unterscheiden sich in Volumen, Form und Oberfläche. Wähle das Stück, das zu deinem persönlichen Trinkritual passt.' },
  'keramikschalen': { label: 'Schalen', title: 'Handgemachte Keramikschalen', intro: 'Erdige Farben, feine Strukturen und individuelle Glasuren machen unsere Keramikschalen zu besonderen Begleitern für gemeinsame Zeit. Jede Schale ist ein handgefertigtes Einzelstück.', detail: 'Ob kleine Schale oder größeres Gefäß: Maße, Material und Hinweise zur Verwendung stehen auf der jeweiligen Produktseite.' },
  'keramikteller': { label: 'Teller', title: 'Handgemachte Keramikteller', intro: 'Individuelle Teller aus Keramik bringen natürliche Formen und lebendige Oberflächen auf den Tisch. Entdecke handgefertigte Einzelstücke mit den unverwechselbaren Glasuren von Dragemor Pottery.', detail: 'Durchmesser und Pflegehinweise findest du beim jeweiligen Teller. Die Auswahl verändert sich, sobald neue Stücke entstehen.' },
  'keramikvasen': { label: 'Vasen & Wohnkeramik', title: 'Handgemachte Vasen & Wohnkeramik', intro: 'Handgefertigte Vasen, Kerzenhalter und besondere Wohnaccessoires bringen natürliche Keramik in dein Zuhause.', detail: 'Maße und Hinweise zur Verwendung findest du beim jeweiligen Einzelstück. Kerzen niemals unbeaufsichtigt brennen lassen.' },
  'kerzenhalter': { label: 'Kerzenhalter', title: 'Handgemachte Keramik-Kerzenhalter', intro: 'Warmes Kerzenlicht und natürliche Keramik schaffen Raum für ruhige Momente. Hier findest du handgefertigte Kerzenhalter und saisonale Leuchter mit individuellen Oberflächen.', detail: 'Die passende Kerzenart und die Maße entnimmst du der Produktbeschreibung. Kerzen niemals unbeaufsichtigt brennen lassen.' },
  'keramik-geschenksets': { label: 'Geschenksets', title: 'Handgemachte Keramik-Geschenksets', intro: 'Besondere Kombinationen für Menschen, denen du eine Freude machen möchtest: handgefertigte Keramik, liebevoll als Set zusammengestellt. Entdecke die aktuell verfügbaren Geschenkideen von Dragemor Pottery.', detail: 'Welche Stücke und Zutaten enthalten sind, steht beim jeweiligen Set. Die Zusammenstellungen können saisonal wechseln.' },
  'lederarmbaender': { label: 'Lederarmbänder', title: 'Handgemachte Lederarmbänder', intro: 'Individuelle Lederarmbänder mit besonderen Schmucknieten, Ornamenten und charaktervollen Details ergänzen das Sortiment von Dragemor Pottery. Entdecke die handgefertigten Lederarbeiten von André.', detail: 'Länge, Breite, Material und Verschluss sind bei jedem Armband angegeben. So kannst du das passende Einzelstück auswählen.' }
});
export const seoCategorySlugs = Object.freeze(Object.keys(categoryPages));
const explicitKinds = Object.freeze({'keramik-33':'handgemachte-keramiktassen'});
export function productCategorySlug(product) {
  const id = String(product.product_id || '');
  const name = String(product.name || '').toLowerCase();
  const description = String(product.description || '').toLowerCase();
  const category = String(product.category || '').toLowerCase();
  const leather = id.startsWith('leder-') || category === 'leder';
  if (leather) return /armb(?:and|änder|aender)/u.test(name+' '+description) ? 'lederarmbaender' : null;
  // Erdtanz keramik-7 is a jug, not a beaker. There is no separate jug SEO page.
  if (id === 'keramik-7') return null;
  if (explicitKinds[id]) return explicitKinds[id];
  const set = /(?:geschenkset|keramikset|(?:^|[\s–-])set(?:[\s–-]|$)|ensemble)/u;
  if (set.test(name) || category === 'geschenksets') return 'keramik-geschenksets';
  const rules = [
    ['kerzenhalter', /(?:kerzenhalter|adventskranz|adventsleuchter|windlicht|kerzenleuchter)/u],
    ['handgemachte-keramiktassen', /tass(?:e|en)(?!stövchen)/u],
    ['keramikbecher', /becher/u],
    ['keramikschalen', /schal(?:e|en)|schüssel/u],
    ['keramikteller', /teller/u],
    ['keramikvasen', /vas(?:e|en)/u]
  ];
  // Do not classify accessories as drinkware or tableware.
  if (/stövchen|teelöffel|keramiklöffel|seifenschale/u.test(name)) return null;
  for (const [slug, rx] of rules) if (rx.test(name)) return slug;
  // Do not infer the form from a vague collection name, volume, or glaze.
  const matches = rules.filter(([,rx]) => rx.test(description));
  return matches.length === 1 ? matches[0][0] : null;
}
function categoryNav(active = '') {
  return '<nav class="category-nav" aria-label="Keramik und Leder nach Produktart"><a href="/produkte"' + (!active ? ' aria-current="page"' : '') + '>Alle Stücke</a>' +
    seoCategorySlugs.filter(slug => slug !== 'kerzenhalter').map(slug => '<a href="/' + slug + '"' + (slug === active ? ' aria-current="page"' : '') + '>' + esc(categoryPages[slug].label) + '</a>').join('') + '</nav>';
}

export function renderProductOverview(products, slug = '') {
  const page = Object.hasOwn(categoryPages, slug) ? categoryPages[slug] : null;
  if (page) products = products.filter(product => {
    const kind = productCategorySlug(product);
    if (slug !== 'keramikvasen') return kind === slug;
    const storedCategory = String(product.category || '').trim().toLowerCase();
    return kind === 'keramikvasen' || kind === 'kerzenhalter' ||
      (kind !== 'keramik-geschenksets' && ['raum für natur', 'kleine schätze'].includes(storedCategory));
  });
  const title = page ? page.title + ' | Dragemor Pottery' : 'Alle verfügbaren Stücke | Dragemor Pottery';
  const summary = page ? seoExcerpt(page.intro) : 'Entdecke verfügbare handgemachte Keramik und Lederarbeiten von Dragemor Pottery. Alle Einzelstücke mit Bild, Preis und eigener Produktseite.';
  const canonical = BASE + '/' + (page ? slug : 'produkte');
  const cards = products.map(product => {
    const id = String(product.product_id);
    const leather = id.startsWith('leder-') || String(product.category || '').toLowerCase() === 'leder';
    const name = dragemorReadableProductName(product.name, product.description, leather, id);
    const image = Number(product.image_count || 0) > 0
      ? '/api/products?image=1&id=' + encodeURIComponent(id)
      : '/' + fallbackPhotos[id];
    const price = (Number(product.price) / 100).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
    // The portrait gift-set photo has its ceramics in the lower half. Keep the original in the gallery.
    const cardClass = id === 'produkt-1797000322624' ? 'piece piece--gift-focus' : 'piece';
    return '<li><a class="' + cardClass + '" href="/produkt/' + encodeURIComponent(id) + '">' +
      '<img src="' + esc(image) + '" alt="' + esc(name) + '" loading="lazy" width="480" height="480">' +
      '<div class="piece-info"><h2>' + esc(name) + '</h2>' +
      (product.measure ? '<p>' + esc(product.measure) + '</p>' : '') +
      '<p class="price">' + esc(price) + '</p><span>Stück ansehen</span></div></a></li>';
  });
  return [
    '<!doctype html><html lang="de"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>' + esc(title) + '</title>',
    '<meta name="description" content="' + esc(summary) + '">',
    '<meta name="robots" content="index,follow">',
    '<link rel="canonical" href="' + esc(canonical) + '">',
    '<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png">',
    '<style>',
    '*{box-sizing:border-box}body{margin:0;background:#f8f6f1;color:#26362e;font:1rem/1.65 Georgia,serif}',
    'a{color:inherit}header{position:sticky;top:0;z-index:10;padding:10px 5vw;background:rgba(207,220,198,.92);color:#344e40;border-bottom:1px solid #c1ceba;backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px)}header a{text-decoration:none;letter-spacing:.15em;font-size:1.2rem}header>a:first-child{min-width:0}',
    'main{max-width:1180px;margin:48px auto;padding:0 24px}h1{font-weight:400;line-height:1.2;font-size:clamp(2rem,5vw,3rem);margin:14px 0}',
    'header{display:flex;align-items:center;justify-content:space-between;gap:12px}header .header-cart-link{display:grid;grid-template-columns:26px auto;align-items:center;justify-content:center;justify-items:center;gap:0 6px;min-width:78px;min-height:50px;padding:5px 9px;border-radius:6px;background:#344e40;color:#fff;text-decoration:none;letter-spacing:0;font:700 .95rem Arial,sans-serif;flex-shrink:0}header .header-cart-link svg{width:26px;height:26px;flex-shrink:0}header .header-cart-link .cart-label{grid-column:1/-1;font:700 .72rem/1.1 Arial,sans-serif}header .header-cart-link:focus-visible{outline:2px solid #344e40;outline-offset:3px}',
    '.intro{max-width:760px}.shop-link{display:inline-block;margin:8px 0 18px;text-underline-offset:4px}.category-nav{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:7px;max-width:760px;margin:12px 0 18px}.category-nav a{display:flex;align-items:center;justify-content:center;text-align:center;min-height:44px;min-width:0;border:1px solid #dce2d8;background:#fff;border-radius:7px;padding:7px 8px;text-decoration:none;font-size:.95rem;line-height:1.25;overflow-wrap:anywhere}.category-nav a:first-child{grid-column:1/-1}.category-nav a[aria-current=page]{background:#344e40;color:#fff}.category-nav a:focus-visible{outline:2px solid #8a6937;outline-offset:3px}.category-detail{max-width:760px;margin:32px 0}',
    '.pieces{list-style:none;padding:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:24px}',
    '.piece{display:block;height:100%;overflow:hidden;background:#fff;border:1px solid #dce2d8;border-radius:14px;text-decoration:none}',
    '.piece:hover{border-color:#667c70}.piece:focus-visible{outline:3px solid #8a6937;outline-offset:4px}',
    '.piece img{width:100%;height:auto;aspect-ratio:1;object-fit:cover;display:block;background:#eae8de}.piece--gift-focus img{object-position:center 96%}',
    '.piece-info{padding:18px}.piece h2{font-size:1.25rem;font-weight:400;line-height:1.4;margin:0 0 8px;word-break:normal;overflow-wrap:break-word;-webkit-hyphens:none;hyphens:none}',
    '.piece p{margin:4px 0}.price{font-size:1.15rem}.piece span{display:block;margin-top:12px;font-size:.9rem;text-decoration:underline;text-underline-offset:3px}',
    'footer{padding:24px;text-align:center;color:#536f5a}footer a{display:inline-block;margin:8px}',
    '@media(max-width:680px){.category-nav{grid-template-columns:repeat(2,minmax(0,1fr))}.pieces{grid-template-columns:minmax(0,1fr);gap:10px;margin-top:8px}.piece{display:grid;grid-template-columns:clamp(110px,34vw,150px) minmax(0,1fr);align-items:center;gap:12px;padding:5px 0 10px;border:0;border-bottom:1px solid #dce2d8;border-radius:0;background:transparent;height:auto}.piece img{width:100%;height:auto;aspect-ratio:1;border-radius:6px}.piece-info{padding:0 4px 0 0;min-width:0}.piece h2{font-size:1.03rem;line-height:1.25;margin:0 0 5px}.piece p{font-size:.85rem;line-height:1.3;margin:3px 0}.piece p.price{font-size:1.08rem;font-weight:600;margin:6px 0 2px}.piece span{font-size:.8rem;margin-top:5px;line-height:1.3}}@media(max-width:540px){main{margin:22px auto;padding:0 18px}header{padding:8px 5vw;gap:8px}header a{font-size:clamp(.86rem,4vw,1rem);letter-spacing:.10em}.category-nav a{font-size:.92rem}}',
    '</style></head><body>',
    '<header><a href="/">DRAGEMOR POTTERY</a><a class="header-cart-link" href="/?cart=open" aria-label="Warenkorb öffnen (0 Artikel)"><svg aria-hidden="true" focusable="false" width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 7h14l1.2 14H3.8L5 7Z"/><path d="M8.5 9V5.5a3.5 3.5 0 0 1 7 0V9"/></svg><span data-dp-cart-count>0</span><span class="cart-label">Warenkorb</span></a></header><main>',
    '<h1>' + esc(page ? page.title : 'Alle verfügbaren Stücke') + '</h1>',
    '<p class="intro">' + esc(page ? page.intro : 'Handgefertigte Keramik und Lederarbeiten – verfügbare Unikate.') + '</p>',
    categoryNav(page ? slug : ''),
    '<a class="shop-link" href="/#keramik">Keramik nach Kategorien entdecken</a>',
    products.length ? '<ul class="pieces">' + cards.join('\n') + '</ul>' : '<p>Zurzeit sind keine Stücke verfügbar. Neue Arbeiten findest du bald wieder hier.</p>',
    (page ? '<p class="category-detail">' + esc(page.detail) + '</p>' : ''),
    '<p>DHL-Versand: 6,99 € pro Bestellung (DE), ab 65 € Warenwert kostenlos. Selbstabholung in Tielen kostenlos.</p>',
    '</main><footer><a href="/">Zur Startseite</a><a href="/#kontakt">Kontakt</a><a href="/#impressum">Impressum</a><a href="/#datenschutz">Datenschutz</a><a href="/#widerruf">Widerrufsrecht</a></footer><script src="/guest-shop.js" defer></script></body></html>'
  ].join('\n');
}

export async function serveProductOverview(req, res, dependencies = {}) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).send('Methode nicht erlaubt');
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=60');
  try {
    if (!dependencies.sql && !process.env.DATABASE_URL) throw new Error('Katalog nicht konfiguriert');
    const sql = dependencies.sql || neon(process.env.DATABASE_URL);
    const slug = req.query?.category ?? '';
    if (typeof slug !== 'string' || (slug && !Object.hasOwn(categoryPages, slug))) { res.setHeader('Cache-Control', 'no-store'); return res.status(404).send('Kategorie nicht gefunden'); }
    return res.status(200).send(renderProductOverview(await loadPublishedProducts(sql), slug));
  } catch (error) {
    console.error('Produktübersicht:', error);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(503).send('Die Produktübersicht ist vorübergehend nicht verfügbar. Bitte versuche es später erneut.');
  }
}

// Dynamische Sitemap: nur derzeit verfügbare, echte Produkte.




export function renderProductSitemap(rows) {
  const entries = rows
    .map(row => {
      const url = 'https://www.dragemor-pottery.de/produkt/' + encodeURIComponent(row.product_id);
      const updated = row.updated_at ? new Date(row.updated_at) : null;
      const lastmod = updated && !Number.isNaN(updated.getTime())
        ? '<lastmod>' + updated.toISOString().slice(0, 10) + '</lastmod>' : '';
      const photos = productPhotoUrls(BASE, String(row.product_id), row.image_count, fallbackPhotos[String(row.product_id)] || '');
      const imageTags = photos.map(photo => '<image:image><image:loc>' + esc(photo) + '</image:loc></image:image>').join('');
      return '  <url><loc>' + esc(url) + '</loc>' + lastmod + imageTags + '</url>';
    });
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">',
    ...entries,
    '</urlset>'
  ].join('\n');
  return xml;
}

export async function serveProductSitemap(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).send('Methode nicht erlaubt');
  }
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=300');
  if (!process.env.DATABASE_URL) {
    return res.status(503).send('Sitemap vorübergehend nicht verfügbar.');
  }
  try {
    const sql = neon(process.env.DATABASE_URL);
    const rows = await loadPublishedProducts(sql);
    const xml = renderProductSitemap(rows);
    return res.status(200).send(xml);
  } catch (err) {
    console.error('Produkt-Sitemap:', err);
    return res.status(503).send('Sitemap vorübergehend nicht verfügbar.');
  }
}
