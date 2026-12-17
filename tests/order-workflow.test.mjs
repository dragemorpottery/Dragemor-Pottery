import test from 'node:test';
import assert from 'node:assert/strict';
import { invoiceDelivery, normalizeNotice,nextOrderState,orderMail } from '../lib/order-workflow.js';
import { adminScope,adminToken,isAdmin,validAdminOrigin } from '../lib/admin-session.js';
test('pickup and free shipping are distinct, unknown historical delivery remains unknown',()=>{
 assert.equal(invoiceDelivery({metadata:{dragemor_delivery:'pickup'},total_details:{amount_shipping:0}}),'pickup');
 assert.equal(invoiceDelivery({metadata:{dragemor_delivery:'shipping'},total_details:{amount_shipping:0}}),'shipping');
 assert.equal(invoiceDelivery({total_details:{amount_shipping:699}}),'shipping');
 assert.equal(invoiceDelivery({total_details:{amount_shipping:0}}),'unknown');
});
test('workflow states require explicit activation, and no repeated notifications',()=>{
 assert.equal(nextOrderState('review','notify','shipping'),null);
 assert.equal(nextOrderState('review','activate','unknown'),null);
 assert.equal(nextOrderState('review','activate','pickup'),'paid');
 assert.equal(nextOrderState('review','complete','unknown'),'completed');
 assert.equal(nextOrderState('paid','prepare','shipping'),'preparing');
 assert.equal(nextOrderState('preparing','notify','shipping'),'shipped');
 assert.equal(nextOrderState('paid','notify','pickup'),'pickup_ready');
 assert.equal(nextOrderState('pickup_ready','notify','pickup'),null);
 assert.equal(nextOrderState('pickup_ready','complete','pickup'),'completed');
});
test('shipping number and optional pickup time are validated, mails match delivery',()=>{
 assert.throws(()=>normalizeNotice('shipping','https://bad.example'));
 assert.equal(normalizeNotice('shipping',' 1234567890 '),'1234567890');
 assert.equal(normalizeNotice('pickup',''),'');
 assert.throws(()=>normalizeNotice('pickup','day\nnext'));
 assert.match(orderMail('shipping','1234567890','DP-2026-0012','Franca Bennin').text,/dhl\.de.*1234567890/);
 assert.match(orderMail('pickup','','DP-2026-0013','Franca Bennin').text,/Terminabsprache/);
 assert.doesNotMatch(orderMail('pickup','Mittwoch 14 Uhr','DP-2026-0013','Franca Bennin').text,/DHL/);
});
test('test credentials cannot grant production admin access, preview requires isolated database',()=>{
 const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'feat/review-email-invitations',DATABASE_URL:'sandbox',PAYPAL_TEST_DATABASE_URL:'sandbox',REVIEW_PREVIEW_PASSWORD:'secret',VERCEL_URL:'test.example'};
 const live={VERCEL_ENV:'production',ADMIN_PASSWORD:'secret'};
 assert.equal(adminScope(env),'preview');
 assert.equal(adminScope({...env,DATABASE_URL:'live'}),null);
 assert.equal(adminScope({...env,VERCEL_GIT_COMMIT_REF:'other'}),null);
 const req={headers:{cookie:'dragemor_admin='+adminToken(env),origin:'https://test.example'}};
 assert.equal(isAdmin(req,env),true);
 assert.equal(isAdmin(req,live),false);
 assert.equal(validAdminOrigin(req,env),true);
 assert.equal(validAdminOrigin(req,live),false);
});