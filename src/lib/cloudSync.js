import { supabase, supabaseConfigured } from './supabase.js';
import { getLocalTimezone, localDateFor } from './khidmat.js';
import { defaultJourneyName, normalizeDurationDays } from './accounting.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value) {
  return UUID_RE.test(String(value || ''));
}

export function sanitizeCsvCell(value) {
  const str = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function mapExpenseSourceToDb(source) {
  if (source === 'advance' || source === 'shared_advance') return 'shared_advance';
  if (source === 'personal') return 'personal';
  return null;
}

export function mapExpenseSourceFromDb(source) {
  if (source === 'shared_advance' || source === 'advance') return 'advance';
  if (source === 'personal') return 'personal';
  return null;
}

function toIsoDateOnly(value) {
  if (!value) return '';
  const str = String(value);
  return /^\d{4}-\d{2}-\d{2}/.test(str) ? str.slice(0, 10) : '';
}

function localDateToIso(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr || '')) return new Date().toISOString();
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d, 12, 0, 0).toISOString();
}

export function buildAppStateFromCloud({
  journey,
  ledgerEntries = [],
  dailyClosings = [],
  duties = [],
  dutySathis = [],
  dutyTransactions = [],
  settlements = [],
}) {
  const contributions = [];
  const expenses = [];
  const tz = getLocalTimezone();

  for (const row of ledgerEntries) {
    const occurredAt = row.occurred_at || row.created_at || new Date().toISOString();
    const date = localDateFor(occurredAt, tz) || toIsoDateOnly(occurredAt);
    if (row.entry_kind === 'contribution') {
      if (row.status === 'void') continue;
      contributions.push({
        id: row.id,
        name: row.contributor_name || row.title || 'Contributor',
        amount: Number(row.amount || 0),
        method: row.payment_method || 'Cash',
        date,
        notes: row.notes || '',
        createdAt: row.created_at || occurredAt,
      });
    } else if (row.entry_kind === 'expense' || row.entry_kind === 'reimbursement') {
      expenses.push({
        id: row.id,
        title: row.title || 'Expense',
        amount: Number(row.amount || 0),
        day: Number(row.day_number || 1),
        date,
        category: row.category || 'Other',
        expenseGroup: row.expense_group || (row.category === 'Transport' ? 'travel' : 'other'),
        paidBy: row.paid_by || 'Common fund',
        paidFrom: row.paid_from || 'fund',
        method: row.payment_method || 'Cash',
        status: row.status || 'recorded',
        voidedAt: row.voided_at || null,
        voidReason: row.void_reason || null,
        notes: row.notes || '',
        createdAt: row.created_at || occurredAt,
      });
    }
  }

  contributions.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  expenses.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

  const days = {};
  for (const row of dailyClosings) {
    days[row.day_number] = {
      headcount: Number(row.headcount ?? journey?.default_headcount ?? 24),
      closed: Boolean(row.closed),
      closedAt: row.closed_at || null,
    };
  }

  const sathisByDuty = new Map();
  for (const s of dutySathis) {
    if (!sathisByDuty.has(s.duty_id)) sathisByDuty.set(s.duty_id, []);
    sathisByDuty.get(s.duty_id).push(s);
  }

  const txByDuty = new Map();
  for (const tx of dutyTransactions) {
    if (!txByDuty.has(tx.duty_id)) txByDuty.set(tx.duty_id, []);
    txByDuty.get(tx.duty_id).push({
      id: tx.id,
      type: tx.transaction_type,
      amount: Number(tx.amount || 0),
      description: tx.description,
      category: tx.category || null,
      expenseSource: mapExpenseSourceFromDb(tx.expense_source),
      paidBy: tx.paid_by_name || null,
      paymentMethod: tx.payment_method || 'Cash',
      occurredAt: tx.occurred_at,
      timezone: tx.event_timezone || 'Asia/Kolkata',
      recordedAt: tx.device_recorded_at || tx.created_at,
      recordedTimezone: tx.device_timezone || 'Asia/Kolkata',
      serverReceivedAt: tx.server_received_at || null,
      receiptId: null,
      receiptName: tx.receipt_name || null,
      receiptPath: tx.receipt_path || null,
      notes: tx.notes || null,
      status: tx.status || 'recorded',
      voidedAt: tx.voided_at || null,
      voidTimezone: tx.void_timezone || null,
      voidReason: tx.void_reason || null,
    });
  }

  const latestSettledByDuty = new Map();
  for (const s of settlements) {
    if (s.status !== 'settled') continue;
    const prev = latestSettledByDuty.get(s.duty_id);
    if (!prev || Number(s.submission_revision || 0) >= Number(prev.submission_revision || 0)) {
      latestSettledByDuty.set(s.duty_id, s);
    }
  }

  const khidmatDuties = duties.map((d) => {
    const sathis = (sathisByDuty.get(d.id) || [])
      .slice()
      .sort((a, b) => Number(a.sathi_number) - Number(b.sathi_number))
      .map((item) => item.display_name);
    const settledRow = latestSettledByDuty.get(d.id);
    const settlement = d.status === 'settled' && settledRow
      ? {
          status: 'settled',
          verifiedBy: settledRow.verified_by_name || 'Ameer',
          verifiedAt: settledRow.verified_at,
          timezone: settledRow.verified_timezone || 'Asia/Kolkata',
          notes: settledRow.notes || null,
          serverReceivedAt: settledRow.server_received_at || null,
          closingBalance: Number(settledRow.cash_with_sathis || 0),
          reimbursementDue: Number(settledRow.reimbursement_due || 0),
        }
      : null;

    return {
      id: d.id,
      dayNumber: Number(d.day_number),
      dutyDate: toIsoDateOnly(d.duty_date),
      sathis,
      status: d.status || 'assigned',
      createdAt: d.created_at,
      createdTimezone: d.completed_timezone || 'Asia/Kolkata',
      completedAt: d.completed_at || null,
      submittedAt: d.submitted_at || null,
      settlement,
      reopenHistory: Array.isArray(d.reopen_history) ? d.reopen_history : [],
      transactions: (txByDuty.get(d.id) || [])
        .slice()
        .sort((a, b) => String(a.occurredAt || '').localeCompare(String(b.occurredAt || ''))),
    };
  });

  return {
    journeyName: journey?.name || '40-Day Jamath Journey',
    startDate: toIsoDateOnly(journey?.start_date),
    durationDays: normalizeDurationDays(journey?.duration_days),
    travellers: Number(journey?.default_headcount || 24),
    contributions,
    expenses,
    days,
    khidmatDuties,
    directKhidmatEntries: [],
  };
}

export function diffKhidmatDuties(prevDuties = [], nextDuties = []) {
  const prevMap = new Map((prevDuties || []).map((d) => [d.id, d]));
  const nextMap = new Map((nextDuties || []).map((d) => [d.id, d]));
  const ops = [];

  for (const [id, prev] of prevMap) {
    if (!nextMap.has(id)) {
      ops.push({ kind: 'delete_duty', dutyId: id, prev });
    }
  }

  for (const [id, next] of nextMap) {
    const prev = prevMap.get(id);
    if (!prev) {
      ops.push({ kind: 'create_duty', duty: next });
      continue;
    }

    const prevReopens = prev.reopenHistory?.length || 0;
    const nextReopens = next.reopenHistory?.length || 0;
    if (nextReopens > prevReopens) {
      const latest = next.reopenHistory[nextReopens - 1];
      ops.push({ kind: 'reopen_duty', dutyId: id, entry: latest });
    }

    const sathisChanged =
      prev.sathis.length !== next.sathis.length ||
      prev.sathis.some((name, idx) => name !== next.sathis[idx]) ||
      prev.dutyDate !== next.dutyDate;
    if (sathisChanged && !(prev.transactions || []).length && !(next.transactions || []).length) {
      ops.push({ kind: 'replace_sathis', dutyId: id, dutyDate: next.dutyDate, sathis: next.sathis });
    }

    const prevTxMap = new Map((prev.transactions || []).map((t) => [t.id, t]));
    for (const tx of next.transactions || []) {
      const oldTx = prevTxMap.get(tx.id);
      if (!oldTx) {
        ops.push({ kind: 'record_tx', dutyId: id, tx });
      } else if (oldTx.status !== 'void' && tx.status === 'void') {
        ops.push({ kind: 'void_tx', dutyId: id, tx });
      }
    }

    if (!prev.completedAt && next.completedAt) {
      ops.push({ kind: 'complete_duty', dutyId: id, at: next.completedAt, timezone: getLocalTimezone() });
    }
    if (!prev.submittedAt && next.submittedAt) {
      ops.push({ kind: 'submit_hisab', dutyId: id, at: next.submittedAt, timezone: getLocalTimezone() });
    }
    if (!prev.settlement && next.settlement?.status === 'settled') {
      ops.push({ kind: 'settle_duty', dutyId: id, settlement: next.settlement });
    }
  }

  return ops;
}

function requireClient() {
  if (!supabaseConfigured || !supabase) {
    throw new Error('Supabase environment variables are not configured in this build.');
  }
  return supabase;
}

const SYNTHETIC_EMAIL_DOMAIN = 'jamathhisab.app';
const UNIQUE_ID_RE = /^[a-z0-9](?:[a-z0-9._-]{1,22}[a-z0-9])$/;
const PIN_RE = /^\d{4}$/;

export function normalizeUniqueId(value) {
  return String(value ?? '').trim().toLowerCase();
}

export function validateUniqueId(value) {
  const id = normalizeUniqueId(value);
  if (!id) throw new Error('Enter a Unique ID.');
  if (!UNIQUE_ID_RE.test(id) || id.includes('..')) {
    throw new Error('Unique ID must be 3–24 characters using letters, numbers, dot, underscore, or hyphen (starting and ending with a letter or number).');
  }
  return id;
}

export function validatePin(value) {
  const pin = String(value ?? '').trim();
  if (!PIN_RE.test(pin)) {
    throw new Error('Enter a 4-digit numeric PIN.');
  }
  return pin;
}

export function uniqueIdToAuthEmail(uniqueId) {
  const id = validateUniqueId(uniqueId);
  return `${id}@${SYNTHETIC_EMAIL_DOMAIN}`;
}

// Supabase Auth requires >= 6 characters; note a 4-digit PIN still has only 10,000 possible combos.
// Keeping Supabase Auth preserves real JWT sessions, bcrypt hashing, rate limits, and strict RLS.
export function pinToAuthPassword(uniqueId, pin) {
  const id = validateUniqueId(uniqueId);
  const validPin = validatePin(pin);
  return `jh-pin-${id}-${validPin}`;
}

export function getUserUniqueId(user) {
  const metaId = normalizeUniqueId(user?.user_metadata?.unique_id);
  if (metaId) return metaId;
  const email = String(user?.email || '').trim().toLowerCase();
  const suffix = `@${SYNTHETIC_EMAIL_DOMAIN}`;
  if (email.endsWith(suffix)) return email.slice(0, -suffix.length);
  return email;
}

export async function signInWithUniqueId(uniqueId, pin) {
  const client = requireClient();
  const id = validateUniqueId(uniqueId);
  const email = `${id}@${SYNTHETIC_EMAIL_DOMAIN}`;
  const password = pinToAuthPassword(id, pin);
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) {
    if (/invalid login credentials/i.test(error.message || '')) {
      throw new Error('Wrong Unique ID or 4-digit PIN.');
    }
    throw error;
  }
  return data.user;
}

export async function signUpWithUniqueId(uniqueId, pin, displayName = '') {
  const client = requireClient();
  const id = validateUniqueId(uniqueId);
  const email = `${id}@${SYNTHETIC_EMAIL_DOMAIN}`;
  const password = pinToAuthPassword(id, pin);
  const { data, error } = await client.auth.signUp({
    email,
    password,
    options: {
      data: {
        unique_id: id,
        display_name: displayName.trim() || id,
      },
    },
  });
  if (error) {
    if (/already registered/i.test(error.message || '')) {
      throw new Error('This Unique ID is already taken. Try another ID or sign in.');
    }
    throw error;
  }
  return {
    ...data,
    needsConfirmEmail: !data.session,
  };
}

export async function verifyCredentialsForAction(currentUser, uniqueId, pin) {
  const client = requireClient();
  if (!currentUser?.id) throw new Error('Sign in required.');
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('Internet connection is required to verify your Unique ID and PIN.');
  }
  const enteredId = validateUniqueId(uniqueId);
  const activeId = getUserUniqueId(currentUser);
  if (activeId && enteredId !== activeId) {
    throw new Error('Enter the Unique ID of the currently signed-in account.');
  }
  const email = `${enteredId}@${SYNTHETIC_EMAIL_DOMAIN}`;
  const password = pinToAuthPassword(enteredId, pin);
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) {
    if (/invalid login credentials/i.test(error.message || '')) {
      throw new Error('Wrong Unique ID or 4-digit PIN.');
    }
    throw error;
  }
  if (data?.user?.id !== currentUser.id) {
    throw new Error('Credentials do not match the signed-in account.');
  }
  return true;
}

export async function signOutUser() {
  if (!supabase) return;
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
}

export async function listMyJourneys() {
  const client = requireClient();
  const { data: authData } = await client.auth.getUser();
  if (!authData?.user) return [];
  const { data: memberships, error: mErr } = await client
    .from('journey_members')
    .select('journey_id, role, display_name')
    .eq('auth_user_id', authData.user.id);
  if (mErr) throw mErr;
  if (!memberships?.length) return [];

  const ids = memberships.map((m) => m.journey_id);
  const { data: journeys, error: jErr } = await client
    .from('journeys')
    .select('id, name, start_date, duration_days, default_headcount, created_at')
    .in('id', ids)
    .order('created_at', { ascending: false });
  if (jErr) throw jErr;

  const adminIds = memberships.filter((m) => m.role === 'admin').map((m) => m.journey_id);
  const inviteMap = new Map();
  if (adminIds.length) {
    const { data: invites } = await client
      .from('journey_invites')
      .select('journey_id, invite_code')
      .in('journey_id', adminIds);
    for (const inv of invites || []) {
      inviteMap.set(inv.journey_id, inv.invite_code);
    }
  }

  const roleMap = new Map(memberships.map((m) => [m.journey_id, m.role]));
  return (journeys || []).map((j) => ({
    ...j,
    duration_days: normalizeDurationDays(j.duration_days),
    role: roleMap.get(j.id) || 'viewer',
    invite_code: roleMap.get(j.id) === 'admin' ? (inviteMap.get(j.id) || null) : null,
  }));
}

export async function createCloudJourney({ name, startDate, durationDays = 40, travellers, displayName }) {
  const client = requireClient();
  const validDays = normalizeDurationDays(durationDays);
  const { data, error } = await client.rpc('create_journey_with_owner', {
    p_name: name || defaultJourneyName(validDays),
    p_start_date: startDate || null,
    p_default_headcount: Number(travellers || 24),
    p_owner_display_name: displayName || 'Admin',
    p_duration_days: validDays,
  });
  if (error) throw error;
  return data;
}

export async function joinCloudJourney({ inviteCode, displayName }) {
  const client = requireClient();
  const { data, error } = await client.rpc('join_journey_by_code', {
    p_invite_code: inviteCode,
    p_display_name: displayName || 'Member',
  });
  if (error) throw error;
  return data;
}

export async function regenerateInviteCode(journeyId) {
  const client = requireClient();
  const { data, error } = await client.rpc('regenerate_journey_invite_code', { p_journey_id: journeyId });
  if (error) throw error;
  return data;
}

export async function listJourneyMembers(journeyId) {
  const client = requireClient();
  const { data, error } = await client
    .from('journey_members')
    .select('id, display_name, role, auth_user_id, created_at')
    .eq('journey_id', journeyId)
    .order('created_at', { ascending: true });
  if (error) throw error;
  return data || [];
}

export async function updateMemberRole(memberId, role) {
  const client = requireClient();
  const { error } = await client.from('journey_members').update({ role }).eq('id', memberId);
  if (error) throw error;
}

export async function fetchJourneyState(journeyId) {
  const client = requireClient();
  const [jRes, invRes, lRes, cRes, dRes] = await Promise.all([
    client.from('journeys').select('id, name, start_date, duration_days, default_headcount').eq('id', journeyId).single(),
    client.from('journey_invites').select('invite_code').eq('journey_id', journeyId).maybeSingle(),
    client.from('ledger_entries').select('*').eq('journey_id', journeyId).order('created_at', { ascending: false }),
    client.from('daily_closings').select('*').eq('journey_id', journeyId),
    client.from('khidmat_duties').select('*').eq('journey_id', journeyId).order('created_at', { ascending: false }),
  ]);
  if (jRes.error) throw jRes.error;
  if (lRes.error) throw lRes.error;
  if (cRes.error) throw cRes.error;
  if (dRes.error) throw dRes.error;

  const dutyIds = (dRes.data || []).map((d) => d.id);
  let dutySathis = [];
  let dutyTransactions = [];
  let settlements = [];

  if (dutyIds.length) {
    const [sRes, tRes, stRes] = await Promise.all([
      client.from('khidmat_duty_sathis').select('*').in('duty_id', dutyIds),
      client.from('khidmat_transactions').select('*').in('duty_id', dutyIds).order('occurred_at', { ascending: true }),
      client.from('khidmat_settlements').select('*').in('duty_id', dutyIds),
    ]);
    if (sRes.error) throw sRes.error;
    if (tRes.error) throw tRes.error;
    if (stRes.error) throw stRes.error;
    dutySathis = sRes.data || [];
    dutyTransactions = tRes.data || [];
    settlements = stRes.data || [];
  }

  return {
    journey: {
      ...jRes.data,
      duration_days: normalizeDurationDays(jRes.data?.duration_days),
      invite_code: !invRes.error ? (invRes.data?.invite_code || null) : null,
    },
    state: buildAppStateFromCloud({
      journey: jRes.data,
      ledgerEntries: lRes.data || [],
      dailyClosings: cRes.data || [],
      duties: dRes.data || [],
      dutySathis,
      dutyTransactions,
      settlements,
    }),
  };
}

export async function saveCloudJourneySettings(journeyId, { journeyName, startDate, durationDays = 40, travellers }) {
  const client = requireClient();
  const validDays = normalizeDurationDays(durationDays);
  const { error } = await client
    .from('journeys')
    .update({
      name: journeyName || defaultJourneyName(validDays),
      start_date: startDate || null,
      duration_days: validDays,
      default_headcount: Number(travellers || 24),
    })
    .eq('id', journeyId);
  if (error) throw error;
}

function assertFinitePositive(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) {
    throw new Error('Amount must be a finite number greater than zero.');
  }
  return Math.round(num * 100) / 100;
}

export async function createCloudContribution(journeyId, entry) {
  const client = requireClient();
  const { data: authData } = await client.auth.getUser();
  if (!authData?.user) throw new Error('Sign in required to save entries.');
  const { error } = await client.from('ledger_entries').insert({
    ...(isUuid(entry.id) ? { id: entry.id } : {}),
    journey_id: journeyId,
    entry_kind: 'contribution',
    occurred_at: localDateToIso(entry.date),
    title: entry.name || 'Contribution',
    contributor_name: entry.name || 'Contributor',
    amount: assertFinitePositive(entry.amount),
    payment_method: entry.method || 'Cash',
    paid_by: 'Common fund',
    status: 'recorded',
    created_by: authData.user.id,
  });
  if (error) throw error;
}

export async function createCloudExpense(journeyId, entry) {
  const client = requireClient();
  const { data: authData } = await client.auth.getUser();
  if (!authData?.user) throw new Error('Sign in required to save entries.');
  const { error } = await client.from('ledger_entries').insert({
    ...(isUuid(entry.id) ? { id: entry.id } : {}),
    journey_id: journeyId,
    entry_kind: 'expense',
    day_number: Number(entry.day || 1),
    occurred_at: entry.createdAt || localDateToIso(entry.date),
    title: entry.title,
    category: entry.category || 'Other',
    expense_group: entry.expenseGroup || 'other',
    amount: assertFinitePositive(entry.amount),
    payment_method: entry.method || 'Cash',
    paid_by: entry.paidBy || 'Common fund',
    paid_from: entry.paidFrom || 'fund',
    status: 'recorded',
    created_by: authData.user.id,
  });
  if (error) throw error;
}

export async function voidCloudLedgerEntry(entryId, reason = '') {
  const client = requireClient();
  const { error } = await client
    .from('ledger_entries')
    .update({
      status: 'void',
      voided_at: new Date().toISOString(),
      void_reason: reason || null,
    })
    .eq('id', entryId);
  if (error) throw error;
}

export async function saveCloudDailyClosing(journeyId, dayNumber, { headcount, closed, closedAt }) {
  const client = requireClient();
  const { data: authData } = await client.auth.getUser();
  const { error } = await client
    .from('daily_closings')
    .upsert(
      {
        journey_id: journeyId,
        day_number: Number(dayNumber),
        headcount: Number(headcount),
        closed: Boolean(closed),
        closed_at: closedAt || null,
        closed_by: closed ? (authData?.user?.id || null) : null,
      },
      { onConflict: 'journey_id,day_number' },
    );
  if (error) throw error;
}

async function recordTxRpc(dutyId, tx) {
  const client = requireClient();
  const { data, error } = await client.rpc('record_khidmat_transaction', {
    p_duty_id: dutyId,
    p_transaction_type: tx.type,
    p_amount: assertFinitePositive(tx.amount),
    p_description: tx.description,
    p_category: tx.category || null,
    p_expense_source: tx.type === 'expense' ? mapExpenseSourceToDb(tx.expenseSource) : null,
    p_paid_by_name: tx.paidBy || null,
    p_payment_method: tx.paymentMethod || 'Cash',
    p_occurred_at: tx.occurredAt,
    p_event_timezone: tx.timezone || getLocalTimezone(),
    p_device_recorded_at: tx.recordedAt || new Date().toISOString(),
    p_device_timezone: tx.recordedTimezone || getLocalTimezone(),
    p_receipt_path: tx.receiptPath || null,
    p_receipt_name: tx.receiptName || null,
    p_notes: tx.notes || null,
  });
  if (error) throw error;
  return data;
}

export async function syncKhidmatDutiesDiff(journeyId, prevDuties, nextDuties) {
  const client = requireClient();
  const ops = diffKhidmatDuties(prevDuties, nextDuties);

  for (const op of ops) {
    if (op.kind === 'create_duty') {
      const { data: newDutyId, error } = await client.rpc('create_khidmat_duty_team', {
        p_journey_id: journeyId,
        p_day_number: Number(op.duty.dayNumber),
        p_duty_date: op.duty.dutyDate,
        p_sathi_names: op.duty.sathis,
        p_duty_id: isUuid(op.duty.id) ? op.duty.id : null,
      });
      if (error) throw error;
      for (const tx of op.duty.transactions || []) {
        await recordTxRpc(newDutyId, tx);
      }
    } else if (op.kind === 'delete_duty') {
      const { error } = await client.rpc('delete_empty_khidmat_duty', { p_duty_id: op.dutyId });
      if (error) throw error;
    } else if (op.kind === 'replace_sathis') {
      const { error } = await client.rpc('replace_khidmat_duty_sathis', {
        p_duty_id: op.dutyId,
        p_duty_date: op.dutyDate,
        p_sathi_names: op.sathis,
      });
      if (error) throw error;
    } else if (op.kind === 'record_tx') {
      await recordTxRpc(op.dutyId, op.tx);
    } else if (op.kind === 'void_tx') {
      const { error } = await client.rpc('void_khidmat_transaction', {
        p_duty_id: op.dutyId,
        p_transaction_id: op.tx.id,
        p_reason: op.tx.voidReason || null,
        p_voided_at: op.tx.voidedAt || new Date().toISOString(),
        p_void_timezone: op.tx.voidTimezone || getLocalTimezone(),
      });
      if (error) throw error;
    } else if (op.kind === 'reopen_duty') {
      const { error } = await client.rpc('reopen_khidmat_duty', {
        p_duty_id: op.dutyId,
        p_reason: op.entry?.reason || null,
        p_at: op.entry?.at || new Date().toISOString(),
        p_timezone: op.entry?.timezone || getLocalTimezone(),
      });
      if (error) throw error;
    } else if (op.kind === 'complete_duty') {
      const { error } = await client.rpc('complete_khidmat_duty', {
        p_duty_id: op.dutyId,
        p_completed_at: op.at,
        p_completed_timezone: op.timezone,
      });
      if (error) throw error;
    } else if (op.kind === 'submit_hisab') {
      const { error } = await client.rpc('submit_khidmat_hisab', {
        p_duty_id: op.dutyId,
        p_submitted_at: op.at,
        p_submitted_timezone: op.timezone,
      });
      if (error) throw error;
    } else if (op.kind === 'settle_duty') {
      const { error } = await client.rpc('verify_khidmat_settlement', {
        p_duty_id: op.dutyId,
        p_verified_at: op.settlement.verifiedAt || new Date().toISOString(),
        p_verified_timezone: op.settlement.timezone || getLocalTimezone(),
        p_verified_by_name: op.settlement.verifiedBy || 'Ameer',
        p_notes: op.settlement.notes || null,
      });
      if (error) throw error;
    }
  }
}

export async function migrateLocalDataToCloud(journeyId, localData) {
  const client = requireClient();

  for (const item of localData.contributions || []) {
    await createCloudContribution(journeyId, { ...item, id: null });
  }
  for (const item of localData.expenses || []) {
    if (item.status === 'void') continue;
    await createCloudExpense(journeyId, { ...item, id: null });
  }
  for (const item of localData.directKhidmatEntries || []) {
    if (item.status === 'void') continue;
    if (item.type === 'expense') {
      await createCloudExpense(journeyId, {
        title: item.description,
        amount: item.amount,
        day: item.day || 1,
        category: item.category || 'Food & groceries',
        expenseGroup: 'khidmat',
        paidBy: item.paidBy || 'Ameer',
        paidFrom: item.paidFrom || 'fund',
        method: item.paymentMethod || 'Cash',
        createdAt: item.occurredAt || new Date().toISOString(),
      });
    } else if (item.type === 'reimbursement') {
      await createCloudExpense(journeyId, {
        title: item.description || 'Khidmat reimbursement',
        amount: item.amount,
        day: item.day || 1,
        category: 'Khidmat reimbursement',
        expenseGroup: 'khidmat',
        paidBy: item.paidBy || 'Ameer',
        paidFrom: 'fund',
        method: 'Cash',
        createdAt: item.occurredAt || new Date().toISOString(),
      });
    }
  }
  for (const [dayKey, dayInfo] of Object.entries(localData.days || {})) {
    if (!dayInfo || typeof dayInfo !== 'object') continue;
    await saveCloudDailyClosing(journeyId, Number(dayKey), {
      headcount: Number(dayInfo.headcount ?? localData.travellers ?? 24),
      closed: Boolean(dayInfo.closed),
      closedAt: dayInfo.closedAt || null,
    });
  }
  for (const duty of localData.khidmatDuties || []) {
    if (!Array.isArray(duty.sathis) || duty.sathis.length < 2) continue;
    const { data: newDutyId, error: dutyErr } = await client.rpc('create_khidmat_duty_team', {
      p_journey_id: journeyId,
      p_day_number: Number(duty.dayNumber || 1),
      p_duty_date: duty.dutyDate || new Date().toISOString().slice(0, 10),
      p_sathi_names: duty.sathis,
    });
    if (dutyErr) throw dutyErr;

    const txList = (duty.transactions || [])
      .filter((t) => t.status !== 'void')
      .slice()
      .sort((a, b) => String(a.occurredAt || '').localeCompare(String(b.occurredAt || '')));
    const orderRank = { advance: 1, expense: 2, return: 3, reimbursement: 4 };
    const ordered = txList
      .slice()
      .sort((a, b) => (orderRank[a.type] || 9) - (orderRank[b.type] || 9) || String(a.occurredAt || '').localeCompare(String(b.occurredAt || '')));
    for (const tx of ordered) {
      await recordTxRpc(newDutyId, tx);
    }

    if (duty.completedAt) {
      await client.rpc('complete_khidmat_duty', {
        p_duty_id: newDutyId,
        p_completed_at: duty.completedAt,
        p_completed_timezone: duty.createdTimezone || getLocalTimezone(),
      });
    }
    if (duty.submittedAt) {
      await client.rpc('submit_khidmat_hisab', {
        p_duty_id: newDutyId,
        p_submitted_at: duty.submittedAt,
        p_submitted_timezone: duty.createdTimezone || getLocalTimezone(),
      });
    }
    if (duty.settlement?.status === 'settled') {
      await client.rpc('verify_khidmat_settlement', {
        p_duty_id: newDutyId,
        p_verified_at: duty.settlement.verifiedAt || new Date().toISOString(),
        p_verified_timezone: duty.settlement.timezone || getLocalTimezone(),
        p_verified_by_name: duty.settlement.verifiedBy || 'Ameer',
        p_notes: duty.settlement.notes || null,
      });
    }
  }
}

export function subscribeToJourney(journeyId, onChange) {
  if (!supabase || !journeyId) return () => {};
  let timer = null;
  const trigger = () => {
    clearTimeout(timer);
    timer = setTimeout(() => onChange(), 250);
  };
  const channel = supabase
    .channel(`jamath-journey-${journeyId}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'journeys', filter: `id=eq.${journeyId}` }, trigger)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'ledger_entries', filter: `journey_id=eq.${journeyId}` }, trigger)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'daily_closings', filter: `journey_id=eq.${journeyId}` }, trigger)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'khidmat_duties', filter: `journey_id=eq.${journeyId}` }, trigger)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'khidmat_transactions', filter: `journey_id=eq.${journeyId}` }, trigger)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'khidmat_settlements' }, trigger)
    .subscribe();

  return () => {
    clearTimeout(timer);
    supabase.removeChannel(channel);
  };
}
