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
test('product structured data contains gallery photo URLs without loading extra images', () => {
  const html = renderProduct(product);
  const match = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(match);
  const json = JSON.parse(match[1]);
  assert.deepEqual(json.image, productPhotoUrls(base, product.product_id, 3));
  assert.equal((html.match(/<img class="product-photo"/g)||[]).length,1);
  assert.ok(html.includes('id="dp-full-photo"'));
});
