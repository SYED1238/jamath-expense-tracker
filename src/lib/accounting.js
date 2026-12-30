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
export function days40(start) {
  return Array.from({length:40},(_,index)=>{
    if(!start)return {day:index+1,date:''};
    const [year,month,day]=start.split('-').map(Number);
    const date=new Date(year,month-1,day);
    if(!Number.isInteger(year)||!Number.isInteger(month)||!Number.isInteger(day)||
      date.getFullYear()!==year||date.getMonth()!==month-1||date.getDate()!==day)
      return {day:index+1,date:''};
    date.setDate(date.getDate()+index);
    return {day:index+1,date:localDateString(date)};
  });
}
