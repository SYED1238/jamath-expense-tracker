export function money(value) {
  const amount = Number(value);
  return new Intl.NumberFormat('en-IN', {style:'currency',currency:'INR',maximumFractionDigits:0})
    .format(Number.isFinite(amount) ? amount : 0);
}
export function sum(items) {
  return items.reduce((total,item)=>{
    const amount=Number(item?.amount??0);
    return total+(Number.isFinite(amount)?amount:0);
  },0);
}
export function parsePositiveAmount(value) {
  if(value===null||value===undefined||String(value).trim()==='')return null;
  const amount=Number(value);
  return Number.isFinite(amount)&&amount>0?amount:null;
}
export function localDateString(date=new Date()) {
  const year=date.getFullYear(),month=String(date.getMonth()+1).padStart(2,'0'),day=String(date.getDate()).padStart(2,'0');
  return `${year}-${month}-${day}`;
}
export function position(contributions,expenses) {
  const collected=sum(contributions);
  const spent=sum(expenses.filter(entry=>entry.status!=='void'&&entry.paidFrom==='fund'));
  return {collected,spent,balance:collected-spent};
}
export function perPerson(expenses,count) {
  const headcount=Number(count);
  return Number.isFinite(headcount)&&headcount>0
    ?sum(expenses.filter(entry=>entry.status!=='void'))/headcount:0;
}
export const MIN_DURATION_DAYS = 1;
export const MAX_DURATION_DAYS = 365;
export const DEFAULT_DURATION_DAYS = 40;

export const DURATION_PRESETS = [
  { days: 3, label: '3 days', hint: 'Seh rozah' },
  { days: 40, label: '40 days', hint: 'Chilla' },
  { days: 120, label: '4 months', hint: '120 days' },
];

export function normalizeDurationDays(value) {
  const days = Number(value);
  if (Number.isInteger(days) && days >= MIN_DURATION_DAYS && days <= MAX_DURATION_DAYS) {
    return days;
  }
  return DEFAULT_DURATION_DAYS;
}

export function formatDurationLabel(days) {
  const count = normalizeDurationDays(days);
  if (count === 120) return '4-month (120-day)';
  return `${count}-day`;
}

export function defaultJourneyName(days) {
  const count = normalizeDurationDays(days);
  if (count === 120) return '4-Month Jamath Journey';
  return `${count}-Day Jamath Journey`;
}

export function journeyDays(start, durationDays = DEFAULT_DURATION_DAYS) {
  const length = normalizeDurationDays(durationDays);
  return Array.from({ length }, (_, index) => {
    if (!start) return { day: index + 1, date: '' };
    const [year, month, day] = start.split('-').map(Number);
    const date = new Date(year, month - 1, day);
    if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day) ||
      date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
      return { day: index + 1, date: '' };
    }
    date.setDate(date.getDate() + index);
    return { day: index + 1, date: localDateString(date) };
  });
}

export function journeyEndDate(start, durationDays = DEFAULT_DURATION_DAYS) {
  const list = journeyDays(start, durationDays);
  return list[list.length - 1]?.date || '';
}

export function days40(start) {
  return journeyDays(start, DEFAULT_DURATION_DAYS);
}

export function maxUsedDay(data = {}) {
  let highest = 0;
  for (const item of data.expenses || []) {
    if (item && item.status !== 'void' && Number(item.day) > highest) highest = Number(item.day);
  }
  for (const duty of data.khidmatDuties || []) {
    if (duty && Number(duty.dayNumber) > highest) highest = Number(duty.dayNumber);
  }
  for (const item of data.directKhidmatEntries || []) {
    if (item && item.status !== 'void' && Number(item.day) > highest) highest = Number(item.day);
  }
  for (const [key, info] of Object.entries(data.days || {})) {
    const dayNum = Number(key);
    if (info?.closed && Number.isInteger(dayNum) && dayNum > highest) highest = dayNum;
  }
  return highest;
}
