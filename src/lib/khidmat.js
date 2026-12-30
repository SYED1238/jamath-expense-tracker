const TYPES = new Set(['advance', 'expense', 'return', 'reimbursement']);

function sumAmount(rows) {
  return rows.reduce((total, row) => total + Number(row.amount || 0), 0);
}

function makeId() {
  return globalThis.crypto?.randomUUID?.() ??
    `kh-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function localDateTimeValue(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function dutyDateTimeDefault(dateValue, now = new Date()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateValue || '')) return localDateTimeValue(now);
  const [year, month, day] = dateValue.split('-').map(Number);
  const candidate = new Date(year, month - 1, day, now.getHours(), now.getMinutes());
  if (candidate.getFullYear() !== year || candidate.getMonth() !== month - 1 || candidate.getDate() !== day) {
    return localDateTimeValue(now);
  }
  return localDateTimeValue(candidate);
}

export function getLocalTimezone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata';
}

export function localDateFor(isoString, timezone = 'Asia/Kolkata') {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const part = Object.fromEntries(parts.map((item) => [item.type, item.value]));
  return `${part.year}-${part.month}-${part.day}`;
}

export function formatDisplayDate(dateString) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateString || '')) return '';
  const [year, month, day] = dateString.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    return '';
  }
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

export function formatDisplayDateTime(isoString, timezone = 'Asia/Kolkata') {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: timezone || 'Asia/Kolkata',
  }).format(date);
}

export function getJourneyDayForDate(startDate, targetDate) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate || '') || !/^\d{4}-\d{2}-\d{2}$/.test(targetDate || '')) {
    return 1;
  }
  const [sy, sm, sd] = startDate.split('-').map(Number);
  const [ty, tm, td] = targetDate.split('-').map(Number);
  const start = new Date(sy, sm - 1, sd);
  const target = new Date(ty, tm - 1, td);
  if (
    start.getFullYear() !== sy || start.getMonth() !== sm - 1 || start.getDate() !== sd ||
    target.getFullYear() !== ty || target.getMonth() !== tm - 1 || target.getDate() !== td
  ) {
    return 1;
  }
  const diffDays = Math.round((target.getTime() - start.getTime()) / 86400000) + 1;
  if (diffDays < 1 || diffDays > 40) return 1;
  return diffDays;
}

export function formatKhidmatDateTime(transaction) {
  return formatDisplayDateTime(transaction.occurredAt, transaction.timezone || 'Asia/Kolkata') || 'Invalid transaction time';
}

export function createKhidmatDuty({
  dayNumber,
  dutyDate,
  sathiOne,
  sathiTwo,
  sathis: assignedSathis,
  id = makeId(),
  createdAt = new Date().toISOString(),
  timezone = getLocalTimezone(),
}) {
  const day = Number(dayNumber);
  const sathis = Array.isArray(assignedSathis)
    ? assignedSathis.map((name) => String(name || '').trim())
    : [String(sathiOne || '').trim(), String(sathiTwo || '').trim()];
  if (!Number.isInteger(day) || day < 1 || day > 40) throw new Error('Choose a valid journey day.');
  if (sathis.length < 2 || sathis.some((name) => !name)) throw new Error('Enter at least two Khidmat Sathi names.');
  if (new Set(sathis.map((name) => name.toLocaleLowerCase())).size !== sathis.length) {
    throw new Error('Choose different Khidmat Sathis.');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dutyDate || '')) throw new Error('Choose the Khidmat duty date.');

  return {
    id,
    dayNumber: day,
    dutyDate,
    sathis,
    status: 'assigned',
    createdAt,
    createdTimezone: timezone,
    completedAt: null,
    submittedAt: null,
    settlement: null,
    transactions: [],
  };
}

export function getKhidmatBalance(duty) {
  const transactions = Array.isArray(duty?.transactions) ? duty.transactions.filter((item) => item.status !== 'void') : [];
  const advances = transactions.filter((item) => item.type === 'advance');
  const expenses = transactions.filter((item) => item.type === 'expense');
  const returns = transactions.filter((item) => item.type === 'return');
  const reimbursements = transactions.filter((item) => item.type === 'reimbursement');

  const given = sumAmount(advances);
  const usedFromAdvance = sumAmount(expenses.filter((item) => item.expenseSource === 'advance'));
  const usedPersonally = sumAmount(expenses.filter((item) => item.expenseSource === 'personal'));
  const returned = sumAmount(returns);
  const reimbursed = sumAmount(reimbursements);

  return {
    given,
    used: usedFromAdvance + usedPersonally,
    usedFromAdvance,
    usedPersonally,
    returned,
    reimbursed,
    cashWithSathis: given - usedFromAdvance - returned,
    reimbursementDue: Math.max(0, usedPersonally - reimbursed),
  };
}

export function recordKhidmatTransaction(duty, input) {
  if (!duty) throw new Error('Assign the two Khidmat Sathis first.');
  if (duty.settlement?.status === 'settled') throw new Error('This Khidmat duty is already settled.');
  if (duty.completedAt && input.type === 'advance') throw new Error('The duty is marked complete. Reopen it before issuing another advance.');
  if (!TYPES.has(input.type)) throw new Error('Choose a valid transaction type.');

  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('Enter an amount greater than zero.');

  const occurred = new Date(input.occurredAt);
  if (Number.isNaN(occurred.getTime())) throw new Error('Enter a valid transaction date and time.');

  const balance = getKhidmatBalance(duty);
  const description = String(input.description || '').trim();

  if (input.type === 'expense' && !description) throw new Error('Enter what the money was used for.');
  if (input.type === 'expense' && !['advance', 'personal'].includes(input.expenseSource)) {
    throw new Error('Choose whether the expense was paid from the shared advance or personal money.');
  }
  if (input.type === 'expense' && input.expenseSource === 'advance' && amount > balance.cashWithSathis + 0.0001) {
    throw new Error('This expense is higher than the cash currently held by the Sathis.');
  }
  if (input.type === 'return' && amount > balance.cashWithSathis + 0.0001) {
    throw new Error('The returned amount cannot exceed the cash currently held by the Sathis.');
  }
  if (input.type === 'reimbursement' && amount > balance.reimbursementDue + 0.0001) {
    throw new Error('The reimbursement cannot exceed the pending personal expense amount.');
  }

  const now = new Date();
  const timezone = input.timezone || getLocalTimezone();
  const transaction = {
    id: input.id || makeId(),
    type: input.type,
    amount: Math.round(amount * 100) / 100,
    description: description || ({
      advance: 'Advance issued by Ameer',
      return: 'Cash returned to Ameer',
      reimbursement: 'Personal expense reimbursed',
    }[input.type]),
    category: input.category || null,
    expenseSource: input.type === 'expense' ? input.expenseSource : null,
    paidBy: input.paidBy || null,
    paymentMethod: input.paymentMethod || 'Cash',
    occurredAt: occurred.toISOString(),
    timezone,
    recordedAt: now.toISOString(),
    recordedTimezone: getLocalTimezone(),
    serverReceivedAt: null,
    receiptId: input.receiptId || null,
    receiptName: input.receiptName || null,
    receiptType: input.receiptType || null,
    receiptSize: input.receiptSize || null,
    recordedBy: input.recordedBy || null,
    counterparty: input.counterparty || null,
    notes: input.notes || null,
  };

  // Any late transaction invalidates the previous submission and requires resubmission.
  return {
    ...duty,
    submittedAt: duty.submittedAt ? null : duty.submittedAt,
    status: duty.completedAt ? 'awaiting_hisab' : 'in_progress',
    transactions: [...duty.transactions, transaction],
  };
}

export function markKhidmatCompleted(duty, at = new Date().toISOString()) {
  if (!duty) throw new Error('Khidmat duty not found.');
  if (duty.settlement?.status === 'settled') throw new Error('This Khidmat duty is already settled.');
  return { ...duty, completedAt: at, status: 'awaiting_hisab' };
}

export function submitKhidmatHisab(duty, at = new Date().toISOString()) {
  if (!duty) throw new Error('Khidmat duty not found.');
  if (duty.settlement?.status === 'settled') throw new Error('This Khidmat duty is already settled.');
  if (!duty.completedAt) throw new Error('Mark the duty completed before submitting the hisab.');
  return { ...duty, submittedAt: at, status: 'submitted' };
}

export function settleKhidmatDuty(duty, {
  verifiedBy = 'Ameer',
  verifiedAt = new Date().toISOString(),
  timezone = getLocalTimezone(),
} = {}) {
  if (!duty?.submittedAt) throw new Error('The Sathis must submit the hisab before settlement.');
  if (duty.settlement?.status === 'settled') throw new Error('This Khidmat duty is already settled.');
  const balance = getKhidmatBalance(duty);
  if (balance.cashWithSathis > 0.009) throw new Error('There is still cash with the Sathis. Record the return first.');
  if (balance.reimbursementDue > 0.009) throw new Error('There are personal expenses awaiting reimbursement.');
  return {
    ...duty,
    status: 'settled',
    settlement: {
      status: 'settled',
      verifiedBy,
      verifiedAt,
      timezone,
      serverReceivedAt: null,
      closingBalance: balance.cashWithSathis,
      reimbursementDue: balance.reimbursementDue,
    },
  };
}

export function reopenKhidmatDuty(duty, {
  at = new Date().toISOString(),
  timezone = getLocalTimezone(),
  reason = '',
} = {}) {
  if (!duty) throw new Error('Khidmat duty not found.');
  if (!duty.completedAt && !duty.submittedAt && duty.settlement?.status !== 'settled') {
    throw new Error('This Khidmat duty is already open.');
  }
  const hasTransactions = (duty.transactions || []).some((transaction) => transaction.status !== 'void');
  const historyEntry = {
    at,
    timezone,
    previousStatus: duty.status,
    previousCompletedAt: duty.completedAt || null,
    previousSubmittedAt: duty.submittedAt || null,
    previousVerifiedAt: duty.settlement?.verifiedAt || null,
    reason: String(reason || '').trim() || null,
  };
  return {
    ...duty,
    completedAt: null,
    submittedAt: null,
    settlement: null,
    status: hasTransactions ? 'in_progress' : 'assigned',
    reopenHistory: [...(duty.reopenHistory || []), historyEntry],
  };
}

export function canDeleteKhidmatDuty(duty) {
  if (!duty) return false;
  if (duty.settlement?.status === 'settled') return false;
  return (duty.transactions || []).length === 0;
}

export function khidmatTripExpenses(duties = []) {
  return duties.flatMap((duty) =>
    (duty.transactions || [])
      .filter((transaction) => transaction.status !== 'void' && transaction.type === 'expense')
      .map((transaction) => ({
        id: transaction.id,
        day: duty.dayNumber,
        date: localDateFor(transaction.occurredAt, transaction.timezone),
        createdAt: transaction.recordedAt || transaction.occurredAt || '',
        title: transaction.description,
        category: transaction.category || 'Khidmat',
        expenseGroup: 'khidmat',
        amount: transaction.amount,
        paidBy: transaction.paidBy || duty.sathis.join(' & '),
        paidFrom: transaction.expenseSource === 'advance' ? 'fund' : 'personal',
        method: transaction.paymentMethod || 'Cash',
        status: 'recorded',
        type: 'Khidmat expense',
        dutyId: duty.id,
      })),
  );
}

export function khidmatLedgerEntries(duties = []) {
  const expenses = khidmatTripExpenses(duties);
  const reimbursements = duties.flatMap((duty) =>
    (duty.transactions || [])
      .filter((transaction) => transaction.status !== 'void' && transaction.type === 'reimbursement')
      .map((transaction) => ({
        id: transaction.id,
        day: duty.dayNumber,
        date: localDateFor(transaction.occurredAt, transaction.timezone),
        createdAt: transaction.recordedAt || transaction.occurredAt || '',
        title: transaction.description,
        amount: transaction.amount,
        paidFrom: 'fund',
        paidBy: transaction.paidBy || 'Ameer',
        status: 'recorded',
        type: 'Khidmat reimbursement',
        dutyId: duty.id,
      })),
  );
  return [...expenses, ...reimbursements];
}

export function khidmatActivityEntries(duties = []) {
  const labels = {
    advance: 'Khidmat advance',
    expense: 'Khidmat expense',
    return: 'Khidmat cash returned',
    reimbursement: 'Khidmat reimbursement',
  };
  return duties.flatMap((duty) =>
    (duty.transactions || []).map((transaction) => ({
      ...transaction,
      date: localDateFor(transaction.occurredAt, transaction.timezone),
      day: duty.dayNumber,
      type: labels[transaction.type] || 'Khidmat transaction',
      sign: transaction.type === 'return' ? '+' : '−',
      label: transaction.description,
      paidBy: transaction.paidBy || duty.sathis.join(' & '),
      category: transaction.category || 'Khidmat',
      sathis: duty.sathis.join(' & '),
    })),
  );
}

export function khidmatStatus(duty) {
  if (duty?.settlement?.status === 'settled') return 'Settled';
  if (duty?.submittedAt) {
    const balance = getKhidmatBalance(duty);
    return balance.cashWithSathis > 0.009 || balance.reimbursementDue > 0.009
      ? 'Partially settled'
      : 'Submitted · awaiting verification';
  }
  if (duty?.completedAt) return 'Awaiting hisab';
  if ((duty?.transactions || []).some((transaction) => transaction.status !== 'void')) return 'In progress';
  return 'Assigned';
}
