import { localDateFor, getLocalTimezone } from './khidmat.js';

function normalizeDay(value, maxDays = 40) {
  if (value === undefined || value === null || value === '') return 1;
  const day = Number(value);
  const limit = Number.isInteger(Number(maxDays)) && Number(maxDays) >= 1 ? Number(maxDays) : 40;
  if (!Number.isInteger(day) || day < 1 || day > limit) {
    throw new Error(`Choose a valid journey day (1 to ${limit}).`);
  }
  return day;
}

export function createDirectKhidmatEntry(input) {
  const amount=Number(input.amount);
  if(!Number.isFinite(amount)||amount<=0) throw new Error('Enter an amount greater than zero.');
  if(!String(input.description||'').trim()) throw new Error('Enter what was purchased.');
  if(!['fund','personal'].includes(input.paidFrom)) throw new Error('Choose how the purchase was paid.');
  const occurred=new Date(input.occurredAt);
  if(Number.isNaN(occurred.getTime())) throw new Error('Enter a valid purchase date and time.');
  const day=normalizeDay(input.day);
  return {
    id: input.id || globalThis.crypto?.randomUUID?.() || `direct-${Date.now()}`,
    day,
    type:'expense', workflow:'ameer_direct', category:input.category||'Food & groceries',
    description:String(input.description).trim(), amount:Math.round(amount*100)/100,
    paidFrom:input.paidFrom, paidBy:String(input.paidBy||'Ameer').trim(),
    paymentMethod:input.paymentMethod||'Cash', occurredAt:occurred.toISOString(),
    timezone:input.timezone||getLocalTimezone(), status:'recorded',
    recordedAt:new Date().toISOString(), notes:input.notes||''
  };
}
export function recordDirectKhidmatReimbursement(entries, input) {
  const amount=Number(input.amount);
  if(!Number.isFinite(amount)||amount<=0) throw new Error('Enter a valid reimbursement amount.');
  const due=directKhidmatDue(entries);
  if(amount>due+0.0001) throw new Error('Reimbursement exceeds the outstanding amount.');
  const now=new Date().toISOString();
  const day=normalizeDay(input.day);
  const timezone=input.timezone||getLocalTimezone();
  return [...entries,{id:globalThis.crypto?.randomUUID?.()||`reimb-${Date.now()}`,day,type:'reimbursement',amount:Math.round(amount*100)/100,description:'Ameer Direct Khidmat reimbursement',paidFrom:'fund',paidBy:'Ameer',occurredAt:now,recordedAt:now,timezone,status:'recorded'}];
}
export function directKhidmatDue(entries=[]) {
  const personal=entries.filter(x=>x.type==='expense'&&x.paidFrom==='personal'&&x.status!=='void').reduce((s,x)=>s+Number(x.amount||0),0);
  const reimbursed=entries.filter(x=>x.type==='reimbursement'&&x.status!=='void').reduce((s,x)=>s+Number(x.amount||0),0);
  return Math.max(0,Math.round((personal-reimbursed)*100)/100);
}
export function directKhidmatTripExpenses(entries=[]) {
  return entries.filter(x=>x.type==='expense'&&x.status!=='void').map(x=>({
    id:x.id,day:x.day||1,date:localDateFor(x.occurredAt,x.timezone||'Asia/Kolkata'),
    createdAt:x.recordedAt||x.occurredAt||'',
    title:x.description,category:x.category||'Khidmat',expenseGroup:'khidmat',
    amount:x.amount,paidBy:x.paidBy||'Ameer',paidFrom:x.paidFrom,method:x.paymentMethod||'Cash',
    status:x.status||'recorded',type:'Ameer Direct Khidmat'
  }));
}
export function directKhidmatLedgerEntries(entries=[]) {
  return [...directKhidmatTripExpenses(entries),...entries.filter(x=>x.type==='reimbursement'&&x.status!=='void').map(x=>({
    id:x.id,day:x.day||1,date:localDateFor(x.occurredAt||new Date().toISOString(),x.timezone||'Asia/Kolkata'),
    createdAt:x.recordedAt||x.occurredAt||'',
    title:x.description,category:'Khidmat reimbursement',expenseGroup:'khidmat',amount:x.amount,
    paidBy:x.paidBy||'Ameer',paidFrom:'fund',method:'Cash',status:'recorded',type:'Khidmat reimbursement'
  }))];
}
