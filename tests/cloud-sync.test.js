import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAppStateFromCloud,
  diffKhidmatDuties,
  getUserUniqueId,
  isUuid,
  mapExpenseSourceFromDb,
  mapExpenseSourceToDb,
  normalizeUniqueId,
  pinToAuthPassword,
  sanitizeCsvCell,
  uniqueIdToAuthEmail,
  validatePin,
  validateUniqueId,
} from '../src/lib/cloudSync.js';

test('sanitizeCsvCell neutralizes formula injection and escapes quotes', () => {
  assert.equal(sanitizeCsvCell('=HYPERLINK("http://evil")'), `"'=HYPERLINK(""http://evil"")"`);
  assert.equal(sanitizeCsvCell('+1+1'), `"'${'+1+1'}"`);
  assert.equal(sanitizeCsvCell('-cmd'), `"'-cmd"`);
  assert.equal(sanitizeCsvCell('@SUM(A1)'), `"'@SUM(A1)"`);
  assert.equal(sanitizeCsvCell('\tfoo'), `"'\tfoo"`);
  assert.equal(sanitizeCsvCell('Rice & "Dal"'), '"Rice & ""Dal"""');
  assert.equal(sanitizeCsvCell(500), '"500"');
});

test('maps Khidmat expense sources between JS and Postgres values', () => {
  assert.equal(mapExpenseSourceToDb('advance'), 'shared_advance');
  assert.equal(mapExpenseSourceToDb('shared_advance'), 'shared_advance');
  assert.equal(mapExpenseSourceToDb('personal'), 'personal');
  assert.equal(mapExpenseSourceFromDb('shared_advance'), 'advance');
  assert.equal(mapExpenseSourceFromDb('personal'), 'personal');
  assert.equal(mapExpenseSourceToDb(null), null);
});

test('isUuid validates Postgres UUID strings strictly', () => {
  assert.equal(isUuid('11111111-2222-3333-4444-555555555555'), true);
  assert.equal(isUuid('direct-12345'), false);
  assert.equal(isUuid(''), false);
});

test('buildAppStateFromCloud maps journeys, ledger entries, daily closings, and multi-duty Khidmat', () => {
  const state = buildAppStateFromCloud({
    journey: { id: 'j1', name: 'Ramadan Jamath', start_date: '2026-12-30', duration_days: 120, default_headcount: 20 },
    ledgerEntries: [
      { id: 'c1', entry_kind: 'contribution', contributor_name: 'Bilal', amount: 10000, payment_method: 'UPI', occurred_at: '2026-12-30T05:00:00Z', status: 'recorded', created_at: '2026-12-30T05:00:00Z' },
      { id: 'c-void', entry_kind: 'contribution', contributor_name: 'Void', amount: 500, status: 'void', occurred_at: '2026-12-30T05:00:00Z' },
      { id: 'e1', entry_kind: 'expense', day_number: 2, title: 'Bus tickets', category: 'Bus ticket', expense_group: 'travel', amount: 1200, payment_method: 'Cash', paid_by: 'Common fund', paid_from: 'fund', status: 'recorded', occurred_at: '2026-12-31T06:00:00Z', created_at: '2026-12-31T06:00:00Z' },
    ],
    dailyClosings: [
      { day_number: 2, headcount: 18, closed: true, closed_at: '2026-12-31T18:00:00Z' },
    ],
    duties: [
      { id: 'd1', day_number: 1, duty_date: '2026-12-30', status: 'settled', created_at: '2026-12-30T03:00:00Z', completed_at: '2026-12-30T08:00:00Z', submitted_at: '2026-12-30T09:00:00Z', reopen_history: [] },
      { id: 'd2', day_number: 1, duty_date: '2026-12-30', status: 'in_progress', created_at: '2026-12-30T10:00:00Z', reopen_history: [] },
    ],
    dutySathis: [
      { duty_id: 'd1', sathi_number: 2, display_name: 'Hussein' },
      { duty_id: 'd1', sathi_number: 1, display_name: 'Hamza' },
      { duty_id: 'd2', sathi_number: 1, display_name: 'Zaid' },
      { duty_id: 'd2', sathi_number: 2, display_name: 'Umar' },
      { duty_id: 'd2', sathi_number: 3, display_name: 'Salman' },
    ],
    dutyTransactions: [
      { id: 't1', duty_id: 'd1', transaction_type: 'advance', amount: 500, description: 'Initial shared advance', expense_source: null, payment_method: 'Cash', occurred_at: '2026-12-30T04:00:00Z', event_timezone: 'Asia/Kolkata', device_recorded_at: '2026-12-30T04:01:00Z', device_timezone: 'Asia/Kolkata', server_received_at: '2026-12-30T04:01:05Z', status: 'recorded' },
      { id: 't2', duty_id: 'd1', transaction_type: 'expense', amount: 500, description: 'Groceries', category: 'Food & groceries', expense_source: 'shared_advance', payment_method: 'Cash', occurred_at: '2026-12-30T06:00:00Z', event_timezone: 'Asia/Kolkata', device_recorded_at: '2026-12-30T06:00:00Z', device_timezone: 'Asia/Kolkata', status: 'recorded' },
    ],
    settlements: [
      { duty_id: 'd1', submission_revision: 2, status: 'settled', verified_by_name: 'Ameer Saab', verified_at: '2026-12-30T10:00:00Z', verified_timezone: 'Asia/Kolkata', notes: 'Receipts ok', cash_with_sathis: 0, reimbursement_due: 0 },
    ],
  });

  assert.equal(state.journeyName, 'Ramadan Jamath');
  assert.equal(state.durationDays, 120);
  assert.equal(state.travellers, 20);
  assert.equal(state.contributions.length, 1);
  assert.equal(state.expenses.length, 1);
  assert.equal(state.expenses[0].expenseGroup, 'travel');
  assert.equal(state.days[2].closed, true);
  assert.equal(state.days[2].headcount, 18);
  assert.equal(state.khidmatDuties.length, 2);
  assert.deepEqual(state.khidmatDuties[0].sathis, ['Hamza', 'Hussein']);
  assert.deepEqual(state.khidmatDuties[1].sathis, ['Zaid', 'Umar', 'Salman']);
  assert.equal(state.khidmatDuties[0].transactions[1].expenseSource, 'advance');
  assert.equal(state.khidmatDuties[0].settlement.verifiedBy, 'Ameer Saab');
  assert.equal(state.khidmatDuties[0].settlement.notes, 'Receipts ok');
});

test('diffKhidmatDuties detects create, delete, tx, void, reopen, complete, submit, and settle operations', () => {
  const base = {
    id: 'd1',
    dayNumber: 1,
    dutyDate: '2026-12-30',
    sathis: ['Hamza', 'Hussein'],
    completedAt: null,
    submittedAt: null,
    settlement: null,
    reopenHistory: [],
    transactions: [{ id: 't1', type: 'advance', amount: 500, status: 'recorded' }],
  };

  const addedTx = {
    ...base,
    transactions: [...base.transactions, { id: 't2', type: 'expense', amount: 200, status: 'recorded' }],
  };
  assert.deepEqual(diffKhidmatDuties([base], [addedTx]).map((o) => o.kind), ['record_tx']);

  const voidedTx = {
    ...base,
    transactions: [{ id: 't1', type: 'advance', amount: 500, status: 'void', voidReason: 'Mistake' }],
  };
  assert.deepEqual(diffKhidmatDuties([base], [voidedTx]).map((o) => o.kind), ['void_tx']);

  const lifecycle = {
    ...base,
    completedAt: '2026-12-30T10:00:00Z',
    submittedAt: '2026-12-30T11:00:00Z',
    settlement: { status: 'settled', verifiedBy: 'Ameer', verifiedAt: '2026-12-30T12:00:00Z' },
  };
  assert.deepEqual(
    diffKhidmatDuties([base], [lifecycle]).map((o) => o.kind),
    ['complete_duty', 'submit_hisab', 'settle_duty'],
  );

  const created = diffKhidmatDuties([], [base]);
  assert.equal(created[0].kind, 'create_duty');

  const deleted = diffKhidmatDuties([base], []);
  assert.equal(deleted[0].kind, 'delete_duty');

  const reopened = diffKhidmatDuties([lifecycle], [{ ...base, reopenHistory: [{ at: '2026-12-30T13:00:00Z', reason: 'Fix' }] }]);
  assert.equal(reopened[0].kind, 'reopen_duty');
});

test('Unique ID normalization and validation enforce safe login handles', () => {
  assert.equal(normalizeUniqueId('  Syed_01 '), 'syed_01');
  assert.equal(validateUniqueId('Syed-123'), 'syed-123');
  assert.equal(validateUniqueId('a.b'), 'a.b');
  assert.equal(validateUniqueId('ab1'), 'ab1');
  assert.throws(() => validateUniqueId(''));
  assert.throws(() => validateUniqueId('ab'));
  assert.throws(() => validateUniqueId('a'.repeat(25)));
  assert.throws(() => validateUniqueId('.syed'));
  assert.throws(() => validateUniqueId('syed.'));
  assert.throws(() => validateUniqueId('syed..1'));
  assert.throws(() => validateUniqueId('syed 123'));
  assert.throws(() => validateUniqueId('syed@gmail.com'));
});

test('4-digit PIN validation and Supabase Auth mapping satisfy auth constraints', () => {
  assert.equal(validatePin('0007'), '0007');
  assert.equal(validatePin('9421'), '9421');
  assert.throws(() => validatePin('123'));
  assert.throws(() => validatePin('12345'));
  assert.throws(() => validatePin('12a4'));
  assert.throws(() => validatePin(''));

  assert.equal(uniqueIdToAuthEmail('Syed_01'), 'syed_01@jamathhisab.app');
  const pw1 = pinToAuthPassword('syed_01', '1234');
  const pw2 = pinToAuthPassword('other', '1234');
  assert.ok(pw1.length >= 6);
  assert.notEqual(pw1, pw2);

  assert.equal(getUserUniqueId({ user_metadata: { unique_id: 'Syed_01' }, email: 'syed_01@jamathhisab.app' }), 'syed_01');
  assert.equal(getUserUniqueId({ email: 'ameer.7@jamathhisab.app' }), 'ameer.7');
  assert.equal(getUserUniqueId({ email: 'legacy@example.com' }), 'legacy@example.com');
});

