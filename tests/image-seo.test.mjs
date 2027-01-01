import test from 'node:test';
import assert from 'node:assert/strict';
import { productPhotoUrls, photoIndexFromQuery } from '../lib/product-images.js';
import { renderProduct, renderProductSitemap } from '../lib/seo.js';

const base = 'https://www.dragemor-pottery.de';
const product = {product_id:'produkt-test', name:'Erdtanz – Keramikbecher', description:'Handgeformter Becher.', category:'Keramik', measure:'200 ml', price:2300, status:'available', image_count:3};
test('stable public photo URLs and bounds', () => {
  const first = base + '/api/products?image=1&id=produkt-test';
  assert.deepEqual(productPhotoUrls(base, product.product_id, 3), [first, first+'&photo=2', first+'&photo=3']);
  assert.deepEqual(productPhotoUrls(base, 'keramik-4', 0, 'bilder/Keramik04.jpg'), [base+'/bilder/Keramik04.jpg']);
  assert.deepEqual(productPhotoUrls(base, 'empty', 0), []);
  assert.equal(photoIndexFromQuery(undefined), 0);
  assert.equal(photoIndexFromQuery('2'), 1);
  assert.equal(photoIndexFromQuery('1000'), 999);
  for (const bad of ['', '0', '-1', '1.2', '1001', '01', ['2'], '1 OR 1=1']) assert.equal(photoIndexFromQuery(bad), null);
});
test('sitemap contains all photo URLs and escapes query delimiters', () => {
  const xml = renderProductSitemap([product]);
  assert.match(xml, /xmlns:image="http:\/\/www.google.com\/schemas\/sitemap-image\/1.1"/);
  assert.equal(xml.split('<image:image>').length-1, 3);
  assert.ok(xml.includes('image=1&amp;id=produkt-test&amp;photo=3'));
  assert.ok(!xml.includes('image=1&id='));
});
test('product structured data and directly visible lazy gallery use the stable photo URLs', () => {
  const html = renderProduct(product);
  const match = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(match);
  const json = JSON.parse(match[1]);
  assert.deepEqual(json.image, productPhotoUrls(base, product.product_id, 3));
  assert.equal((html.match(/<img class="product-photo"/g)||[]).length,1);
  assert.ok(html.includes('id="dp-full-photo"'));
});

test('multiple photos render accessible controls, lazy thumbnails and a photo counter', () => {
  const html = renderProduct(product);
  assert.match(html, /id="dp-photo-prev"[^>]+hidden/);
  assert.match(html, /id="dp-photo-next"[^>]+hidden/);
  assert.match(html, /id="dp-photo-count" aria-live="polite">Foto 1 von 3/);
  assert.equal((html.match(/data-dp-photo-thumb/g)||[]).length, 3);
  assert.equal((html.match(/ aria-current="true"/g)||[]).length, 1);
  for (const url of productPhotoUrls(base, product.product_id, 3)) {
    const relative = url.slice(base.length).replaceAll('&', '&amp;');
    assert.ok(html.includes('href="' + relative + '"'));
    assert.ok(html.includes('src="' + relative + '" alt="" width="64" height="64" loading="lazy"'));
  }
});
test('single photo, legacy photo and missing photo do not show unnecessary gallery controls', () => {
  for (const item of [{...product,image_count:1},{...product,product_id:'keramik-4',image_count:0},{...product,image_count:0}]) {
    const html = renderProduct(item);
    assert.doesNotMatch(html, /id="dp-photo-prev"|id="dp-photo-next"|data-dp-photo-thumb/);
    if (item.image_count===0 && item.product_id!=='keramik-4') assert.ok(!html.includes('id="dp-full-photo-link"'));
    else assert.ok(html.includes('id="dp-full-photo-link"'));
  }
});
