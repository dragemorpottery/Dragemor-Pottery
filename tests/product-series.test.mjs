import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { loadSeriesProducts, renderProduct } from '../lib/seo.js';

test('series only includes other published available exact-name items', async () => {
  const db=new PGlite();
  try {
    await db.exec(`CREATE TABLE products (product_id text,name text,category text,price integer,status text,measure text,images jsonb,updated_at timestamptz DEFAULT now());
    CREATE TABLE deleted_products(product_id text);
    CREATE TABLE stripe_stock_claims(product_ids text[],status text);
    INSERT INTO products(product_id,name,price,status,images) VALUES
    ('produkt-first','Serie A',1000,'available','["a"]'),
    ('produkt-other','Serie A',1200,'available','["b"]'),
    ('produkt-sold','Serie A',1000,'sold','["c"]'),
    ('produkt-deleted','Serie A',1000,'available','["d"]'),
    ('produkt-held','Serie A',1000,'available','["e"]'),
    ('market-only','Serie A',1000,'available','["f"]'),
    ('produkt-different','Serie B',1000,'available','["g"]');
    INSERT INTO deleted_products VALUES ('produkt-deleted');
    INSERT INTO stripe_stock_claims VALUES (ARRAY['produkt-held'],'active');`);
    const sql={query:async(q,p)=>(await db.query(q,p)).rows};
    const product={product_id:'produkt-first',name:'Serie A',price:1000,status:'available',image_count:1};
    const series=await loadSeriesProducts(sql,product,true);
    assert.deepEqual(series.map(x=>x.product_id),['produkt-other']);
    const page=renderProduct(product,series);
    assert.match(page,/Weitere Stücke dieser Serie \(1\)/);
    assert.match(page,/href="\/produkt\/produkt-other"/);
    assert.doesNotMatch(renderProduct(product,[]),/Weitere Stücke dieser Serie/);
  } finally {await db.close();}
});
