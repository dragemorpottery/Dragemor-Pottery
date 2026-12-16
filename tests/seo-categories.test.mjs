import test from 'node:test';
import assert from 'node:assert/strict';
import { productCategorySlug, seoCategorySlugs, renderProductOverview } from '../lib/seo.js';
const p = (id,name,description='',category='') => ({product_id:id,name,description,category,price:1800,image_count:1});
test('category classification uses product type, not poetic collection name',()=>{
  assert.equal(productCategorySlug(p('a','Sleepy DragonMoon – Tasse')), 'handgemachte-keramiktassen');
  assert.equal(productCategorySlug(p('b','WaterDragon','Handgefertigter WaterDragon-Becher')), 'keramikbecher');
  assert.equal(productCategorySlug(p('c','WaterDragon','Handgefertigte WaterDragon-Vase')), 'keramikvasen');
  assert.equal(productCategorySlug(p('d','Geschenkset – Tasse & Stövchen')), 'keramik-geschenksets');
  assert.equal(productCategorySlug(p('e','Adventskranz Winterruhe','Vier Kerzenhalter auf einem Teller')), 'kerzenhalter');
  assert.equal(productCategorySlug(p('f','Seifenschale')), null);
  assert.equal(productCategorySlug(p('g','SecretSeal','Warme braune Glasur')), null);
  assert.equal(productCategorySlug(p('leder-1','Mandala','Rinds Leder-Armband','Leder')), 'lederarmbaender');
});
test('category pages have unique canonical URLs, crawlable links and filtered catalog',()=>{
  const products=[p('a','Moon – Tasse'),p('b','Vase')];
  const html=renderProductOverview(products,'handgemachte-keramiktassen');
  assert.match(html,/rel="canonical" href="https:\/\/www.dragemor-pottery.de\/handgemachte-keramiktassen"/);
  assert.match(html,/href="\/produkt\/a"/);
  assert.doesNotMatch(html,/href="\/produkt\/b"/);
  for(const slug of seoCategorySlugs) assert.ok(html.includes('href="/'+slug+'"'));
  const empty=renderProductOverview([], 'keramikbecher');
  assert.match(empty,/Handgemachte Keramikbecher/);
  assert.match(empty,/Zurzeit sind keine Stücke verfügbar/);
  assert.match(empty,/index,follow/);
});
