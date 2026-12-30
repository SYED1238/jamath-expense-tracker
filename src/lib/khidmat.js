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

export function getJourneyDayForDate(startDate, targetDate, maxDays = 40) {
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
  const limit = Number.isInteger(Number(maxDays)) && Number(maxDays) >= 1 ? Number(maxDays) : 40;
  const diffDays = Math.round((target.getTime() - start.getTime()) / 86400000) + 1;
  if (diffDays < 1 || diffDays > limit) return 1;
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
  maxDays = 365,
}) {
  const day = Number(dayNumber);
  const limit = Number.isInteger(Number(maxDays)) && Number(maxDays) >= 1 ? Number(maxDays) : 365;
  const sathis = Array.isArray(assignedSathis)
    ? assignedSathis.map((name) => String(name || '').trim())
    : [String(sathiOne || '').trim(), String(sathiTwo || '').trim()];
  if (!Number.isInteger(day) || day < 1 || day > limit) throw new Error(`Choose a valid journey day (1 to ${limit}).`);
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
  notes = '',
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
      verifiedBy: String(verifiedBy || 'Ameer').trim() || 'Ameer',
      verifiedAt,
      timezone,
      notes: String(notes || '').trim() || null,
      serverReceivedAt: null,
      closingBalance: balance.cashWithSathis,
      reimbursementDue: balance.reimbursementDue,
    },
  };
}

export function voidKhidmatTransaction(duty, transactionId, {
  reason = '',
  at = new Date().toISOString(),
  timezone = getLocalTimezone(),
} = {}) {
  if (!duty) throw new Error('Khidmat duty not found.');
  if (duty.settlement?.status === 'settled') throw new Error('Reopen this duty before voiding a transaction.');
  const target = (duty.transactions || []).find((item) => item.id === transactionId);
  if (!target) throw new Error('Transaction not found.');
  if (target.status === 'void') throw new Error('This transaction is already void.');

  const simulated = duty.transactions.map((item) =>
    item.id === transactionId
      ? {
          ...item,
          status: 'void',
          voidedAt: at,
          voidTimezone: timezone,
          voidReason: String(reason || '').trim() || null,
        }
      : item,
  );
  const nextBalance = getKhidmatBalance({ ...duty, transactions: simulated });
  if (nextBalance.cashWithSathis < -0.009) {
    throw new Error('Cannot void this advance because part of it has already been spent or returned. Void those entries first.');
  }
  if (nextBalance.usedPersonally - nextBalance.reimbursed < -0.009) {
    throw new Error('Cannot void this personal expense because it has already been reimbursed. Void the reimbursement first.');
  }

  const hasActive = simulated.some((item) => item.status !== 'void');
  return {
    ...duty,
    submittedAt: null,
    status: duty.completedAt ? 'awaiting_hisab' : hasActive ? 'in_progress' : 'assigned',
    transactions: simulated,
  };
}

export function splitKhidmatDutiesForDay(duties = [], dayNumber) {
  const day = Number(dayNumber);
  const forDay = (duties || []).filter((item) => Number(item.dayNumber) === day);
  const activeDuties = forDay
    .filter((item) => item.settlement?.status !== 'settled')
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  const settledDuties = forDay
    .filter((item) => item.settlement?.status === 'settled')
    .sort((a, b) => String(b.settlement?.verifiedAt || b.createdAt || '').localeCompare(String(a.settlement?.verifiedAt || a.createdAt || '')));
  return { activeDuties, settledDuties };
}

export function getKhidmatSathiBreakdown(duty) {
  const sathis = Array.isArray(duty?.sathis) ? duty.sathis : [];
  const activeTx = (duty?.transactions || []).filter((item) => item.status !== 'void');
  const norm = (value) => String(value || '').trim().toLocaleLowerCase();
  const round = (value) => Math.round(value * 100) / 100;

  return sathis.map((name) => {
    const key = norm(name);
    const advanceGiven = sumAmount(activeTx.filter((t) => t.type === 'advance' && norm(t.counterparty) === key));
    const spentFromAdvance = sumAmount(activeTx.filter((t) => t.type === 'expense' && t.expenseSource === 'advance' && norm(t.paidBy) === key));
    const spentPersonally = sumAmount(activeTx.filter((t) => t.type === 'expense' && t.expenseSource === 'personal' && norm(t.paidBy) === key));
    const returned = sumAmount(activeTx.filter((t) => t.type === 'return' && norm(t.paidBy) === key));
    const reimbursed = sumAmount(activeTx.filter((t) => t.type === 'reimbursement' && norm(t.counterparty) === key));
    return {
      name,
      advanceGiven: round(advanceGiven),
      spentFromAdvance: round(spentFromAdvance),
      spentPersonally: round(spentPersonally),
      returned: round(returned),
      reimbursed: round(reimbursed),
      personalDue: Math.max(0, round(spentPersonally - reimbursed)),
    };
  });
}

export function getKhidmatSummary(duties = []) {
  const list = Array.isArray(duties) ? duties : [];
  let activeDuties = 0;
  let settledDuties = 0;
  let totalGiven = 0;
  let totalUsed = 0;
  let totalReturned = 0;
  let totalCashPending = 0;
  let totalReimbursementDue = 0;
  for (const item of list) {
    if (item.settlement?.status === 'settled') settledDuties += 1;
    else activeDuties += 1;
    const b = getKhidmatBalance(item);
    totalGiven += b.given;
    totalUsed += b.used;
    totalReturned += b.returned;
    totalCashPending += Math.max(0, b.cashWithSathis);
    totalReimbursementDue += Math.max(0, b.reimbursementDue);
  }
  const r = (v) => Math.round(v * 100) / 100;
  return {
    totalDuties: list.length,
    activeDuties,
    settledDuties,
    totalGiven: r(totalGiven),
    totalUsed: r(totalUsed),
    totalReturned: r(totalReturned),
    totalCashPending: r(totalCashPending),
    totalReimbursementDue: r(totalReimbursementDue),
  };
}

export function formatKhidmatSummaryText(duty) {
  if (!duty) return '';
  const balance = getKhidmatBalance(duty);
  const inr = (value) =>
    new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(Number(value || 0));
  const heading = `Khidmat Hisab — Day ${String(duty.dayNumber).padStart(2, '0')}`;
  const dateLabel = formatDisplayDate(duty.dutyDate) || duty.dutyDate || '';
  const activeExpenses = (duty.transactions || []).filter((t) => t.status !== 'void' && t.type === 'expense');
  const lines = [
    heading,
    `Date: ${dateLabel}`,
    `Sathis: ${(duty.sathis || []).join(', ')}`,
    `Status: ${khidmatStatus(duty)}`,
    '',
    `Given: ${inr(balance.given)}`,
    `Used: ${inr(balance.used)} (Advance: ${inr(balance.usedFromAdvance)}, Personal: ${inr(balance.usedPersonally)})`,
    `Returned: ${inr(balance.returned)}`,
    `Cash outstanding: ${inr(balance.cashWithSathis)}`,
  ];
  if (balance.reimbursementDue > 0.009) {
    lines.push(`Reimbursement due: ${inr(balance.reimbursementDue)}`);
  }
  if (activeExpenses.length) {
    lines.push('', 'Expenses:');
    activeExpenses.forEach((tx) => {
      lines.push(`- ${tx.description}: ${inr(tx.amount)} (${tx.expenseSource === 'advance' ? 'Shared' : 'Personal'})`);
    });
  }
  if (duty.settlement?.status === 'settled') {
    lines.push('', `Verified by: ${duty.settlement.verifiedBy || 'Ameer'} · ${formatDisplayDateTime(duty.settlement.verifiedAt, duty.settlement.timezone)}`);
    if (duty.settlement.notes) lines.push(`Note: ${duty.settlement.notes}`);
  }
  return lines.join('\n');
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
        dutyLabel: duty.label || null,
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
        dutyLabel: duty.label || null,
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
      sign: transaction.status === 'void' ? '' : (transaction.type === 'return' ? '+' : '−'),
      label: transaction.description,
      paidBy: transaction.paidBy || duty.sathis.join(' & '),
      category: transaction.category || 'Khidmat',
      sathis: duty.sathis.join(' & '),
      dutyLabel: duty.label || null,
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
