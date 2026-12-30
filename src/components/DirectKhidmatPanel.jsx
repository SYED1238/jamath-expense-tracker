import React,{useState} from 'react';
import {Plus,ReceiptIndianRupee,RotateCcw} from 'lucide-react';
import {money} from '../lib/accounting';
import {createDirectKhidmatEntry,recordDirectKhidmatReimbursement,directKhidmatDue} from '../lib/directKhidmat';
import {localDateTimeValue,getLocalTimezone,formatDisplayDateTime} from '../lib/khidmat';

export default function DirectKhidmatPanel({entries=[],onSave=()=>{}}){
 const [form,setForm]=useState({amount:'',description:'',category:'Food & groceries',day:1,paidFrom:'fund',paidBy:'Ameer',paymentMethod:'Cash',occurredAt:localDateTimeValue(),timezone:getLocalTimezone()});
 const [reimburse,setReimburse]=useState(''); const [error,setError]=useState('');
 const due=directKhidmatDue(entries);
 const save=()=>{try{const item=createDirectKhidmatEntry(form);if(onSave([...entries,item])===false)return;setForm({...form,amount:'',description:''});setError('Saved direct Khidmat purchase.')}catch(e){setError(e.message)}};
 const pay=()=>{try{const next=recordDirectKhidmatReimbursement(entries,{amount:reimburse,day:form.day,timezone:form.timezone});if(onSave(next)===false)return;setReimburse('');setError('Reimbursement recorded.')}catch(e){setError(e.message)}};
 return <section className="panel" style={{marginTop:18}}>
  <div className="panelTitle"><div><b>Ameer Direct Khidmat</b><small>Record purchases without assigning Sathis or issuing an advance.</small></div><span className="badge">Direct</span></div>
  <div className="formgrid">
   <label className="field"><span>Journey day</span><select value={form.day} onChange={e=>setForm({...form,day:Number(e.target.value)})}>{Array.from({length:40},(_,i)=><option key={i+1} value={i+1}>Day {String(i+1).padStart(2,'0')}</option>)}</select></label>
   <label className="field"><span>What was purchased?</span><input value={form.description} onChange={e=>setForm({...form,description:e.target.value})} placeholder="e.g. Rice, vegetables and groceries"/></label>
   <label className="field"><span>Amount (₹)</span><input type="number" min="0.01" step="0.01" value={form.amount} onChange={e=>setForm({...form,amount:e.target.value})}/></label>
   <label className="field"><span>Category</span><select value={form.category} onChange={e=>setForm({...form,category:e.target.value})}>{['Food & groceries','Vegetables','Drinking water','Cooking supplies','Cleaning supplies','Other'].map(x=><option key={x}>{x}</option>)}</select></label>
   <label className="field"><span>Paid using</span><select value={form.paidFrom} onChange={e=>setForm({...form,paidFrom:e.target.value})}><option value="fund">Common fund</option><option value="personal">Ameer personal money</option></select></label>
   <label className="field"><span>Payment method</span><select value={form.paymentMethod} onChange={e=>setForm({...form,paymentMethod:e.target.value})}>{['Cash','UPI','Bank','Card'].map(x=><option key={x}>{x}</option>)}</select></label>
   <label className="field"><span>Date & time</span><input type="datetime-local" value={form.occurredAt} onChange={e=>setForm({...form,occurredAt:e.target.value})}/></label>
  </div>
  <button className="primary" style={{marginTop:14}} onClick={save}><Plus size={16}/> Record direct purchase</button>
  {due>0.009&&<div className="kh-reimbursement" style={{marginTop:14}}><span>Personal purchases awaiting reimbursement</span><b>{money(due)}</b></div>}
  {due>0.009&&<div style={{display:'flex',gap:10,marginTop:10,alignItems:'end'}}><label className="field" style={{flex:1}}><span>Reimbursement amount (₹)</span><input type="number" min="0.01" step="0.01" value={reimburse} onChange={e=>setReimburse(e.target.value)}/></label><button className="secondary" onClick={pay}><RotateCcw size={15}/> Record reimbursement</button></div>}
  <div className="panelTitle" style={{marginTop:18}}><div><b>Direct Khidmat history</b><small>Purchases and reimbursements recorded by Ameer</small></div></div>
  {entries.slice().reverse().map(x=><div className="activity" key={x.id}><i>{x.type==='reimbursement'?<RotateCcw/>:<ReceiptIndianRupee/>}</i><div><b>{x.description}</b><small>Day {String(x.day||1).padStart(2,'0')} · {x.type==='reimbursement'?'Reimbursement':x.category+' · '+(x.paidFrom==='fund'?'Common fund':'Personal money')} · {formatDisplayDateTime(x.occurredAt,x.timezone)}</small></div><strong>{money(x.amount)}</strong></div>)}
  {!entries.length&&<div className="empty"><ReceiptIndianRupee/><p>No direct Khidmat purchases yet.</p></div>}
  {error&&<small style={{display:'block',marginTop:10}}>{error}</small>}
 </section>;
}
