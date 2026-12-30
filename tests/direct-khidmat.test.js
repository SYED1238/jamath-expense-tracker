import test from 'node:test';
import assert from 'node:assert/strict';
import {createDirectKhidmatEntry,recordDirectKhidmatReimbursement,directKhidmatDue,directKhidmatTripExpenses,directKhidmatLedgerEntries} from '../src/lib/directKhidmat.js';
const purchase=(paidFrom='fund')=>createDirectKhidmatEntry({amount:120,description:'Groceries',paidFrom,day:7,occurredAt:'2026-12-30T05:00',timezone:'Asia/Kolkata'});
test('Ameer can record direct fund-paid Khidmat without a Sathi duty',()=>{
 const item=purchase();assert.equal(item.workflow,'ameer_direct');assert.equal(item.paidFrom,'fund');
 assert.equal(directKhidmatTripExpenses([item])[0].expenseGroup,'khidmat');
 assert.equal(directKhidmatLedgerEntries([item]).length,1);
});
test('Ameer personal direct purchase creates reimbursement due, not fund outflow',()=>{
 const item=purchase('personal');assert.equal(directKhidmatDue([item]),120);
 assert.equal(directKhidmatLedgerEntries([item])[0].paidFrom,'personal');
 const next=recordDirectKhidmatReimbursement([item],{amount:120});
 assert.equal(directKhidmatDue(next),0);
 assert.equal(directKhidmatTripExpenses(next).length,1);
 assert.equal(directKhidmatLedgerEntries(next).filter(x=>x.paidFrom==='fund').length,1);
});
test('direct reimbursement cannot exceed outstanding personal purchases',()=>{
 const item=purchase('personal');
 assert.throws(()=>recordDirectKhidmatReimbursement([item],{amount:121}));
});
test('direct purchases require a description and positive amount',()=>{
 assert.throws(()=>createDirectKhidmatEntry({amount:0,description:'Milk',paidFrom:'fund',occurredAt:'2026-12-30T05:00'}));
 assert.throws(()=>createDirectKhidmatEntry({amount:10,description:'',paidFrom:'fund',occurredAt:'2026-12-30T05:00'}));
});
