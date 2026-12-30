import React, { useMemo, useState } from 'react';
import {
  ArrowDownLeft, ArrowUpRight, Ban, Camera, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight,
  ChevronUp, Clock3, Copy, HandCoins, History, ImagePlus, Plus, ReceiptIndianRupee, RotateCcw,
  Search, ShieldCheck, Trash2, Users, X,
} from 'lucide-react';
import { localDateString, money } from '../lib/accounting';
import { saveKhidmatReceipt, getKhidmatReceipt, deleteKhidmatReceipt } from '../lib/receiptStore';
import {
  canDeleteKhidmatDuty,
  createKhidmatDuty,
  dutyDateTimeDefault,
  formatDisplayDate,
  formatDisplayDateTime,
  formatKhidmatDateTime,
  formatKhidmatSummaryText,
  getJourneyDayForDate,
  getKhidmatBalance,
  getKhidmatSathiBreakdown,
  getKhidmatSummary,
  khidmatStatus,
  getLocalTimezone,
  recordKhidmatTransaction,
  markKhidmatCompleted,
  submitKhidmatHisab,
  settleKhidmatDuty,
  reopenKhidmatDuty,
  splitKhidmatDutiesForDay,
  voidKhidmatTransaction,
} from '../lib/khidmat';

const categories = ['Food & groceries', 'Vegetables', 'Drinking water', 'Transport', 'Supplies', 'Medical', 'Other'];
const shiftPresets = ['Morning', 'Afternoon', 'Evening', 'Breakfast', 'Lunch', 'Dinner'];
const methodOptions = ['Cash', 'UPI', 'Bank', 'Card'];
const typeTitles = {
  advance: 'Give shared advance',
  expense: 'Record Khidmat expense',
  return: 'Record cash returned',
  reimbursement: 'Reimburse personal expense',
};
const typeLabels = {
  advance: 'Money given',
  expense: 'Money used',
  return: 'Money returned',
  reimbursement: 'Reimbursement',
};
const iconFor = {
  advance: ArrowDownLeft,
  expense: ReceiptIndianRupee,
  return: ArrowUpRight,
  reimbursement: RotateCcw,
};
const shortStatusLabel = {
  Assigned: 'Assigned',
  'In progress': 'In progress',
  'Awaiting hisab': 'Awaiting hisab',
  'Partially settled': 'Partial',
  'Submitted · awaiting verification': 'Submitted',
  Settled: 'Settled',
};

function Field({ label, children }) {
  return <label className="field"><span>{label}</span>{children}</label>;
}
function localDayDate(startDate, day) {
  if (!startDate) return '';
  const [year, month, date] = startDate.split('-').map(Number);
  const value = new Date(year, month - 1, date);
  if (Number.isNaN(value.getTime())) return '';
  value.setDate(value.getDate() + day - 1);
  const pad = (v) => String(v).padStart(2, '0');
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
}
function Status({ duty }) {
  const value = khidmatStatus(duty);
  const cls = value === 'Settled' ? 'done' : value.includes('Partially') || value === 'Awaiting hisab' ? 'pending' : 'active';
  return <span className={`kh-status ${cls}`}>{value}</span>;
}
function WorkflowStepper({ duty }) {
  const hasTx = (duty?.transactions || []).some((item) => item.status !== 'void');
  const closed = duty?.settlement?.status === 'settled';
  const stepIndex = closed ? 4 : duty?.submittedAt ? 3 : duty?.completedAt ? 2 : hasTx ? 2 : 1;
  const thirdLabel = duty?.completedAt && !duty?.submittedAt ? 'Awaiting' : 'Submitted';
  const steps = ['Assigned', 'In progress', thirdLabel, 'Settled'];
  return (
    <ol className="kh-stepper" aria-label="Khidmat duty progress">
      {steps.map((label, index) => {
        const position = index + 1;
        const state = closed || position < stepIndex ? 'done' : position === stepIndex ? 'current' : 'upcoming';
        return (
          <li key={label} className={state}>
            <i aria-hidden="true">{state === 'done' ? '✓' : position}</i>
            <span>{label}</span>
          </li>
        );
      })}
    </ol>
  );
}

function SathiBreakdown({ duty }) {
  const rows = useMemo(() => getKhidmatSathiBreakdown(duty), [duty]);
  const hasActivity = rows.some((r) => r.advanceGiven > 0 || r.spentFromAdvance > 0 || r.spentPersonally > 0 || r.returned > 0 || r.reimbursed > 0);
  if (!hasActivity) return null;
  return (
    <div className="kh-sathi-breakdown">
      <div className="kh-breakdown-head">Per-Sathi summary</div>
      <div className="kh-breakdown-grid">
        {rows.map((row) => (
          <div className="kh-breakdown-item" key={row.name}>
            <b>{row.name}</b>
            <small>
              Adv {money(row.advanceGiven)} · Shared {money(row.spentFromAdvance)} · Personal {money(row.spentPersonally)}
              {row.personalDue > 0.009 ? ` (Due ${money(row.personalDue)})` : ''}
            </small>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function KhidmatModule({ duties = [], onSave, startDate = '', onOpenSettings = null }) {
  const [selectedDay, setSelectedDay] = useState(() => getJourneyDayForDate(startDate, localDateString()));
  const [activeDutyId, setActiveDutyId] = useState('');
  const [modal, setModal] = useState('');
  const [confirmState, setConfirmState] = useState(null);
  const [reasonInput, setReasonInput] = useState('');
  const [verifiedByInput, setVerifiedByInput] = useState('Ameer');
  const [settleNotes, setSettleNotes] = useState('');
  const [form, setForm] = useState({});
  const [receiptFile, setReceiptFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [receiptPreview, setReceiptPreview] = useState(null);
  const [historyScope, setHistoryScope] = useState('all');
  const [historyQuery, setHistoryQuery] = useState('');
  const [expandedHistoryId, setExpandedHistoryId] = useState('');

  const { activeDuties, settledDuties: daySettledDuties } = useMemo(
    () => splitKhidmatDutiesForDay(duties, selectedDay),
    [duties, selectedDay],
  );
  const duty = activeDuties.find((item) => item.id === activeDutyId) || activeDuties[0] || null;
  const allSettledDuties = useMemo(
    () => duties
      .filter((item) => item.settlement?.status === 'settled')
      .sort((a, b) => String(b.settlement?.verifiedAt || b.createdAt || '').localeCompare(String(a.settlement?.verifiedAt || a.createdAt || ''))),
    [duties],
  );
  const summary = useMemo(() => getKhidmatSummary(duties), [duties]);
  const balance = useMemo(() => getKhidmatBalance(duty), [duty]);
  const allTransactions = duty?.transactions || [];
  const activeTransactionCount = allTransactions.filter((item) => item.status !== 'void').length;
  const scheduledDate = localDayDate(startDate, selectedDay);
  const formattedDutyDate = formatDisplayDate(duty?.dutyDate) || duty?.dutyDate || '';

  const filteredHistory = useMemo(() => {
    const source = historyScope === 'day' ? daySettledDuties : allSettledDuties;
    const q = historyQuery.trim().toLocaleLowerCase();
    if (!q) return source;
    return source.filter((item) => {
      const hay = [
        `day ${item.dayNumber}`,
        item.label || '',
        item.dutyDate || '',
        ...(item.sathis || []),
        ...(item.transactions || []).map((t) => t.description || ''),
      ].join(' ').toLocaleLowerCase();
      return hay.includes(q);
    });
  }, [historyScope, historyQuery, daySettledDuties, allSettledDuties]);

  const ping = (text) => {
    setMessage(text);
    window.clearTimeout(ping.timer);
    ping.timer = window.setTimeout(() => setMessage(''), 3200);
  };

  const updateDutyById = (targetId, nextDuty) => {
    const exists = duties.some((item) => item.id === targetId);
    const next = exists
      ? duties.map((item) => item.id === targetId ? nextDuty : item)
      : [...duties, nextDuty];
    try {
      const result = onSave(next);
      return result !== false;
    } catch {
      ping('Could not save on this device. Export a backup and check storage space.');
      return false;
    }
  };

  const openAssign = (editingDuty = null) => {
    const suggestedRound = daySettledDuties.length + activeDuties.length + 1;
    setForm({
      editingId: editingDuty?.id || null,
      label: editingDuty?.label || (suggestedRound > 1 ? `Shift ${suggestedRound}` : ''),
      sathis: editingDuty?.sathis?.length
        ? editingDuty.sathis.map((name) => ({ name, advance: '0' }))
        : [{ name: '', advance: '0' }, { name: '', advance: '0' }],
      dutyDate: editingDuty?.dutyDate || scheduledDate || localDateString(),
    });
    setModal('assign');
  };

  const openTransaction = (type) => {
    if (!duty) return ping('Assign the Khidmat Sathis first.');
    setReceiptFile(null);
    setForm({
      amount: '',
      description: type === 'advance' ? 'Advance issued' :
        type === 'return' ? 'Cash returned' :
        type === 'reimbursement' ? 'Personal expense reimbursed' : '',
      category: categories[0],
      expenseSource: 'advance',
      paidBy: type === 'expense' ? duty.sathis[0] : type === 'return' ? duty.sathis[0] : 'Coordinator',
      counterparty: type === 'advance' ? duty.sathis[0] : type === 'reimbursement' ? duty.sathis[0] : 'Coordinator',
      recordedBy: 'Coordinator',
      paymentMethod: 'Cash',
      occurredAt: dutyDateTimeDefault(duty.dutyDate),
      timezone: getLocalTimezone(),
      notes: '',
    });
    setModal(type);
  };

  const updateTransaction = async () => {
    if (!duty) return;
    setBusy(true);
    let receipt = null;
    try {
      receipt = receiptFile ? await saveKhidmatReceipt(receiptFile) : null;
      const nextDuty = recordKhidmatTransaction(duty, {
        ...form,
        type: modal,
        receiptId: receipt?.id || null,
        receiptName: receipt?.name || null,
        receiptType: receipt?.type || null,
        receiptSize: receipt?.size || null,
      });
      if (!updateDutyById(duty.id, nextDuty)) {
        if (receipt?.id) await deleteKhidmatReceipt(receipt.id);
        return;
      }
      setModal('');
      ping(`${typeLabels[modal]} recorded.`);
    } catch (error) {
      if (receipt?.id) await deleteKhidmatReceipt(receipt.id).catch(() => {});
      ping(error.message || 'Could not save this transaction.');
    } finally {
      setBusy(false);
    }
  };

  const previewReceipt = async (transaction) => {
    try {
      const blob = await getKhidmatReceipt(transaction.receiptId);
      const url = URL.createObjectURL(blob);
      setReceiptPreview({ url, name: transaction.receiptName || 'Khidmat receipt' });
    } catch (error) {
      ping(error.message || 'Could not open the receipt.');
    }
  };
  const closeReceiptPreview = () => {
    if (receiptPreview?.url) URL.revokeObjectURL(receiptPreview.url);
    setReceiptPreview(null);
  };

  const copySummary = async (targetDuty) => {
    const text = formatKhidmatSummaryText(targetDuty);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        ping('Hisab summary copied. Paste in WhatsApp.');
      } else {
        ping('Copy is not supported on this browser.');
      }
    } catch {
      ping('Could not copy summary.');
    }
  };

  const assign = () => {
    try {
      const editingDuty = form.editingId ? duties.find((item) => item.id === form.editingId) : null;
      if (editingDuty?.settlement?.status === 'settled') throw new Error('A settled duty cannot be reassigned.');
      const sathis = (form.sathis || []).map((item) => ({
        name: String(item.name || '').trim(),
        advance: Number(item.advance || 0),
      }));
      if (sathis.length < 2) throw new Error('At least two Khidmat Sathis are required.');
      if (sathis.some((item) => !item.name)) throw new Error('Enter the name of every assigned Sathi.');
      if (sathis.some((item) => !Number.isFinite(item.advance) || item.advance < 0)) throw new Error('Enter a valid non-negative advance for each Sathi.');
      if (new Set(sathis.map((item) => item.name.toLocaleLowerCase())).size !== sathis.length) throw new Error('Each Sathi must have a different name.');
      if (editingDuty && editingDuty.transactions.length && (
        sathis.length !== editingDuty.sathis.length ||
        sathis.some((item, index) => item.name !== editingDuty.sathis[index])
      )) throw new Error('Sathi assignments cannot be changed after transactions begin. Keep the audit history intact.');
      const next = createKhidmatDuty({
        dayNumber: selectedDay,
        dutyDate: form.dutyDate,
        label: form.label,
        sathis: sathis.map((item) => item.name),
        id: editingDuty?.id,
        createdAt: editingDuty?.createdAt,
      });
      if (editingDuty) {
        next.transactions = editingDuty.transactions;
        next.completedAt = editingDuty.completedAt;
        next.submittedAt = editingDuty.submittedAt;
        next.settlement = editingDuty.settlement;
        next.status = editingDuty.status;
        next.reopenHistory = editingDuty.reopenHistory;
      }
      let recordedAdvances = 0;
      if (!editingDuty?.transactions?.length) {
        const issuedAt = dutyDateTimeDefault(next.dutyDate);
        sathis.forEach((item) => {
          if (item.advance > 0) {
            const transaction = recordKhidmatTransaction(next, {
              type: 'advance',
              amount: item.advance,
              description: `Initial advance · ${item.name}`,
              paidBy: 'Coordinator',
              counterparty: item.name,
              recordedBy: 'Coordinator',
              paymentMethod: 'Cash',
              occurredAt: issuedAt,
              timezone: getLocalTimezone(),
            });
            next.transactions = transaction.transactions;
            next.status = transaction.status;
            recordedAdvances += 1;
          }
        });
      }
      if (!updateDutyById(next.id, next)) return;
      setActiveDutyId(next.id);
      setModal('');
      ping(
        recordedAdvances > 0
          ? 'Khidmat Sathis assigned and initial advances recorded.'
          : editingDuty
            ? 'Khidmat assignment updated.'
            : 'New Khidmat duty assigned.',
      );
    } catch (error) {
      ping(error.message || 'Could not assign Sathis.');
    }
  };

  const applyAction = (targetDuty, fn, success) => {
    try {
      const next = fn(targetDuty);
      if (!updateDutyById(targetDuty.id, next)) return false;
      ping(success);
      return true;
    } catch (error) {
      ping(error.message || 'Action could not be completed.');
      return false;
    }
  };

  const openConfirm = (type, targetDuty, extra = {}) => {
    setReasonInput('');
    setVerifiedByInput('Ameer');
    setSettleNotes('');
    setConfirmState({ type, dutyId: targetDuty.id, ...extra });
  };

  const runConfirmedAction = () => {
    if (!confirmState) return;
    const target = duties.find((item) => item.id === confirmState.dutyId);
    if (!target) {
      setConfirmState(null);
      return;
    }
    let ok = false;
    if (confirmState.type === 'complete') {
      ok = applyAction(target, (item) => markKhidmatCompleted(item), 'Duty marked complete. Awaiting hisab.');
    } else if (confirmState.type === 'settle') {
      ok = applyAction(
        target,
        (item) => settleKhidmatDuty(item, { verifiedBy: verifiedByInput, notes: settleNotes }),
        'Duty settled & moved to History. You can assign a new Khidmat now.',
      );
      if (ok) {
        setActiveDutyId('');
        setExpandedHistoryId(target.id);
      }
    } else if (confirmState.type === 'reopen') {
      ok = applyAction(
        target,
        (item) => reopenKhidmatDuty(item, { reason: reasonInput }),
        'Duty reopened and moved back to active.',
      );
      if (ok) {
        setSelectedDay(target.dayNumber);
        setActiveDutyId(target.id);
        setExpandedHistoryId('');
      }
    } else if (confirmState.type === 'delete') {
      if (!canDeleteKhidmatDuty(target)) {
        ping('Only an open duty with zero transactions can be deleted.');
      } else if (onSave(duties.filter((item) => item.id !== target.id)) !== false) {
        if (activeDutyId === target.id) setActiveDutyId('');
        ping('Empty Khidmat duty removed.');
        ok = true;
      }
    } else if (confirmState.type === 'voidTx') {
      ok = applyAction(
        target,
        (item) => voidKhidmatTransaction(item, confirmState.txId, { reason: reasonInput }),
        'Transaction voided.',
      );
    }
    if (ok) {
      setConfirmState(null);
      setReasonInput('');
    }
  };

  const openDays = Array.from({ length: 40 }, (_, index) => index + 1);
  const lastReopen = duty?.reopenHistory?.[duty.reopenHistory.length - 1] || null;
  const confirmTarget = confirmState ? duties.find((item) => item.id === confirmState.dutyId) : null;
  const confirmMeta = confirmState && confirmTarget ? {
    complete: {
      title: 'Mark duty complete?',
      body: activeTransactionCount === 0
        ? 'No advances or expenses have been recorded yet. Marking this duty complete will block new advances until it is reopened.'
        : 'Marking this duty complete prevents new advances until reopened. Expenses, returns, and reimbursements can still be recorded.',
      cta: 'Mark complete',
      danger: false,
    },
    settle: {
      title: 'Verify & settle duty?',
      body: activeTransactionCount === 0
        ? 'No transactions were recorded on this duty. Confirming will move this ₹0 duty to History and let you assign a new Khidmat.'
        : 'Settling moves this duty to History and clears the slot to assign a new Khidmat.',
      cta: 'Verify & settle',
      danger: false,
    },
    reopen: {
      title: 'Reopen this duty?',
      body: 'Reopening moves this duty back from History to active so missed entries can be added or voided. Reopen history is preserved.',
      cta: 'Reopen duty',
      danger: false,
    },
    delete: {
      title: 'Delete empty duty?',
      body: `Remove the assignment for ${confirmTarget.sathis.join(', ')}? This cannot be undone.`,
      cta: 'Delete duty',
      danger: true,
    },
    voidTx: {
      title: 'Void transaction?',
      body: `Void "${confirmState.txLabel || 'this transaction'}" (${money(confirmState.txAmount || 0)})? It will remain visible as Void for audit but will be excluded from balances.`,
      cta: 'Void entry',
      danger: true,
    },
  }[confirmState.type] : null;

  const dayOptionLabel = (number) => {
    const { activeDuties: dayActive, settledDuties: daySettled } = splitKhidmatDutiesForDay(duties, number);
    const parts = [`Day ${String(number).padStart(2, '0')}`];
    if (dayActive.length) {
      parts.push(shortStatusLabel[khidmatStatus(dayActive[0])] || khidmatStatus(dayActive[0]));
    }
    if (daySettled.length) {
      parts.push(`${daySettled.length} settled`);
    }
    return parts.join(' · ');
  };

  return <section className="khidmat-page">
    <div className="page">
      <label>JAMATH JOURNEY · KHIDMAT</label>
      <h1>Khidmat Hisab</h1>
      <p>Assign duties, track shared cash, void mistakes safely, and archive settled hisab into History.</p>
    </div>

    {summary.totalDuties > 0 && (
      <div className="kh-overview-strip">
        <div><small>Active</small><b>{summary.activeDuties}</b></div>
        <div><small>Settled</small><b>{summary.settledDuties}</b></div>
        <div><small>Cash pending</small><b className={summary.totalCashPending > 0.009 ? 'text-warning' : 'text-success'}>{money(summary.totalCashPending)}</b></div>
        <div><small>Reimb. due</small><b className={summary.totalReimbursementDue > 0.009 ? 'text-warning' : ''}>{money(summary.totalReimbursementDue)}</b></div>
      </div>
    )}

    <div className="khidmat-toolbar">
      <Field label="Select journey day">
        <div className="kh-day-stepper">
          <button type="button" className="kh-step-btn" aria-label="Previous day" disabled={selectedDay <= 1} onClick={() => { setSelectedDay((d) => Math.max(1, d - 1)); setActiveDutyId(''); }}>
            <ChevronLeft size={16}/>
          </button>
          <select value={selectedDay} onChange={(event) => { setSelectedDay(Number(event.target.value)); setActiveDutyId(''); }}>
            {openDays.map((number) => <option key={number} value={number}>{dayOptionLabel(number)}</option>)}
          </select>
          <button type="button" className="kh-step-btn" aria-label="Next day" disabled={selectedDay >= 40} onClick={() => { setSelectedDay((d) => Math.min(40, d + 1)); setActiveDutyId(''); }}>
            <ChevronRight size={16}/>
          </button>
        </div>
      </Field>
      <div className="khidmat-toolbar-date">
        {scheduledDate ? (
          <span>{formatDisplayDate(scheduledDate)}</span>
        ) : (
          <div className="kh-date-unset">
            {formattedDutyDate ? <span>Duty: {formattedDutyDate}</span> : <span>Start date not set</span>}
            {onOpenSettings && <button type="button" className="kh-date-link" onClick={onOpenSettings}>Set start date</button>}
          </div>
        )}
      </div>
    </div>

    {activeDuties.length > 1 && (
      <div className="kh-active-switcher">
        {activeDuties.map((item, idx) => (
          <button
            key={item.id}
            type="button"
            className={item.id === duty?.id ? 'active' : ''}
            onClick={() => setActiveDutyId(item.id)}
          >
            {item.label || `Duty ${idx + 1}`} · {item.sathis[0]}
          </button>
        ))}
      </div>
    )}

    {!duty ? (
      <section className="panel kh-empty">
        <div className="kh-empty-icon"><Users size={24}/></div>
        {daySettledDuties.length > 0 && (
          <span className="kh-settled-chip">
            <CheckCircle2 size={13}/> {daySettledDuties.length} settled {daySettledDuties.length === 1 ? 'duty' : 'duties'} moved to History
          </span>
        )}
        <h2>{daySettledDuties.length > 0 ? 'Assign new Khidmat' : "Assign today's Khidmat Sathis"}</h2>
        <p>
          {daySettledDuties.length > 0
            ? `Previous Day ${String(selectedDay).padStart(2, '0')} Khidmat is settled and archived below. Assign a fresh team for the next shift or round.`
            : `Assign at least two Sathis for Day ${String(selectedDay).padStart(2, '0')}. Add more Sathis, an optional shift name, and initial advances.`}
        </p>
        <button className="primary" onClick={() => openAssign(null)}><Plus size={16}/> {daySettledDuties.length > 0 ? 'Assign new Khidmat' : 'Assign Sathis'}</button>
      </section>
    ) : (
      <>
        <section className="panel kh-duty-card">
          <div className="kh-duty-heading">
            <div className="kh-duty-title">
              <label>DAY {String(selectedDay).padStart(2, '0')} · {duty.label ? duty.label.toUpperCase() : 'SHARED DUTY'}</label>
              <h2>{duty.sathis.join(' · ')}</h2>
              <small>{formattedDutyDate}</small>
            </div>
            <div className="kh-heading-side">
              <Status duty={duty}/>
              <button type="button" className="kh-icon-action" title="Copy summary" aria-label="Copy summary" onClick={() => copySummary(duty)}><Copy size={15}/></button>
            </div>
          </div>
          <WorkflowStepper duty={duty}/>
          <div className="kh-stats">
            <div><small>Total given</small><b>{money(balance.given)}</b></div>
            <div><small>Total used</small><b>{money(balance.used)}</b></div>
            <div><small>Returned</small><b>{money(balance.returned)}</b></div>
            <div>
              <small>Cash outstanding</small>
              <b className={balance.cashWithSathis > 0.009 ? 'text-warning' : 'text-success'}>{money(balance.cashWithSathis)}</b>
            </div>
          </div>
          {balance.reimbursementDue > 0.009 && <div className="kh-reimbursement"><span>Personal expenses awaiting reimbursement</span><b>{money(balance.reimbursementDue)}</b></div>}
          <SathiBreakdown duty={duty}/>
          <div className="kh-actions">
            <button className="kh-action give" disabled={Boolean(duty.completedAt)} onClick={() => openTransaction('advance')}><HandCoins/><span>Give advance</span><small>{duty.completedAt ? 'Duty completed' : 'Initial or additional'}</small></button>
            <button className="kh-action use" onClick={() => openTransaction('expense')}><ReceiptIndianRupee/><span>Record used</span><small>Purchase and receipt</small></button>
            <button className="kh-action return" disabled={balance.cashWithSathis <= 0.009} onClick={() => openTransaction('return')}><ArrowUpRight/><span>Record return</span><small>{balance.cashWithSathis > 0.009 ? 'Cash received back' : 'No cash pending'}</small></button>
            <button className="kh-action reimburse" disabled={balance.reimbursementDue <= 0.009} onClick={() => openTransaction('reimbursement')}><RotateCcw/><span>Reimburse</span><small>{balance.reimbursementDue > 0.009 ? 'Personal spending' : 'None due'}</small></button>
          </div>
          <div className="kh-flow-actions">
            {!duty.completedAt && <button className="secondary" onClick={() => openConfirm('complete', duty)}>Duty completed · Await hisab</button>}
            {duty.completedAt && !duty.submittedAt && <button className="secondary" onClick={() => applyAction(duty, (item) => submitKhidmatHisab(item), 'Hisab submission recorded.')}>Sathis submitted hisab</button>}
            {duty.submittedAt && <button className="primary" disabled={balance.cashWithSathis > 0.009 || balance.reimbursementDue > 0.009} onClick={() => openConfirm('settle', duty)}><ShieldCheck/> Verify & settle duty</button>}
            {duty.completedAt && <button className="link kh-reopen-link" onClick={() => openConfirm('reopen', duty)}>Reopen duty</button>}
            {!duty.transactions.length && !duty.completedAt && (
              <div className="kh-inline-links">
                <button className="link" onClick={() => openAssign(duty)}>Edit Sathis</button>
                <button className="link kh-danger-link" onClick={() => openConfirm('delete', duty)}><Trash2 size={13}/> Delete</button>
              </div>
            )}
          </div>
          <div className="kh-secondary-bar">
            <button type="button" className="link kh-new-shift-btn" onClick={() => openAssign(null)}><Plus size={14}/> Assign another Khidmat for Day {String(selectedDay).padStart(2, '0')}</button>
          </div>
          {lastReopen && (
            <small className="kh-reopen-note">
              Last reopened {formatDisplayDateTime(lastReopen.at, lastReopen.timezone)}{lastReopen.reason ? ` · "${lastReopen.reason}"` : ''}
            </small>
          )}
        </section>

        <section className="panel kh-history">
          <div className="panelTitle"><div><b>Active transactions</b><small>Advances, purchases, returns and reimbursements</small></div><span>{activeTransactionCount} active{allTransactions.length > activeTransactionCount ? ` · ${allTransactions.length - activeTransactionCount} void` : ''}</span></div>
          {!allTransactions.length ? <div className="empty"><ReceiptIndianRupee/><p>No Khidmat transactions recorded yet.</p></div> :
            [...allTransactions].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)).map((transaction) => {
              const Icon = iconFor[transaction.type] || Clock3;
              const isVoid = transaction.status === 'void';
              const amountPrefix = isVoid ? '' : (transaction.type === 'advance' || transaction.type === 'reimbursement' ? '+' : '−');
              return <div className={`kh-transaction ${isVoid ? 'is-void' : ''}`} key={transaction.id}>
                <i className={transaction.type}><Icon size={17}/></i>
                <div className="kh-transaction-copy">
                  <b>{transaction.description}{isVoid && <span className="kh-void-tag">Void</span>}</b>
                  <small>{typeLabels[transaction.type]} · {formatKhidmatDateTime(transaction)} · {transaction.paidBy || duty.sathis.join(' & ')}</small>
                  {transaction.type === 'expense' && <small>{transaction.category} · {transaction.expenseSource === 'advance' ? 'Shared advance' : 'Personal money'}</small>}
                  {transaction.counterparty && <small>Counterparty: {transaction.counterparty}</small>}
                  {transaction.notes && <small>Note: {transaction.notes}</small>}
                  {isVoid && <small className="kh-void-note">Voided {formatDisplayDateTime(transaction.voidedAt, transaction.voidTimezone)}{transaction.voidReason ? ` · "${transaction.voidReason}"` : ''}</small>}
                  <div className="kh-tx-actions">
                    {transaction.receiptId && <button type="button" className="kh-receipt-link" onClick={() => previewReceipt(transaction)}><ImagePlus size={13}/> Receipt</button>}
                    {!isVoid && <button type="button" className="kh-void-btn" onClick={() => openConfirm('voidTx', duty, { txId: transaction.id, txLabel: transaction.description, txAmount: transaction.amount })}><Ban size={12}/> Void</button>}
                  </div>
                  <small className="kh-recorded-time">Recorded on device: {formatKhidmatDateTime({ occurredAt: transaction.recordedAt, timezone: transaction.recordedTimezone })}</small>
                </div>
                <strong>{amountPrefix}{money(transaction.amount)}</strong>
              </div>;
            })}
        </section>
      </>
    )}

    {allSettledDuties.length > 0 && (
      <section className="panel kh-settled-history">
        <div className="panelTitle">
          <div>
            <b className="kh-history-heading"><History size={16}/> Settled Khidmat History</b>
            <small>Completed & verified duties archived safely</small>
          </div>
          <span>{allSettledDuties.length} settled</span>
        </div>
        <div className="kh-history-controls">
          <div className="kh-segmented" role="tablist">
            <button type="button" role="tab" aria-selected={historyScope === 'day'} className={historyScope === 'day' ? 'active' : ''} onClick={() => setHistoryScope('day')}>
              Day {String(selectedDay).padStart(2, '0')} ({daySettledDuties.length})
            </button>
            <button type="button" role="tab" aria-selected={historyScope === 'all'} className={historyScope === 'all' ? 'active' : ''} onClick={() => setHistoryScope('all')}>
              All days ({allSettledDuties.length})
            </button>
          </div>
          <div className="search kh-history-search">
            <Search size={15}/>
            <input placeholder="Search Sathi, shift, or item" value={historyQuery} onChange={(event) => setHistoryQuery(event.target.value)}/>
          </div>
        </div>
        {!filteredHistory.length ? (
          <div className="empty"><History/><p>No settled Khidmat duties match this filter.</p></div>
        ) : (
          <div className="kh-history-list">
            {filteredHistory.map((item) => {
              const b = getKhidmatBalance(item);
              const expanded = expandedHistoryId === item.id;
              const txList = [...(item.transactions || [])].sort((a, z) => z.occurredAt.localeCompare(a.occurredAt));
              return (
                <article className="kh-archive-card" key={item.id}>
                  <button type="button" className="kh-archive-summary" aria-expanded={expanded} onClick={() => setExpandedHistoryId(expanded ? '' : item.id)}>
                    <div>
                      <small>DAY {String(item.dayNumber).padStart(2, '0')}{item.label ? ` · ${item.label.toUpperCase()}` : ''} · {formatDisplayDate(item.dutyDate) || item.dutyDate}</small>
                      <b>{item.sathis.join(' · ')}</b>
                      <span>Given {money(b.given)} · Used {money(b.used)} · Returned {money(b.returned)}</span>
                    </div>
                    <div className="kh-archive-side">
                      <span className="kh-status done">Settled</span>
                      {expanded ? <ChevronUp size={16}/> : <ChevronDown size={16}/>}
                    </div>
                  </button>
                  {expanded && (
                    <div className="kh-archive-body">
                      <div className="kh-settled">
                        <CheckCircle2 size={15}/>
                        Verified by {item.settlement?.verifiedBy || 'Ameer'} · {formatDisplayDateTime(item.settlement?.verifiedAt, item.settlement?.timezone)}
                      </div>
                      {item.settlement?.notes && <small className="kh-archive-note">Note: {item.settlement.notes}</small>}
                      <SathiBreakdown duty={item}/>
                      <div className="kh-archive-tx">
                        {!txList.length ? (
                          <small className="kh-muted">No transactions recorded (settled at ₹0).</small>
                        ) : txList.map((tx) => {
                          const isVoid = tx.status === 'void';
                          return (
                            <div className={`kh-archive-tx-row ${isVoid ? 'is-void' : ''}`} key={tx.id}>
                              <div>
                                <b>{tx.description}{isVoid && <span className="kh-void-tag">Void</span>}</b>
                                <small>{typeLabels[tx.type]} · {formatKhidmatDateTime(tx)}{tx.paidBy ? ` · ${tx.paidBy}` : ''}</small>
                                {tx.receiptId && <button type="button" className="kh-receipt-link" onClick={() => previewReceipt(tx)}><ImagePlus size={12}/> View receipt</button>}
                              </div>
                              <strong>{money(tx.amount)}</strong>
                            </div>
                          );
                        })}
                      </div>
                      <div className="kh-archive-actions">
                        <button type="button" className="secondary" onClick={() => copySummary(item)}><Copy size={14}/> Copy summary</button>
                        <button type="button" className="secondary" onClick={() => openConfirm('reopen', item)}><RotateCcw size={14}/> Reopen duty</button>
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
    )}

    {modal && <div className="overlay" onMouseDown={(event) => event.target === event.currentTarget && setModal('')}>
      <section className="modal kh-modal">
        <header><div><small>JAMATH HISAB · DAY {String(selectedDay).padStart(2, '0')}</small><h2>{modal === 'assign' ? (form.editingId ? 'Edit Khidmat Sathis' : 'Assign Khidmat Sathis') : typeTitles[modal]}</h2></div><button className="icon" aria-label="Close" onClick={() => setModal('')}><X/></button></header>
        {modal === 'assign' ? <div className="formgrid">
          <div className="kh-span-full">
            <Field label="Shift / duty label (optional)">
              <input value={form.label || ''} onChange={(event) => setForm({ ...form, label: event.target.value })} placeholder="e.g. Morning, Lunch, Dinner"/>
            </Field>
            <div className="kh-chips">
              {shiftPresets.map((preset) => (
                <button type="button" key={preset} className={form.label === preset ? 'active' : ''} onClick={() => setForm({ ...form, label: preset })}>{preset}</button>
              ))}
            </div>
          </div>
          {(form.sathis || []).map((sathi, index) => <div className="kh-sathi-assignment kh-span-full" key={index}>
            <div className="kh-sathi-row">
              <Field label={`Khidmat Sathi ${index + 1}`}><input value={sathi.name} onChange={(event) => setForm({ ...form, sathis: form.sathis.map((item, i) => i === index ? { ...item, name: event.target.value } : item) })} placeholder="Enter Sathi name"/></Field>
              <Field label="Initial advance (₹)"><input type="number" min="0" step="0.01" inputMode="decimal" value={sathi.advance} onChange={(event) => setForm({ ...form, sathis: form.sathis.map((item, i) => i === index ? { ...item, advance: event.target.value } : item) })} placeholder="0"/></Field>
            </div>
            {index >= 2 && <button type="button" className="link" onClick={() => setForm({ ...form, sathis: form.sathis.filter((_, i) => i !== index) })}>Remove Sathi</button>}
          </div>)}
          <div className="kh-span-full kh-assign-row-actions">
            <button type="button" className="secondary" onClick={() => setForm({ ...form, sathis: [...(form.sathis || []), { name: '', advance: '0' }] })}><Plus size={16}/> Add another Sathi</button>
            <Field label="Khidmat duty date"><input type="date" value={form.dutyDate || ''} onChange={(event) => setForm({ ...form, dutyDate: event.target.value })}/></Field>
          </div>
        </div> : <div className="formgrid">
          <div className="kh-span-full">
            <Field label="Amount (₹)"><input type="number" min="0.01" step="0.01" inputMode="decimal" value={form.amount || ''} onChange={(event) => setForm({ ...form, amount: event.target.value })}/></Field>
            {modal === 'return' && balance.cashWithSathis > 0.009 && (
              <div className="kh-chips"><button type="button" onClick={() => setForm({ ...form, amount: String(Math.round(balance.cashWithSathis * 100) / 100) })}>Return full {money(balance.cashWithSathis)}</button></div>
            )}
            {modal === 'reimbursement' && balance.reimbursementDue > 0.009 && (
              <div className="kh-chips"><button type="button" onClick={() => setForm({ ...form, amount: String(Math.round(balance.reimbursementDue * 100) / 100) })}>Reimburse full {money(balance.reimbursementDue)}</button></div>
            )}
          </div>
          <Field label="Transaction date & time (phone time)"><input type="datetime-local" value={form.occurredAt || ''} onChange={(event) => setForm({ ...form, occurredAt: event.target.value })}/></Field>
          {modal === 'expense' && <>
            <Field label="What was purchased?"><input value={form.description || ''} onChange={(event) => setForm({ ...form, description: event.target.value })} placeholder="e.g. Vegetables and rice"/></Field>
            <Field label="Category"><select value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })}>{categories.map((category) => <option key={category}>{category}</option>)}</select></Field>
            <Field label="Paid by"><select value={form.paidBy} onChange={(event) => setForm({ ...form, paidBy: event.target.value })}>{duty.sathis.map((name) => <option key={name}>{name}</option>)}</select></Field>
            <Field label="Paid using"><select value={form.expenseSource} onChange={(event) => setForm({ ...form, expenseSource: event.target.value })}><option value="advance">Shared Khidmat cash</option><option value="personal">Personal money</option></select></Field>
          </>}
          {modal === 'advance' && <>
            <Field label="Received by Sathi"><select value={form.counterparty || duty.sathis[0]} onChange={(event) => setForm({ ...form, counterparty: event.target.value })}>{duty.sathis.map((name) => <option key={name}>{name}</option>)}<option value={duty.sathis.join(' & ')}>Shared ({duty.sathis.join(' & ')})</option></select></Field>
            <Field label="Given by"><input value={form.paidBy || ''} onChange={(event) => setForm({ ...form, paidBy: event.target.value })}/></Field>
          </>}
          {modal === 'return' && <>
            <Field label="Returned by">
              <input list="kh-return-sathis" value={form.paidBy || ''} onChange={(event) => setForm({ ...form, paidBy: event.target.value })}/>
              <datalist id="kh-return-sathis">{duty.sathis.map((name) => <option key={name} value={name}/>)}</datalist>
            </Field>
          </>}
          {modal === 'reimbursement' && <>
            <Field label="Paid by"><input value={form.paidBy || ''} onChange={(event) => setForm({ ...form, paidBy: event.target.value })}/></Field>
            <Field label="Received by"><select value={form.counterparty || duty.sathis[0]} onChange={(event) => setForm({ ...form, counterparty: event.target.value })}>{duty.sathis.map((name) => <option key={name}>{name}</option>)}</select></Field>
          </>}
          <Field label="Payment method"><select value={form.paymentMethod} onChange={(event) => setForm({ ...form, paymentMethod: event.target.value })}>{methodOptions.map((method) => <option key={method}>{method}</option>)}</select></Field>
          {(modal === 'advance' || modal === 'return') && <Field label="Description (optional)"><input value={form.description || ''} onChange={(event) => setForm({ ...form, description: event.target.value })}/></Field>}
          {modal === 'expense' && (
            <Field label="Receipt photo (optional)">
              <input type="file" accept="image/*" capture="environment" onChange={(event) => setReceiptFile(event.target.files?.[0] || null)}/>
              <small className="kh-file-note">
                <Camera size={13}/> {receiptFile ? `${receiptFile.name}` : 'JPG, PNG or WebP · max 3 MB'}
                {receiptFile && <button type="button" className="kh-date-link" onClick={() => setReceiptFile(null)}>Clear</button>}
              </small>
            </Field>
          )}
          <Field label="Notes (optional)"><input value={form.notes || ''} onChange={(event) => setForm({ ...form, notes: event.target.value })}/></Field>
        </div>}
        <div className="modalActions">
          <button className="secondary" onClick={() => setModal('')}>Cancel</button>
          <button className="primary" disabled={busy} onClick={modal === 'assign' ? assign : updateTransaction}>{busy ? 'Saving…' : modal === 'assign' ? (form.editingId ? 'Save changes' : 'Save assignment') : 'Record transaction'}</button>
        </div>
      </section>
    </div>}

    {confirmMeta && <div className="overlay" onMouseDown={(event) => event.target === event.currentTarget && setConfirmState(null)}>
      <section className="modal kh-modal">
        <header><div><small>DAY {String(confirmTarget?.dayNumber || selectedDay).padStart(2, '0')} · CONFIRM</small><h2>{confirmMeta.title}</h2></div><button className="icon" aria-label="Close" onClick={() => setConfirmState(null)}><X/></button></header>
        <p className="kh-confirm-copy">{confirmMeta.body}</p>
        {confirmState.type === 'settle' && (
          <>
            <Field label="Verified by">
              <input value={verifiedByInput} onChange={(event) => setVerifiedByInput(event.target.value)} placeholder="e.g. Ameer / Treasurer"/>
            </Field>
            <Field label="Settlement note (optional)">
              <input value={settleNotes} onChange={(event) => setSettleNotes(event.target.value)} placeholder="e.g. Cash counted and receipts checked"/>
            </Field>
          </>
        )}
        {(confirmState.type === 'reopen' || confirmState.type === 'voidTx') && (
          <Field label={confirmState.type === 'voidTx' ? 'Reason for voiding (optional)' : 'Reason for reopening (optional)'}>
            <input value={reasonInput} onChange={(event) => setReasonInput(event.target.value)} placeholder={confirmState.type === 'voidTx' ? 'e.g. Wrong amount entered' : 'e.g. Missed evening purchase'}/>
          </Field>
        )}
        <div className="modalActions">
          <button className="secondary" onClick={() => setConfirmState(null)}>Cancel</button>
          <button className={confirmMeta.danger ? 'primary kh-btn-danger' : 'primary'} onClick={runConfirmedAction}>{confirmMeta.cta}</button>
        </div>
      </section>
    </div>}

    {receiptPreview && <div className="overlay kh-receipt-overlay" onMouseDown={(event) => event.target === event.currentTarget && closeReceiptPreview()}><section className="kh-receipt-preview"><header><b>{receiptPreview.name}</b><button className="icon" aria-label="Close receipt preview" onClick={closeReceiptPreview}><X/></button></header><img src={receiptPreview.url} alt={receiptPreview.name}/></section></div>}
    {message && <div className="toast">{message}</div>}
  </section>;
}
