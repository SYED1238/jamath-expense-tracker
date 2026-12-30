import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createKhidmatDuty,
  getKhidmatBalance,
  recordKhidmatTransaction,
  markKhidmatCompleted,
  submitKhidmatHisab,
  settleKhidmatDuty,
  khidmatLedgerEntries,
  khidmatTripExpenses,
  khidmatStatus,
  dutyDateTimeDefault,
} from '../src/lib/khidmat.js';

const duty = () => createKhidmatDuty({
  dayNumber: 5,
  dutyDate: '2026-12-30',
  sathiOne: 'Fahad',
  sathiTwo: 'Khalid',
  id: 'duty-5',
  createdAt: '2026-12-30T04:00:00.000Z',
  timezone: 'Asia/Kolkata',
});
const add = (value, type, amount, extra = {}) => recordKhidmatTransaction(value, {
  id: `${type}-${value.transactions.length + 1}`,
  type,
  amount,
  occurredAt: '2026-12-30T05:00:00.000Z',
  timezone: 'Asia/Kolkata',
  ...extra,
});

test('requires exactly two distinct named Sathis and a valid day', () => {
  assert.throws(() => createKhidmatDuty({ dayNumber: 0, dutyDate: '2026-12-30', sathiOne: 'A', sathiTwo: 'B' }));
  assert.throws(() => createKhidmatDuty({ dayNumber: 1, dutyDate: '2026-12-30', sathiOne: 'A', sathiTwo: 'A' }));
  assert.equal(duty().sathis.length, 2);
});

test('calculates shared advances, shared expenses and cash returned', () => {
  let value = duty();
  value = add(value, 'advance', 2000);
  value = add(value, 'advance', 500);
  value = add(value, 'expense', 1250, { description: 'Groceries', expenseSource: 'advance' });
  value = add(value, 'return', 1000);
  assert.deepEqual(getKhidmatBalance(value), {
    given: 2500, used: 1250, usedFromAdvance: 1250, usedPersonally: 0,
    returned: 1000, reimbursed: 0, cashWithSathis: 250, reimbursementDue: 0,
  });
});

test('prevents a shared-cash expense greater than current cash held', () => {
  let value = add(duty(), 'advance', 100);
  assert.throws(() => add(value, 'expense', 101, { description: 'Food', expenseSource: 'advance' }));
});

test('prevents returning more cash than the Sathis hold', () => {
  let value = add(duty(), 'advance', 100);
  assert.throws(() => add(value, 'return', 101));
});

test('tracks personal purchases separately and creates reimbursement due', () => {
  let value = add(duty(), 'advance', 100);
  value = add(value, 'expense', 150, { description: 'Extra groceries', expenseSource: 'personal' });
  assert.equal(getKhidmatBalance(value).cashWithSathis, 100);
  assert.equal(getKhidmatBalance(value).reimbursementDue, 150);
  value = add(value, 'return', 100);
  value = add(value, 'reimbursement', 150);
  assert.equal(getKhidmatBalance(value).reimbursementDue, 0);
  assert.equal(getKhidmatBalance(value).cashWithSathis, 0);
});

test('does not allow an over-reimbursement', () => {
  let value = add(duty(), 'advance', 100);
  value = add(value, 'expense', 50, { description: 'Tea', expenseSource: 'personal' });
  assert.throws(() => add(value, 'reimbursement', 51));
});

test('requires description for expense and positive finite amounts', () => {
  assert.throws(() => add(duty(), 'advance', 0));
  assert.throws(() => add(duty(), 'expense', 10, { expenseSource: 'advance' }));
});

test('keeps event time and phone recorded time distinct', () => {
  const value = add(duty(), 'advance', 200);
  const tx = value.transactions[0];
  assert.equal(tx.occurredAt, '2026-12-30T05:00:00.000Z');
  assert.ok(tx.recordedAt);
  assert.equal(tx.timezone, 'Asia/Kolkata');
  assert.equal(tx.serverReceivedAt, null);
});

test('requires duty completion and submission before settlement', () => {
  let value = add(duty(), 'advance', 200);
  value = add(value, 'return', 200);
  assert.throws(() => settleKhidmatDuty(value));
  value = markKhidmatCompleted(value, '2026-12-30T12:00:00.000Z');
  value = submitKhidmatHisab(value, '2026-12-31T02:30:00.000Z');
  value = settleKhidmatDuty(value, { verifiedAt: '2026-12-31T03:00:00.000Z' });
  assert.equal(value.status, 'settled');
  assert.equal(khidmatStatus(value), 'Settled');
  assert.throws(() => add(value, 'advance', 10));
});

test('cannot settle while shared cash or reimbursement is outstanding', () => {
  let value = add(duty(), 'advance', 200);
  value = markKhidmatCompleted(value);
  value = submitKhidmatHisab(value);
  assert.throws(() => settleKhidmatDuty(value));
});

test('Khidmat expenses enter the journey ledger once; advances and returns do not', () => {
  let value = add(duty(), 'advance', 500);
  value = add(value, 'expense', 150, { description: 'Milk', expenseSource: 'advance' });
  value = add(value, 'return', 350);
  assert.equal(khidmatTripExpenses([value]).length, 1);
  assert.equal(khidmatLedgerEntries([value]).length, 1);
  assert.equal(khidmatLedgerEntries([value])[0].paidFrom, 'fund');
});

test('personal Khidmat expense is a trip cost but not fund outflow until reimbursed', () => {
  let value = add(duty(), 'expense', 100, { description: 'Fruit', expenseSource: 'personal' });
  assert.equal(khidmatTripExpenses([value]).length, 1);
  assert.equal(khidmatLedgerEntries([value])[0].paidFrom, 'personal');
  value = add(value, 'reimbursement', 100);
  const ledger = khidmatLedgerEntries([value]);
  assert.equal(ledger.filter((item) => item.paidFrom === 'fund').reduce((s, item) => s + item.amount, 0), 100);
  assert.equal(khidmatTripExpenses([value]).length, 1);
});

test('void transactions are excluded from Khidmat cash reconciliation', () => {
  let value = add(duty(), 'advance', 400);
  value = { ...value, transactions: [...value.transactions, { id: 'void-expense', type: 'expense', amount: 100, expenseSource: 'advance', status: 'void' }] };
  assert.equal(getKhidmatBalance(value).cashWithSathis, 400);
  assert.equal(khidmatTripExpenses([value]).length, 0);
});

test('dutyDateTimeDefault uses the selected YYYY-MM-DD date with current clock time', () => {
  const now = new Date(2026, 11, 30, 14, 25);
  assert.equal(dutyDateTimeDefault('2027-01-05', now), '2027-01-05T14:25');
  assert.equal(dutyDateTimeDefault('', now), '2026-12-30T14:25');
  assert.equal(dutyDateTimeDefault('2026-02-30', now), '2026-12-30T14:25');
});

test('Khidmat trip expenses and reimbursements include createdAt for sorting', () => {
  let value = add(duty(), 'expense', 100, { description: 'Water', expenseSource: 'personal' });
  value = add(value, 'reimbursement', 100);
  const [trip] = khidmatTripExpenses([value]);
  assert.ok(typeof trip.createdAt === 'string' && trip.createdAt.length > 0);
  const ledger = khidmatLedgerEntries([value]);
  assert.ok(ledger.every((entry) => typeof entry.createdAt === 'string' && entry.createdAt.length > 0));
});
