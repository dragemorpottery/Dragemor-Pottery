import test from 'node:test';
import assert from 'node:assert/strict';
import { merchantProductTitle, renderProduct } from '../lib/seo.js';
test('Shopping titles retain name, infer known type, and include existing measure', () => {
  const p = {product_id:'keramik-33',name:'DragonGold',description:'Goldener Henkel',measure:'ca. 200 ml',category:'Momente des Innehaltens',price:1500,status:'available',image_count:1};
  assert.equal(merchantProductTitle(p),'Handgemachte Keramiktasse – DragonGold · ca. 200 ml');
  const html = renderProduct(p);
  assert.match(html, /<title>Handgemachte Keramiktasse – DragonGold · ca. 200 ml \| Dragemor Pottery<\/title>/);
  assert.match(html, /<h1>DragonGold<\/h1>/);
  assert.equal(merchantProductTitle({name:'Whispering Stars – Tasse',measure:'350 ml'}),'Handgemachte Keramiktasse – Whispering Stars · 350 ml');
  assert.equal(merchantProductTitle({name:'WaterDragon',description:'Handgefertigter Keramikbecher',measure:'300 ml'}),'Handgemachter Keramikbecher – WaterDragon · 300 ml');
});
test('Sets and accessories are not mislabeled as single cups; vague names stay generic', () => {
  assert.equal(merchantProductTitle({name:'Geschenkset – Tasse & Stövchen',description:'Tasse mit Stövchen'}),'Geschenkset – Tasse & Stövchen – handgemachte Keramik');
  assert.match(merchantProductTitle({name:'Tassenstövchen',description:'Für jede Tasse'}),/^Tassenstövchen – handgemachte Keramik$/);
  assert.equal(merchantProductTitle({name:'SecretSeal',description:'Warme braune Glasur',measure:'Ø 19 cm'}),'SecretSeal – handgemachte Keramik · Ø 19 cm');
  assert.equal(merchantProductTitle({name:'Ornament-Teelöffel – Handgefertigtes Steinzeug'}),'Ornament-Teelöffel – Handgefertigtes Steinzeug');
});
test('Title length is limited and measurements are not repeated', () => {
  assert.ok(merchantProductTitle({name:'A'.repeat(200)}).length <= 150);
  assert.equal(merchantProductTitle({name:'Tasse 200 ml',measure:'200 ml'}),'Tasse 200 ml – handgemachte Keramik');
});