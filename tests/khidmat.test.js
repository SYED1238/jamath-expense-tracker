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
  khidmatActivityEntries,
  khidmatStatus,
  dutyDateTimeDefault,
  formatDisplayDate,
  formatDisplayDateTime,
  getJourneyDayForDate,
  reopenKhidmatDuty,
  canDeleteKhidmatDuty,
  voidKhidmatTransaction,
  splitKhidmatDutiesForDay,
  getKhidmatSathiBreakdown,
  getKhidmatSummary,
  formatKhidmatSummaryText,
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

test('formatDisplayDate and formatDisplayDateTime format dates consistently', () => {
  assert.match(formatDisplayDate('2026-12-30'), /30\s+Dec\s+2026/);
  assert.equal(formatDisplayDate(''), '');
  assert.equal(formatDisplayDate('2026-02-30'), '');
  assert.match(formatDisplayDateTime('2026-12-30T08:46:00.000Z', 'Asia/Kolkata'), /30\s+Dec\s+2026.*2:16\s+pm/i);
  assert.equal(formatDisplayDateTime('not-a-date'), '');
});

test('getJourneyDayForDate maps dates within 1..40 and falls back to 1', () => {
  assert.equal(getJourneyDayForDate('2026-12-01', '2026-12-01'), 1);
  assert.equal(getJourneyDayForDate('2026-12-01', '2026-12-10'), 10);
  assert.equal(getJourneyDayForDate('2026-12-01', '2027-01-09'), 40);
  assert.equal(getJourneyDayForDate('2026-12-01', '2027-01-10'), 1);
  assert.equal(getJourneyDayForDate('2026-12-01', '2026-11-30'), 1);
  assert.equal(getJourneyDayForDate('', '2026-12-10'), 1);
});

test('reopenKhidmatDuty unlocks settled or completed duties and records audit history', () => {
  let empty = duty();
  assert.throws(() => reopenKhidmatDuty(empty));
  empty = markKhidmatCompleted(empty, '2026-12-30T10:00:00.000Z');
  empty = submitKhidmatHisab(empty, '2026-12-30T11:00:00.000Z');
  empty = settleKhidmatDuty(empty, { verifiedAt: '2026-12-30T12:00:00.000Z', timezone: 'Asia/Kolkata' });
  const reopened = reopenKhidmatDuty(empty, { at: '2026-12-30T13:00:00.000Z', timezone: 'Asia/Kolkata', reason: 'Test entry' });
  assert.equal(reopened.status, 'assigned');
  assert.equal(reopened.completedAt, null);
  assert.equal(reopened.submittedAt, null);
  assert.equal(reopened.settlement, null);
  assert.equal(reopened.reopenHistory.length, 1);
  assert.equal(reopened.reopenHistory[0].previousStatus, 'settled');
  assert.equal(reopened.reopenHistory[0].reason, 'Test entry');
  assert.equal(canDeleteKhidmatDuty(reopened), true);

  let funded = add(duty(), 'advance', 100);
  funded = markKhidmatCompleted(funded);
  const reopenedFunded = reopenKhidmatDuty(funded);
  assert.equal(reopenedFunded.status, 'in_progress');
  assert.equal(canDeleteKhidmatDuty(reopenedFunded), false);
});

test('canDeleteKhidmatDuty only allows open duties with zero transactions', () => {
  const empty = duty();
  assert.equal(canDeleteKhidmatDuty(empty), true);
  assert.equal(canDeleteKhidmatDuty(add(empty, 'advance', 50)), false);
  const settled = settleKhidmatDuty(submitKhidmatHisab(markKhidmatCompleted(empty)));
  assert.equal(canDeleteKhidmatDuty(settled), false);
  assert.equal(canDeleteKhidmatDuty(null), false);
});

test('voidKhidmatTransaction enforces accounting invariants and keeps audit trail', () => {
  let value = add(duty(), 'advance', 500, { id: 'adv-1', counterparty: 'Fahad' });
  value = add(value, 'expense', 200, { id: 'exp-1', description: 'Milk', expenseSource: 'advance', paidBy: 'Fahad' });
  // Cannot void advance that is already partially spent.
  assert.throws(() => voidKhidmatTransaction(value, 'adv-1', { reason: 'Wrong amount' }));
  // Voiding the expense succeeds and restores balance to 500.
  value = voidKhidmatTransaction(value, 'exp-1', { reason: 'Duplicate entry', at: '2026-12-30T06:00:00.000Z' });
  assert.equal(getKhidmatBalance(value).cashWithSathis, 500);
  assert.equal(value.transactions.find((t) => t.id === 'exp-1').status, 'void');
  assert.equal(value.transactions.find((t) => t.id === 'exp-1').voidReason, 'Duplicate entry');
  assert.equal(khidmatActivityEntries([value]).find((t) => t.id === 'exp-1').sign, '');
  // Now voiding the advance succeeds and resets status to assigned.
  value = voidKhidmatTransaction(value, 'adv-1');
  assert.equal(value.status, 'assigned');
  assert.equal(getKhidmatBalance(value).cashWithSathis, 0);

  // Cannot void reimbursed personal expense before voiding reimbursement.
  let personal = add(duty(), 'expense', 100, { id: 'p-1', description: 'Tea', expenseSource: 'personal', paidBy: 'Khalid' });
  personal = add(personal, 'reimbursement', 100, { id: 'r-1', counterparty: 'Khalid' });
  assert.throws(() => voidKhidmatTransaction(personal, 'p-1'));
  personal = voidKhidmatTransaction(personal, 'r-1');
  personal = voidKhidmatTransaction(personal, 'p-1');
  assert.equal(getKhidmatBalance(personal).reimbursementDue, 0);

  // Cannot void on a settled duty.
  let settledDuty = add(duty(), 'advance', 100, { id: 'a-1' });
  settledDuty = add(settledDuty, 'return', 100, { id: 'ret-1' });
  const settled = settleKhidmatDuty(submitKhidmatHisab(markKhidmatCompleted(settledDuty)));
  assert.throws(() => voidKhidmatTransaction(settled, 'a-1'));
});

test('splitKhidmatDutiesForDay supports multiple duties on the same day', () => {
  let first = createKhidmatDuty({ dayNumber: 1, dutyDate: '2026-12-30', label: 'Morning', sathiOne: 'Fahad', sathiTwo: 'Khalid', id: 'm1', createdAt: '2026-12-30T03:00:00.000Z' });
  assert.equal('label' in first, false);
  first = settleKhidmatDuty(submitKhidmatHisab(markKhidmatCompleted(first)), { verifiedAt: '2026-12-30T06:00:00.000Z', verifiedBy: 'Treasurer', notes: 'All ok' });
  const second = createKhidmatDuty({ dayNumber: 1, dutyDate: '2026-12-30', sathiOne: 'Zaid', sathiTwo: 'Bilal', id: 'e1', createdAt: '2026-12-30T10:00:00.000Z' });
  const otherDay = createKhidmatDuty({ dayNumber: 2, dutyDate: '2026-12-31', sathiOne: 'A', sathiTwo: 'B', id: 'd2' });

  const split = splitKhidmatDutiesForDay([first, second, otherDay], 1);
  assert.deepEqual(split.activeDuties.map((d) => d.id), ['e1']);
  assert.deepEqual(split.settledDuties.map((d) => d.id), ['m1']);
  assert.equal(first.settlement.verifiedBy, 'Treasurer');
  assert.equal(first.settlement.notes, 'All ok');
});

test('getKhidmatSathiBreakdown, getKhidmatSummary, and formatKhidmatSummaryText compute accurately', () => {
  let d1 = createKhidmatDuty({ dayNumber: 3, dutyDate: '2026-12-30', sathiOne: 'Fahad', sathiTwo: 'Khalid', id: 'd3' });
  d1 = add(d1, 'advance', 1000, { counterparty: 'Fahad' });
  d1 = add(d1, 'expense', 600, { description: 'Rice', expenseSource: 'advance', paidBy: 'Fahad' });
  d1 = add(d1, 'expense', 150, { description: 'Spices', expenseSource: 'personal', paidBy: 'Khalid' });
  d1 = add(d1, 'return', 400, { paidBy: 'Fahad' });

  const breakdown = getKhidmatSathiBreakdown(d1);
  assert.deepEqual(breakdown[0], { name: 'Fahad', advanceGiven: 1000, spentFromAdvance: 600, spentPersonally: 0, returned: 400, reimbursed: 0, personalDue: 0 });
  assert.deepEqual(breakdown[1], { name: 'Khalid', advanceGiven: 0, spentFromAdvance: 0, spentPersonally: 150, returned: 0, reimbursed: 0, personalDue: 150 });

  const summary = getKhidmatSummary([d1]);
  assert.deepEqual(summary, {
    totalDuties: 1,
    activeDuties: 1,
    settledDuties: 0,
    totalGiven: 1000,
    totalUsed: 750,
    totalReturned: 400,
    totalCashPending: 0,
    totalReimbursementDue: 150,
  });

  const text = formatKhidmatSummaryText(d1);
  assert.match(text, /Khidmat Hisab — Day 03$/m);
  assert.match(text, /- Rice: ₹600\.00 \(Shared\)/);
  assert.match(text, /- Spices: ₹150\.00 \(Personal\)/);
  assert.match(text, /Reimbursement due/);
});
