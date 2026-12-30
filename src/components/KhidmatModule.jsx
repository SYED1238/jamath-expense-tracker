import React, { useMemo, useState } from 'react';
import {
  ArrowDownLeft, ArrowUpRight, Camera, CheckCircle2, ChevronLeft, ChevronRight, Clock3,
  HandCoins, ImagePlus, Lock, Plus, ReceiptIndianRupee, RotateCcw, ShieldCheck, Trash2, Users, X,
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
  getJourneyDayForDate,
  getKhidmatBalance,
  khidmatStatus,
  getLocalTimezone,
  recordKhidmatTransaction,
  markKhidmatCompleted,
  submitKhidmatHisab,
  settleKhidmatDuty,
  reopenKhidmatDuty,
} from '../lib/khidmat';

const categories = ['Food & groceries', 'Vegetables', 'Drinking water', 'Transport', 'Supplies', 'Medical', 'Other'];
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

export default function KhidmatModule({ duties = [], onSave, startDate = '', onOpenSettings = null }) {
  const [selectedDay, setSelectedDay] = useState(() => getJourneyDayForDate(startDate, localDateString()));
  const [modal, setModal] = useState('');
  const [confirmAction, setConfirmAction] = useState(null);
  const [reopenReason, setReopenReason] = useState('');
  const [form, setForm] = useState({});
  const [receiptFile, setReceiptFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [receiptPreview, setReceiptPreview] = useState(null);

  const duty = duties.find((item) => item.dayNumber === selectedDay) || null;
  const dutyByDay = useMemo(
    () => new Map(duties.map((item) => [item.dayNumber, item])),
    [duties],
  );
  const balance = useMemo(() => getKhidmatBalance(duty), [duty]);
  const allTransactions = duty?.transactions || [];
  const activeTransactionCount = allTransactions.filter((item) => item.status !== 'void').length;
  const closed = duty?.settlement?.status === 'settled';
  const scheduledDate = localDayDate(startDate, selectedDay);
  const formattedDutyDate = formatDisplayDate(duty?.dutyDate) || duty?.dutyDate || '';
  const ping = (text) => {
    setMessage(text);
    window.clearTimeout(ping.timer);
    ping.timer = window.setTimeout(() => setMessage(''), 3200);
  };
  const saveDuty = (nextDuty) => {
    const next = duty
      ? duties.map((item) => item.id === duty.id ? nextDuty : item)
      : [...duties, nextDuty];
    try {
      const result = onSave(next);
      return result !== false;
    } catch {
      ping('Could not save on this device. Export a backup and check storage space.');
      return false;
    }
  };
  const openAssign = () => {
    setForm({
      sathis: duty?.sathis?.length
        ? duty.sathis.map((name) => ({ name, advance: '0' }))
        : [{ name: '', advance: '0' }, { name: '', advance: '0' }],
      dutyDate: duty?.dutyDate || scheduledDate || localDateString(),
    });
    setModal('assign');
  };
  const openTransaction = (type) => {
    if (!duty) return ping('Assign the Khidmat Sathis first.');
    if (closed) return ping('This duty is settled and locked.');
    setReceiptFile(null);
    setForm({
      amount: '',
      description: type === 'advance' ? 'Advance issued by Ameer' :
        type === 'return' ? 'Cash returned to Ameer' :
        type === 'reimbursement' ? 'Personal expense reimbursed' : '',
      category: categories[0],
      expenseSource: 'advance',
      paidBy: type === 'expense' ? duty.sathis[0] : type === 'return' ? duty.sathis.join(' & ') : 'Ameer',
      counterparty: type === 'advance' || type === 'reimbursement' ? duty.sathis.join(' & ') : 'Ameer',
      recordedBy: 'Ameer',
      paymentMethod: 'Cash',
      occurredAt: dutyDateTimeDefault(duty.dutyDate),
      timezone: getLocalTimezone(),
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
      if (!saveDuty(nextDuty)) {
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
  const assign = () => {
    try {
      if (duty?.settlement?.status === 'settled') throw new Error('A settled duty cannot be reassigned.');
      const sathis = (form.sathis || []).map((item) => ({
        name: String(item.name || '').trim(),
        advance: Number(item.advance || 0),
      }));
      if (sathis.length < 2) throw new Error('At least two Khidmat Sathis are required.');
      if (sathis.some((item) => !item.name)) throw new Error('Enter the name of every assigned Sathi.');
      if (sathis.some((item) => !Number.isFinite(item.advance) || item.advance < 0)) throw new Error('Enter a valid non-negative advance for each Sathi.');
      if (new Set(sathis.map((item) => item.name.toLocaleLowerCase())).size !== sathis.length) throw new Error('Each Sathi must have a different name.');
      if (duty && duty.transactions.length && (
        sathis.length !== duty.sathis.length ||
        sathis.some((item, index) => item.name !== duty.sathis[index])
      )) throw new Error('Sathi assignments cannot be changed after transactions begin. Keep the audit history intact.');
      const next = createKhidmatDuty({
        dayNumber: selectedDay,
        dutyDate: form.dutyDate,
        sathis: sathis.map((item) => item.name),
        id: duty?.id,
        createdAt: duty?.createdAt,
      });
      if (duty) {
        next.transactions = duty.transactions;
        next.completedAt = duty.completedAt;
        next.submittedAt = duty.submittedAt;
        next.settlement = duty.settlement;
        next.status = duty.status;
      }
      let recordedAdvances = 0;
      if (!duty?.transactions?.length) {
        const issuedAt = dutyDateTimeDefault(next.dutyDate);
        sathis.forEach((item) => {
          if (item.advance > 0) {
            const transaction = recordKhidmatTransaction(next, {
              type: 'advance',
              amount: item.advance,
              description: 'Initial advance issued during Sathi assignment',
              paidBy: 'Ameer',
              counterparty: item.name,
              recordedBy: 'Ameer',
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
      if (!saveDuty(next)) return;
      setModal('');
      ping(
        recordedAdvances > 0
          ? 'Khidmat Sathis assigned and initial advances recorded.'
          : duty
            ? 'Khidmat assignment updated.'
            : 'Khidmat Sathis assigned.'
      );
    } catch (error) {
      ping(error.message || 'Could not assign Sathis.');
    }
  };
  const action = (fn, success) => {
    try {
      const next = fn(duty);
      if (!saveDuty(next)) return false;
      ping(success);
      return true;
    } catch (error) {
      ping(error.message || 'Action could not be completed.');
      return false;
    }
  };
  const deleteDuty = () => {
    if (!canDeleteKhidmatDuty(duty)) {
      ping('Only an open duty with zero transactions can be deleted.');
      return false;
    }
    try {
      const result = onSave(duties.filter((item) => item.id !== duty.id));
      if (result === false) return false;
      ping('Empty Khidmat duty removed.');
      return true;
    } catch {
      ping('Could not remove duty on this device.');
      return false;
    }
  };
  const runConfirmedAction = () => {
    let ok = false;
    if (confirmAction === 'complete') {
      ok = action((item) => markKhidmatCompleted(item), 'Duty marked complete. Awaiting hisab.');
    } else if (confirmAction === 'settle') {
      ok = action((item) => settleKhidmatDuty(item), 'Ameer verified and settled this duty.');
    } else if (confirmAction === 'reopen') {
      ok = action((item) => reopenKhidmatDuty(item, { reason: reopenReason }), 'Duty reopened.');
    } else if (confirmAction === 'delete') {
      ok = deleteDuty();
    }
    if (ok) {
      setConfirmAction(null);
      setReopenReason('');
    }
  };
  const openDays = Array.from({ length: 40 }, (_, index) => index + 1);
  const lastReopen = duty?.reopenHistory?.[duty.reopenHistory.length - 1] || null;
  const confirmMeta = confirmAction ? {
    complete: {
      title: 'Mark duty complete?',
      body: activeTransactionCount === 0
        ? 'No advances or expenses have been recorded yet. Marking this duty complete will block new advances until it is reopened.'
        : 'Marking this duty complete prevents new advances until it is reopened. Expenses, returns, and reimbursements can still be recorded.',
      cta: 'Mark complete',
      danger: false,
    },
    settle: {
      title: 'Verify & settle duty?',
      body: activeTransactionCount === 0
        ? 'No transactions were recorded on this duty. Confirm only if you intend to settle and lock this ₹0 duty.'
        : 'Confirm that all cash has been reconciled and all receipts have been checked. This will lock Day ' + String(selectedDay).padStart(2, '0') + '.',
      cta: 'Verify & settle',
      danger: false,
    },
    reopen: {
      title: 'Reopen this duty?',
      body: 'Reopening unlocks this duty so you can record missed transactions or delete an empty duty. A record of this reopen will be kept.',
      cta: 'Reopen duty',
      danger: false,
    },
    delete: {
      title: 'Delete empty duty?',
      body: `Remove the Day ${String(selectedDay).padStart(2, '0')} assignment for ${duty?.sathis?.join(', ') || 'these Sathis'}? This cannot be undone.`,
      cta: 'Delete duty',
      danger: true,
    },
  }[confirmAction] : null;

  return <section className="khidmat-page">
    <div className="page">
      <label>JAMATH JOURNEY · KHIDMAT</label>
      <h1>Khidmat Hisab</h1>
      <p>Track shared advances, daily purchases, cash returns and Ameer verification.</p>
    </div>
    <div className="khidmat-toolbar">
      <Field label="Select journey day">
        <div className="kh-day-stepper">
          <button type="button" className="kh-step-btn" aria-label="Previous day" disabled={selectedDay <= 1} onClick={() => setSelectedDay((d) => Math.max(1, d - 1))}>
            <ChevronLeft size={16}/>
          </button>
          <select value={selectedDay} onChange={(event) => setSelectedDay(Number(event.target.value))}>
            {openDays.map((number) => {
              const dayDuty = dutyByDay.get(number);
              const tag = dayDuty ? ` · ${shortStatusLabel[khidmatStatus(dayDuty)] || khidmatStatus(dayDuty)}` : '';
              return <option key={number} value={number}>Day {String(number).padStart(2, '0')}{tag}</option>;
            })}
          </select>
          <button type="button" className="kh-step-btn" aria-label="Next day" disabled={selectedDay >= 40} onClick={() => setSelectedDay((d) => Math.min(40, d + 1))}>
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

    {!duty ? <section className="panel kh-empty">
      <div className="kh-empty-icon"><Users size={24}/></div>
      <h2>Assign today's Khidmat Sathis</h2>
      <p>Assign at least two people for Day {String(selectedDay).padStart(2, '0')}. Add more Sathis and record each person's initial advance.</p>
      <button className="primary" onClick={openAssign}><Plus/> Assign Sathis</button>
    </section> : <>
      <section className="panel kh-duty-card">
        <div className="kh-duty-heading">
          <div className="kh-duty-title">
            <label>DAY {String(selectedDay).padStart(2, '0')} · SHARED DUTY</label>
            <h2>{duty.sathis.join(' · ')}</h2>
            <small>{formattedDutyDate}</small>
          </div>
          <Status duty={duty}/>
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
        {closed ? (
          <div className="kh-locked-summary">
            <Lock size={15}/>
            <span>All cash cleared · duty locked after verification{activeTransactionCount === 0 ? ' (₹0 recorded)' : ''}.</span>
          </div>
        ) : (
          <div className="kh-actions">
            <button className="kh-action give" disabled={closed || Boolean(duty.completedAt)} onClick={() => openTransaction('advance')}><HandCoins/><span>Give advance</span><small>{duty.completedAt ? 'Duty completed' : 'Initial or additional'}</small></button>
            <button className="kh-action use" disabled={closed} onClick={() => openTransaction('expense')}><ReceiptIndianRupee/><span>Record used</span><small>Purchase and receipt</small></button>
            <button className="kh-action return" disabled={closed || balance.cashWithSathis <= 0.009} onClick={() => openTransaction('return')}><ArrowUpRight/><span>Record return</span><small>{balance.cashWithSathis > 0.009 ? 'Cash received back' : 'No cash pending'}</small></button>
            <button className="kh-action reimburse" disabled={closed || balance.reimbursementDue <= 0.009} onClick={() => openTransaction('reimbursement')}><RotateCcw/><span>Reimburse</span><small>{balance.reimbursementDue > 0.009 ? 'Personal spending' : 'None due'}</small></button>
          </div>
        )}
        <div className="kh-flow-actions">
          {!duty.completedAt && !closed && <button className="secondary" onClick={() => setConfirmAction('complete')}>Duty completed · Await hisab</button>}
          {duty.completedAt && !duty.submittedAt && !closed && <button className="secondary" onClick={() => action((item) => submitKhidmatHisab(item), 'Hisab submission recorded.')}>Sathis submitted hisab</button>}
          {duty.submittedAt && !closed && <button className="primary" disabled={balance.cashWithSathis > 0.009 || balance.reimbursementDue > 0.009} onClick={() => setConfirmAction('settle')}><ShieldCheck/> Verify & settle duty</button>}
          {closed && <div className="kh-settled"><CheckCircle2/> Verified by {duty.settlement?.verifiedBy || 'Ameer'} · {formatDisplayDateTime(duty.settlement?.verifiedAt, duty.settlement?.timezone)}</div>}
          {(duty.completedAt || closed) && <button className="link kh-reopen-link" onClick={() => { setReopenReason(''); setConfirmAction('reopen'); }}>Reopen duty</button>}
          {!duty.transactions.length && !duty.completedAt && !closed && (
            <div className="kh-inline-links">
              <button className="link" onClick={openAssign}>Edit Sathis</button>
              <button className="link kh-danger-link" onClick={() => setConfirmAction('delete')}><Trash2 size={13}/> Delete</button>
            </div>
          )}
        </div>
        {lastReopen && (
          <small className="kh-reopen-note">
            Last reopened {formatDisplayDateTime(lastReopen.at, lastReopen.timezone)}{lastReopen.reason ? ` · "${lastReopen.reason}"` : ''}
          </small>
        )}
      </section>

      <section className="panel kh-history">
        <div className="panelTitle"><div><b>Transaction history</b><small>Every advance, purchase, return and reimbursement</small></div><span>{allTransactions.length} {allTransactions.length === 1 ? 'entry' : 'entries'}</span></div>
        {!allTransactions.length ? <div className="empty"><ReceiptIndianRupee/><p>No Khidmat transactions recorded yet.</p></div> :
          [...allTransactions].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)).map((transaction) => {
            const Icon = iconFor[transaction.type] || Clock3;
            const amountPrefix = transaction.type === 'advance' || transaction.type === 'reimbursement' ? '+' : '−';
            return <div className="kh-transaction" key={transaction.id}>
              <i className={transaction.type}><Icon size={17}/></i>
              <div className="kh-transaction-copy">
                <b>{transaction.description}</b>
                <small>{typeLabels[transaction.type]} · {formatKhidmatDateTime(transaction)} · {transaction.paidBy || duty.sathis.join(' & ')}</small>
                {transaction.type === 'expense' && <small>{transaction.category} · {transaction.expenseSource === 'advance' ? 'Shared advance' : 'Personal money'}</small>}
                {transaction.counterparty && <small>Counterparty: {transaction.counterparty}</small>}
                {transaction.recordedBy && <small>Recorded by: {transaction.recordedBy}</small>}
                {transaction.notes && <small>Note: {transaction.notes}</small>}
                {transaction.receiptId && <button className="kh-receipt-link" onClick={() => previewReceipt(transaction)}><ImagePlus size={13}/> View receipt · {transaction.receiptName}</button>}
                <small className="kh-recorded-time">Recorded on device: {formatKhidmatDateTime({ occurredAt: transaction.recordedAt, timezone: transaction.recordedTimezone })}</small>
              </div>
              <strong>{amountPrefix}{money(transaction.amount)}</strong>
            </div>;
          })}
      </section>
    </>}

    {modal && <div className="overlay" onMouseDown={(event) => event.target === event.currentTarget && setModal('')}>
      <section className="modal kh-modal">
        <header><div><small>JAMATH HISAB · DAY {String(selectedDay).padStart(2, '0')}</small><h2>{modal === 'assign' ? 'Assign Khidmat Sathis' : typeTitles[modal]}</h2></div><button className="icon" aria-label="Close" onClick={() => setModal('')}><X/></button></header>
        {modal === 'assign' ? <div className="formgrid">
          {(form.sathis || []).map((sathi, index) => <div className="kh-sathi-assignment" key={index}>
            <Field label={`Khidmat Sathi ${index + 1}`}><input value={sathi.name} onChange={(event) => setForm({ ...form, sathis: form.sathis.map((item, i) => i === index ? { ...item, name: event.target.value } : item) })} placeholder="Enter Sathi name"/></Field>
            <Field label="Initial advance (₹)"><input type="number" min="0" step="0.01" inputMode="decimal" value={sathi.advance} onChange={(event) => setForm({ ...form, sathis: form.sathis.map((item, i) => i === index ? { ...item, advance: event.target.value } : item) })} placeholder="0"/></Field>
            {index >= 2 && <button type="button" className="link" onClick={() => setForm({ ...form, sathis: form.sathis.filter((_, i) => i !== index) })}>Remove Sathi</button>}
          </div>)}
          <button type="button" className="secondary" onClick={() => setForm({ ...form, sathis: [...(form.sathis || []), { name: '', advance: '0' }] })}><Plus size={16}/> Add another Sathi</button>
          <Field label="Khidmat duty date"><input type="date" value={form.dutyDate || ''} onChange={(event) => setForm({ ...form, dutyDate: event.target.value })}/></Field>
        </div> : <div className="formgrid">
          <Field label="Amount (₹)"><input type="number" min="0.01" step="0.01" inputMode="decimal" value={form.amount || ''} onChange={(event) => setForm({ ...form, amount: event.target.value })}/></Field>
          <Field label="Transaction date & time (phone time)"><input type="datetime-local" value={form.occurredAt || ''} onChange={(event) => setForm({ ...form, occurredAt: event.target.value })}/></Field>
          {modal === 'expense' && <>
            <Field label="What was purchased?"><input value={form.description || ''} onChange={(event) => setForm({ ...form, description: event.target.value })} placeholder="e.g. Vegetables and rice"/></Field>
            <Field label="Category"><select value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })}>{categories.map((category) => <option key={category}>{category}</option>)}</select></Field>
            <Field label="Paid by"><select value={form.paidBy} onChange={(event) => setForm({ ...form, paidBy: event.target.value })}>{duty.sathis.map((name) => <option key={name}>{name}</option>)}</select></Field>
            <Field label="Paid using"><select value={form.expenseSource} onChange={(event) => setForm({ ...form, expenseSource: event.target.value })}><option value="advance">Shared Khidmat cash</option><option value="personal">Personal money</option></select></Field>
          </>}
          {modal !== 'expense' && <><Field label={modal === 'return' ? 'Returned by' : 'Given / paid by'}><input value={form.paidBy || ''} onChange={(event) => setForm({ ...form, paidBy: event.target.value })}/></Field>{modal === 'reimbursement' && <Field label="Received by"><select value={form.counterparty || duty.sathis[0]} onChange={(event) => setForm({ ...form, counterparty: event.target.value })}>{duty.sathis.map((name) => <option key={name}>{name}</option>)}</select></Field>}</>}
          <Field label="Payment method"><select value={form.paymentMethod} onChange={(event) => setForm({ ...form, paymentMethod: event.target.value })}>{methodOptions.map((method) => <option key={method}>{method}</option>)}</select></Field>
          {(modal === 'advance' || modal === 'return') && <Field label="Description (optional)"><input value={form.description || ''} onChange={(event) => setForm({ ...form, description: event.target.value })}/></Field>}
          {modal === 'expense' && <Field label="Receipt photo (optional)"><input type="file" accept="image/*" capture="environment" onChange={(event) => setReceiptFile(event.target.files?.[0] || null)}/><small className="kh-file-note"><Camera size={13}/> JPG, PNG or WebP · max 3 MB</small></Field>}
          {modal === 'expense' && <Field label="Notes (optional)"><input value={form.notes || ''} onChange={(event) => setForm({ ...form, notes: event.target.value })}/></Field>}
        </div>}
        <div className="modalActions">
          <button className="secondary" onClick={() => setModal('')}>Cancel</button>
          <button className="primary" disabled={busy} onClick={modal === 'assign' ? assign : updateTransaction}>{busy ? 'Saving…' : modal === 'assign' ? 'Save assignment' : 'Record transaction'}</button>
        </div>
      </section>
    </div>}
    {confirmMeta && <div className="overlay" onMouseDown={(event) => event.target === event.currentTarget && setConfirmAction(null)}>
      <section className="modal kh-modal">
        <header><div><small>DAY {String(selectedDay).padStart(2, '0')} · CONFIRM</small><h2>{confirmMeta.title}</h2></div><button className="icon" aria-label="Close" onClick={() => setConfirmAction(null)}><X/></button></header>
        <p className="kh-confirm-copy">{confirmMeta.body}</p>
        {confirmAction === 'reopen' && (
          <Field label="Reason for reopening (optional)">
            <input value={reopenReason} onChange={(event) => setReopenReason(event.target.value)} placeholder="e.g. Missed evening purchase or test entry"/>
          </Field>
        )}
        <div className="modalActions">
          <button className="secondary" onClick={() => setConfirmAction(null)}>Cancel</button>
          <button className={confirmMeta.danger ? 'primary kh-btn-danger' : 'primary'} onClick={runConfirmedAction}>{confirmMeta.cta}</button>
        </div>
      </section>
    </div>}
    {receiptPreview && <div className="overlay kh-receipt-overlay" onMouseDown={(event) => event.target === event.currentTarget && closeReceiptPreview()}><section className="kh-receipt-preview"><header><b>{receiptPreview.name}</b><button className="icon" aria-label="Close receipt preview" onClick={closeReceiptPreview}><X/></button></header><img src={receiptPreview.url} alt={receiptPreview.name}/></section></div>}
    {message && <div className="toast">{message}</div>}
  </section>;
}
