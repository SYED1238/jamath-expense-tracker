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
test('direct purchases preserve journey day and expose createdAt for calendar sorting',()=>{
 const item=purchase();
 assert.equal(item.day,7);
 const [trip]=directKhidmatTripExpenses([item]);
 assert.equal(trip.day,7);
 assert.ok(typeof trip.createdAt==='string'&&trip.createdAt.length>0);
 const [ledger]=directKhidmatLedgerEntries([item]);
 assert.equal(ledger.day,7);
 assert.ok(typeof ledger.createdAt==='string'&&ledger.createdAt.length>0);
});
test('direct purchases reject out-of-range journey days',()=>{
 assert.throws(()=>createDirectKhidmatEntry({amount:50,description:'Water',paidFrom:'fund',day:0,occurredAt:'2026-12-30T05:00'}));
 assert.throws(()=>createDirectKhidmatEntry({amount:50,description:'Water',paidFrom:'fund',day:41,occurredAt:'2026-12-30T05:00'}));
});
test('direct reimbursement rounds amount and preserves day and timezone',()=>{
 const item=createDirectKhidmatEntry({amount:10.1,description:'Tea',paidFrom:'personal',day:12,occurredAt:'2026-12-30T05:00',timezone:'Asia/Kolkata'});
 const next=recordDirectKhidmatReimbursement([item],{amount:10.099,day:13,timezone:'UTC'});
 const reimb=next[1];
 assert.equal(reimb.amount,10.1);
 assert.equal(reimb.day,13);
 assert.equal(reimb.timezone,'UTC');
 assert.equal(directKhidmatDue(next),0);
 const ledgerReimb=directKhidmatLedgerEntries(next).find(x=>x.type==='Khidmat reimbursement');
 assert.equal(ledgerReimb.day,13);
 assert.ok(typeof ledgerReimb.createdAt==='string'&&ledgerReimb.createdAt.length>0);
});
