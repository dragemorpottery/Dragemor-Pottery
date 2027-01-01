import test from 'node:test';
import assert from 'node:assert/strict';
import { renderProduct } from '../lib/seo.js';

const item = {
  product_id:'produkt-layout-test', name:'Whispering Stars – Tasse',
  description:'Eine ausführliche Geschichte über das Unikat.\nPflege: Handwäsche.',
  category:'Momente des Innehaltens', measure:'350ml', price:1800,
  status:'available', image_count:3
};

test('compact purchase introduction keeps all three existing purchase actions and shipping details', () => {
  const page = renderProduct(item);
  assert.match(page, /<h1>Whispering Stars – Tasse<\/h1>/);
  assert.match(page, /<p class="quick-facts">Steinzeug · 350 ml · Handgefertigt<\/p>/);
  assert.ok(page.indexOf('class="quick-facts"') < page.indexOf('id="dp-seo-purchase"'));
  assert.match(page, /DHL versichert: 6,99 € \(DE\) · ab 65 € kostenlos/);
  assert.match(page, /Abholung kostenlos · Versandfertig in 1–2 Werktagen/);
  const actions = page.match(/<div id="dp-seo-purchase"[\s\S]*?<\/div>/)?.[0];
  assert.ok(actions);
  assert.deepEqual([...actions.matchAll(/data-dp-buy="([^"]+)"/g)].map(m=>m[1]), ['cart','paypal','stripe']);
  assert.match(actions, /class="button cart-action" data-dp-buy="cart"><svg[^>]*aria-hidden="true"[\s\S]*?<\/svg>In den Warenkorb/);
  assert.ok(page.indexOf('id="dp-seo-purchase"') < page.indexOf('class="shipping-info compact-shipping"'));
  assert.match(actions, /data-dp-buy="paypal" hidden>Mit PayPal kaufen/);
  assert.match(actions, /data-dp-buy="stripe">Direkt zur Kasse/);
  assert.match(page, /data-dp-favourite="produkt-layout-test"/);
});

test('description, care and shipping information are retained in closed expandable sections', () => {
  const page = renderProduct(item);
  assert.match(page, /<details class="info-section"><summary>Über dieses Unikat<\/summary>/);
  assert.match(page, /Eine ausführliche Geschichte über das Unikat\./);
  assert.match(page, /<details class="info-section"><summary>Material &amp; Pflege<\/summary>/);
  assert.match(page, /<dd>Handwäsche\.<\/dd>/);
  assert.match(page, /<details class="info-section"><summary>Versand &amp; Widerruf<\/summary>/);
  assert.match(page, /Widerrufsrecht ansehen/);
  assert.doesNotMatch(page, /<details[^>]*\bopen\b/);
  assert.ok(page.indexOf('id="dp-seo-purchase"') < page.indexOf('<summary>Über dieses Unikat'));
});

test('facts reflect actual item data with safe escaping, including leather and missing measurements', () => {
  const leather = renderProduct({...item,product_id:'leder-test',category:'Leder',name:'Lederarmband',measure:'21cm lang & 3cm breit'});
  assert.match(leather, /<p class="quick-facts">Leder · 21 cm lang &amp; 3 cm breit · Handgefertigt<\/p>/);
  assert.doesNotMatch(leather, /Abholung kostenlos · Versandfertig/);
  assert.match(renderProduct({...item,measure:''}), /<p class="quick-facts">Steinzeug · Handgefertigt<\/p>/);
  assert.match(renderProduct({...item,measure:'<script>test</script>'}), /<p class="quick-facts">Steinzeug · &lt;script&gt;test&lt;\/script&gt; · Handgefertigt<\/p>/);
});

test('reserved and sold products retain disabled purchase state and full gallery', () => {
  for (const product of [{...item,reserved:true},{...item,status:'sold'}]) {
    const page=renderProduct(product);
    assert.match(page, /id="dp-seo-purchase" class="purchase-actions" data-product="produkt-layout-test" hidden/);
    assert.match(page, /id="dp-seo-shop-link"/);
    assert.ok(page.includes('Foto 1 von 3'));
  }
});

test('white product background and emphasized accessible cart controls', () => {
  const page = renderProduct(item);
  assert.match(page, /body\{margin:0;background:#fff;/);
  assert.match(page, /\.purchase-panel\{background:#fff;/);
  assert.match(page, /header \.header-cart-link\{[^}]*min-height:54px/);
  assert.match(page, /\.purchase-panel \.cart-action\{[^}]*min-height:60px[^}]*font:700 1\.17rem/);
  assert.match(page, /\.purchase-panel \.paypal-action\{min-height:50px/);
  assert.match(page, /<a class="header-cart-link" href="\/\?cart=open" aria-label="Warenkorb öffnen \(0 Artikel\)">[\s\S]*?<span class="cart-label">Warenkorb<\/span><\/a>/);
  assert.match(page, /data-dp-buy="paypal" hidden>Mit PayPal kaufen/);
});
