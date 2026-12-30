import test from 'node:test';
import assert from 'node:assert/strict';
import {position,perPerson,days40,parsePositiveAmount,localDateString,sum} from '../src/lib/accounting.js';

test('unequal contributions pool into the common fund',()=>{
 assert.deepEqual(position([{amount:5000},{amount:1000}],[{amount:2000,paidFrom:'fund'}]),{collected:6000,spent:2000,balance:4000});
});
test('personal payments count as trip spending but do not reduce fund balance',()=>{
 const expenses=[{amount:300,paidFrom:'personal'},{amount:700,paidFrom:'fund'}];
 assert.deepEqual(position([{amount:2000}],expenses),{collected:2000,spent:700,balance:1300});
 assert.equal(perPerson(expenses,2),500);
});
test('void expenses are excluded from fund balance and per-person cost',()=>{
 const expenses=[{amount:500,paidFrom:'fund',status:'recorded'},{amount:900,paidFrom:'fund',status:'void'}];
 assert.deepEqual(position([{amount:1000}],expenses),{collected:1000,spent:500,balance:500});
 assert.equal(perPerson(expenses,2),250);
});
test('zero or invalid attendance is handled safely',()=>{
 assert.equal(perPerson([{amount:500}],0),0);
 assert.equal(perPerson([{amount:500}],'not-a-number'),0);
});
test('invalid amounts are rejected rather than becoming NaN records',()=>{
 for(const value of ['',null,undefined,'abc','Infinity',0,-10])assert.equal(parsePositiveAmount(value),null);
 assert.equal(parsePositiveAmount('125.50'),125.5);
});
test('sum ignores malformed non-numeric values',()=>{
 assert.equal(sum([{amount:100},{amount:'bad'},{amount:25}]),125);
});
test('calendar contains 40 consecutive local dates',()=>{
 const dates=days40('2026-12-30');
 assert.equal(dates.length,40);
 assert.equal(dates[0].date,'2026-12-30');
 assert.equal(dates[39].date,'2027-02-07');
});
test('empty or malformed start dates produce blank date labels',()=>{
 assert.equal(days40('')[0].date,'');
 assert.equal(days40('2026-02-30')[0].date,'');
});
test('local date formatter uses local calendar fields',()=>{
 assert.equal(localDateString(new Date(2026,11,30,0,15)),'2026-12-30');
});
