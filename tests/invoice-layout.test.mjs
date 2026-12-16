import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { createInvoicePdf } from '../lib/order-fulfillment.js';
test('invoice PDF supports long lists, unicode and wrapped descriptions',async()=>{
  const items=Array.from({length:45},(_,i)=>({description:'Handgeformte Keramik – '+i+' '+ 'Langer Produktname '.repeat(8)+' 🌿',quantity:1,amount_subtotal:1000}));
  const buf=await createInvoicePdf({payment_status:'paid',payment_method:'paypal',invoice_date:'2026-12-16T12:00:00Z',amount_subtotal:45000,amount_total:45699,total_details:{amount_shipping:699},customer_details:{name:'Test Käufer',address:{line1:'Teststraße 1',postal_code:'12345',city:'Berlin',country:'DE'}}},items,'DP-TEST');
  const doc=await PDFDocument.load(buf);
  assert.ok(doc.getPageCount()>1);
});
