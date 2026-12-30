import React,{useCallback,useEffect,useMemo,useRef,useState}from'react';import{Activity,ArrowDownLeft,ArrowUpRight,Ban,CalendarDays,Check,Cloud,Download,FileText,HandCoins,LayoutDashboard,Plus,ReceiptIndianRupee,Settings,ShieldCheck,Upload,Users,Wallet,X,Search}from'lucide-react';import{defaultJourneyName,formatDurationLabel,journeyDays,journeyEndDate,localDateString,maxUsedDay,money,normalizeDurationDays,parsePositiveAmount,perPerson,position,sum}from'./lib/accounting';
import AuthGate from './components/AuthGate.jsx';
import DurationPicker from './components/DurationPicker.jsx';
import KhidmatModule from './components/KhidmatModule.jsx';
import CloudSyncModal from './components/CloudSyncModal.jsx';
import PinConfirmModal from './components/PinConfirmModal.jsx';
import { directKhidmatTripExpenses, directKhidmatLedgerEntries } from './lib/directKhidmat.js';
import { formatDisplayDate, khidmatActivityEntries, khidmatLedgerEntries, khidmatTripExpenses } from './lib/khidmat.js';
import { supabase, supabaseConfigured } from './lib/supabase.js';
import {
 createCloudContribution,
 createCloudExpense,
 fetchJourneyState,
 getUserUniqueId,
 listMyJourneys,
 sanitizeCsvCell,
 saveCloudDailyClosing,
 saveCloudJourneySettings,
 subscribeToJourney,
 syncKhidmatDutiesDiff,
 voidCloudLedgerEntry,
} from './lib/cloudSync.js';

const KEY='jamath-hisab-v1',CLOUD_KEY='jamath-hisab-cloud-v1',today=()=>localDateString(),cats=['Train ticket','Bus ticket','Auto / taxi','Vehicle rent','Toll / parking','Food & groceries','Vegetables','Drinking water','Cooking supplies','Printing / stationery','Medical','Cleaning supplies','Other'],uid=()=>crypto.randomUUID();
const seed={journeyName:'40-Day Jamath Journey',startDate:'',durationDays:40,travellers:24,contributions:[],expenses:[],days:{},directKhidmatEntries:[]};
const cleanList=arr=>Array.isArray(arr)?arr.filter(item=>item&&typeof item==='object'&&!Array.isArray(item)):[];
function read(){try{const parsed=JSON.parse(localStorage.getItem(KEY)||'{}');if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))return seed;return{...seed,...parsed,durationDays:normalizeDurationDays(parsed.durationDays),contributions:cleanList(parsed.contributions),expenses:cleanList(parsed.expenses),days:parsed.days&&typeof parsed.days==='object'&&!Array.isArray(parsed.days)?parsed.days:{},khidmatDuties:cleanList(parsed.khidmatDuties),directKhidmatEntries:cleanList(parsed.directKhidmatEntries),travellers:Number.isInteger(Number(parsed.travellers))&&Number(parsed.travellers)>=1&&Number(parsed.travellers)<=100?Number(parsed.travellers):seed.travellers}}catch{return seed}}
function readCloudId(){try{return localStorage.getItem(CLOUD_KEY)||''}catch{return ''}}
function writeCloudId(id){try{if(id)localStorage.setItem(CLOUD_KEY,id);else localStorage.removeItem(CLOUD_KEY)}catch{}}
function sameAuthUser(prev,next){if(!next)return prev===null;if(!prev)return false;return prev.id===next.id&&prev.email===next.email&&(prev.user_metadata?.display_name||'')===(next.user_metadata?.display_name||'')&&(prev.user_metadata?.unique_id||'')===(next.user_metadata?.unique_id||'')}
function Field({label,children}){return <label className="field"><span>{label}</span>{children}</label>}
function Modal({title,close,children}){return <div className="overlay" onMouseDown={e=>e.target===e.currentTarget&&close()}><section className="modal"><header><div><small>JAMATH HISAB</small><h2>{title}</h2></div><button className="icon" aria-label="Close" onClick={close}><X/></button></header>{children}</section></div>}
function Stat({title,value,sub,Icon,tone}){return <article className="stat"><i className={tone}><Icon size={18}/></i><small>{title}</small><b>{value}</b><span>{sub}</span></article>}

export default function App(){
 const[data,setData]=useState(read),[tab,setTab]=useState('home'),[day,setDay]=useState(1),[modal,setModal]=useState(''),[form,setForm]=useState({}),[query,setQuery]=useState(''),[toast,setToast]=useState(''),[pendingRestore,setPendingRestore]=useState(null);
 const[authLoading,setAuthLoading]=useState(supabaseConfigured);
 const[cloudOpen,setCloudOpen]=useState(false),[cloudUser,setCloudUser]=useState(null),[activeJourney,setActiveJourney]=useState(null),[syncStatus,setSyncStatus]=useState('local'),[syncError,setSyncError]=useState(''),[lastSyncedAt,setLastSyncedAt]=useState(null);
 const[pinRequest,setPinRequest]=useState(null);
 const[dayChunk,setDayChunk]=useState(0);
 const[headInput,setHeadInput]=useState(()=>String(read().days[1]?.headcount??read().travellers));
 const[online,setOnline]=useState(()=>typeof navigator==='undefined'?true:navigator.onLine);
 const fileInputRef=useRef(null);
 const toastTimerRef=useRef(null);
 const cloudQueueRef=useRef(Promise.resolve());
 const dataRef=useRef(data);
 dataRef.current=data;

 useEffect(()=>()=>{clearTimeout(toastTimerRef.current)},[]);

 const ping=useCallback(t=>{setToast(t);clearTimeout(toastTimerRef.current);toastTimerRef.current=setTimeout(()=>setToast(''),2800)},[]);
 const save=useCallback(d=>{try{localStorage.setItem(KEY,JSON.stringify(d));setData(d);return true}catch{ping('Could not save on this device. Export a backup and free storage space.');return false}},[ping]);
 const applyAuthUser=useCallback(nextUser=>{setCloudUser(prev=>sameAuthUser(prev,nextUser)?prev:(nextUser||null))},[]);
 const cloudUserId=cloudUser?.id||'';
 const isCloudActive=Boolean(supabaseConfigured&&cloudUser&&activeJourney);
 const canWrite=!isCloudActive||activeJourney.role==='admin'||activeJourney.role==='finance';
 const isAdmin=!isCloudActive||activeJourney.role==='admin';

 const requirePinConfirm=useCallback(req=>{
  if(!supabaseConfigured||!cloudUser){req?.onConfirm?.();return}
  setPinRequest(req);
 },[cloudUser]);

 const refreshCloud=useCallback(async(journeyId,silent=false)=>{
  if(!journeyId||!supabaseConfigured)return;
  if(typeof navigator!=='undefined'&&!navigator.onLine){setSyncStatus('offline');return}
  if(!silent)setSyncStatus('syncing');
  setSyncError('');
  try{
   const{journey,state}=await fetchJourneyState(journeyId);
   save(state);
   setActiveJourney(prev=>prev&&prev.id===journey.id?{...prev,name:journey.name,start_date:journey.start_date,duration_days:journey.duration_days,default_headcount:journey.default_headcount,invite_code:prev.role==='admin'?journey.invite_code:null}:prev);
   setSyncStatus('synced');
   setLastSyncedAt(new Date().toISOString());
  }catch(err){
   setSyncStatus('error');
   setSyncError(err?.message||'Could not sync with Supabase.');
  }
 },[save]);

 const selectJourney=useCallback(async journey=>{
  if(!journey){writeCloudId('');setActiveJourney(null);setSyncStatus('local');setSyncError('');return}
  writeCloudId(journey.id);
  setActiveJourney(journey);
  await refreshCloud(journey.id);
 },[refreshCloud]);

 useEffect(()=>{
  const onOnline=()=>{setOnline(true);if(activeJourney?.id)refreshCloud(activeJourney.id,true)};
  const onOffline=()=>{setOnline(false);if(activeJourney?.id)setSyncStatus('offline')};
  window.addEventListener('online',onOnline);
  window.addEventListener('offline',onOffline);
  return()=>{window.removeEventListener('online',onOnline);window.removeEventListener('offline',onOffline)};
 },[activeJourney?.id,refreshCloud]);

 useEffect(()=>{
  if(!supabaseConfigured||!supabase){setAuthLoading(false);return}
  let mounted=true;
  supabase.auth.getSession()
   .then(({data:sData})=>{if(mounted){applyAuthUser(sData?.session?.user||null);setAuthLoading(false)}})
   .catch(()=>{if(mounted)setAuthLoading(false)});
  const{data:sub}=supabase.auth.onAuthStateChange((_event,session)=>{if(mounted){applyAuthUser(session?.user||null);setAuthLoading(false)}});
  return()=>{mounted=false;sub?.subscription?.unsubscribe()};
 },[applyAuthUser]);

 useEffect(()=>{
  if(!supabaseConfigured||!cloudUserId){setActiveJourney(null);setSyncStatus('local');setSyncError('');return}
  let mounted=true;
  listMyJourneys().then(async rows=>{
   if(!mounted)return;
   if(!rows.length){setActiveJourney(null);setSyncStatus('local');setCloudOpen(true);return}
   const savedId=readCloudId();
   const match=rows.find(r=>r.id===savedId)||rows[0];
   setActiveJourney(match);
   writeCloudId(match.id);
   await refreshCloud(match.id);
  }).catch(err=>{
   if(!mounted)return;
   setSyncStatus('error');
   setSyncError(err?.message||'Could not load your journeys.');
  });
  return()=>{mounted=false};
 },[cloudUserId,refreshCloud]);

 useEffect(()=>{
  if(!isCloudActive)return;
  return subscribeToJourney(activeJourney.id,()=>refreshCloud(activeJourney.id,true));
 },[isCloudActive,activeJourney?.id,refreshCloud]);

 // Serialize writes via cloudQueueRef so rapid mobile taps execute in strict order.
 const runCloudWrite=useCallback((fn,prevSnapshot,successMsg)=>{
  if(!isCloudActive)return Promise.resolve(true);
  if(!online){save(prevSnapshot);ping('You are offline. Connect to sync changes to Supabase.');return Promise.resolve(false)}
  const task=cloudQueueRef.current.then(async()=>{
   setSyncStatus('syncing');
   setSyncError('');
   try{
    await fn();
    await refreshCloud(activeJourney.id,true);
    if(successMsg)ping(successMsg);
    return true;
   }catch(err){
    save(prevSnapshot);
    setSyncStatus('error');
    setSyncError(err?.message||'Cloud save failed.');
    ping(err?.message||'Cloud save failed. Reverted.');
    return false;
   }
  });
  cloudQueueRef.current=task.then(()=>undefined,()=>undefined);
  return task;
 },[isCloudActive,online,activeJourney?.id,refreshCloud,save,ping]);

 const durationDays=normalizeDurationDays(data.durationDays),durationLabel=formatDurationLabel(durationDays),endDate=journeyEndDate(data.startDate,durationDays),days=useMemo(()=>journeyDays(data.startDate,durationDays),[data.startDate,durationDays]),activeDay=Math.min(Math.max(1,day),durationDays),activeDayObj=days[activeDay-1]||days[0]||{day:1,date:''},chunkCount=Math.ceil(durationDays/30),safeChunk=Math.min(dayChunk,Math.max(0,chunkCount-1)),visibleDays=durationDays>40?days.slice(safeChunk*30,safeChunk*30+30):days;
 const khidmatFundEntries=[...khidmatLedgerEntries(data.khidmatDuties||[]),...directKhidmatLedgerEntries(data.directKhidmatEntries||[])],khidmatExpenses=[...khidmatTripExpenses(data.khidmatDuties||[]),...directKhidmatTripExpenses(data.directKhidmatEntries||[])],journeyExpenses=[...data.expenses.map(x=>({...x,expenseGroup:x.expenseGroup||(x.category==='Transport'?'travel':'other')})),...khidmatExpenses],pos=position(data.contributions,[...data.expenses,...khidmatFundEntries]),totalTripSpend=sum(journeyExpenses.filter(x=>x.status!=='void')),dayRows=journeyExpenses.filter(x=>x.day===activeDay&&x.status!=='void'),total=sum(dayRows),head=Number(data.days[activeDay]?.headcount??data.travellers),per=perPerson(dayRows,head);
 useEffect(()=>{if(day>durationDays)setDay(durationDays)},[day,durationDays]);
 useEffect(()=>{setDayChunk(Math.floor((Math.min(Math.max(1,day),durationDays)-1)/30))},[day,durationDays]);
 useEffect(()=>{setHeadInput(String(head))},[activeDay,head]);

 const open=(kind)=>{if(kind==='settings'){setForm({journeyName:data.journeyName,startDate:data.startDate,durationDays,nameTouched:data.journeyName!==defaultJourneyName(durationDays),travellers:String(data.travellers)});setModal('settings');return}if(!canWrite)return ping('Read-only access. Ask an Admin for Finance access.');if(kind==='expense'&&data.days[activeDay]?.closed)return ping('This day is closed. Reopen it before adding an expense.');setForm(kind==='expense'?{date:activeDayObj.date||today(),category:cats[0],expenseGroup:'travel',method:'Cash',paidFrom:'fund',paidBy:'Common fund'}:{date:today(),method:'Cash'});setModal(kind)};
 const add=()=>{
  if(!canWrite)return ping('Read-only access. Ask an Admin for Finance access.');
  const amount=parsePositiveAmount(form.amount);if(amount===null)return ping('Enter a valid amount greater than zero.');
  const prev=dataRef.current;
  if(modal==='contribution'){
   if(!form.name?.trim())return ping('Enter contributor name.');
   const entry={...form,id:uid(),amount};
   if(!save({...prev,contributions:[entry,...prev.contributions]}))return;
   setModal('');ping(isCloudActive?'Saving contribution…':'Entry saved.');
   if(isCloudActive)runCloudWrite(()=>createCloudContribution(activeJourney.id,entry),prev,'Contribution synced.');
  }else{
   if(!form.title?.trim())return ping('Enter expense description.');
   const entry={...form,id:uid(),amount,day:activeDay,createdAt:new Date().toISOString(),status:'recorded'};
   if(!save({...prev,expenses:[entry,...prev.expenses]}))return;
   setModal('');ping(isCloudActive?'Saving expense…':'Entry saved.');
   if(isCloudActive)runCloudWrite(()=>createCloudExpense(activeJourney.id,entry),prev,'Expense synced.');
  }
 };
 const voidExpense=entry=>{
  if(!canWrite)return ping('Read-only access. Ask an Admin for Finance access.');
  if(data.days[activeDay]?.closed)return ping('Reopen this day before voiding an expense.');
  requirePinConfirm({
   title:'Void expense?',
   description:`Void "${entry.title}" (${money(entry.amount)}). Verify your Unique ID and 4-digit PIN to confirm.`,
   confirmLabel:'Void expense',
   danger:true,
   onConfirm:()=>{
    const prev=dataRef.current;
    save({...prev,expenses:prev.expenses.map(x=>x.id===entry.id?{...x,status:'void',voidedAt:new Date().toISOString()}:x)});
    ping(isCloudActive?'Voiding expense…':'Expense voided.');
    if(isCloudActive)runCloudWrite(()=>voidCloudLedgerEntry(entry.id),prev,'Expense voided & synced.');
   },
  });
 };
 const saveSettingsCommit=patch=>{
  const prev=dataRef.current;
  const next={...prev,...patch};
  if(!save(next))return;
  setModal('');
  ping(isCloudActive?'Saving journey settings…':'Journey settings saved.');
  if(isCloudActive)runCloudWrite(()=>saveCloudJourneySettings(activeJourney.id,next),prev,'Settings synced.');
 };
 const submitSettings=()=>{
  if(isCloudActive&&!isAdmin){ping('Only a journey Admin can change settings in cloud mode.');return}
  const nextDuration=Number(form.durationDays);
  if(!Number.isInteger(nextDuration)||nextDuration<1||nextDuration>365)return ping('Journey duration must be a whole number from 1 to 365 days.');
  const highestUsed=maxUsedDay(data);
  if(nextDuration<highestUsed)return ping(`Cannot shorten journey below Day ${highestUsed}, which already has recorded data.`);
  const journeyName=(form.journeyName??'').trim()||defaultJourneyName(nextDuration);
  const startDate=form.startDate||'';
  const travellers=Number(form.travellers);
  if(!Number.isInteger(travellers)||travellers<1||travellers>100)return ping('Travellers must be a whole number from 1 to 100.');
  const unchanged=journeyName===data.journeyName&&startDate===(data.startDate||'')&&nextDuration===durationDays&&travellers===data.travellers;
  if(unchanged){setModal('');return}
  requirePinConfirm({
   title:'Save journey settings?',
   description:'Changing journey details affects your shared ledger. Verify your Unique ID and 4-digit PIN to save.',
   confirmLabel:'Save settings',
   onConfirm:()=>saveSettingsCommit({journeyName,startDate,durationDays:nextDuration,travellers}),
  });
 };
 const saveKhidmatDuties=nextDuties=>{
  if(!canWrite){ping('Read-only access. Ask an Admin for Finance access.');return false}
  const prev=dataRef.current;
  if(!save({...prev,khidmatDuties:nextDuties}))return false;
  if(isCloudActive)runCloudWrite(()=>syncKhidmatDutiesDiff(activeJourney.id,prev.khidmatDuties||[],nextDuties),prev);
  return true;
 };
 const saveDailyState=nextDay=>{
  if(!canWrite)return ping('Read-only access. Ask an Admin for Finance access.');
  const prev=dataRef.current;
  save({...prev,days:{...prev.days,[activeDay]:nextDay}});
  if(isCloudActive)runCloudWrite(()=>saveCloudDailyClosing(activeJourney.id,activeDay,nextDay),prev);
 };
 const toggleDayClosed=()=>{
  if(!canWrite)return ping('Read-only access. Ask an Admin for Finance access.');
  const nextDay={...data.days[activeDay],headcount:head,closed:!data.days[activeDay]?.closed,closedAt:new Date().toISOString()};
  if(data.days[activeDay]?.closed){
   requirePinConfirm({
    title:`Reopen Day ${String(activeDay).padStart(2,'0')}?`,
    description:'Reopening a closed day lets entries be added or voided again. Verify your Unique ID and 4-digit PIN to confirm.',
    confirmLabel:'Reopen day',
    onConfirm:()=>saveDailyState(nextDay),
   });
  }else{
   saveDailyState(nextDay);
  }
 };
 const handleBackupFile=async e=>{const file=e.target.files?.[0];e.target.value='';if(!file)return;try{const parsed=JSON.parse(await file.text());if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw new Error('Invalid backup format.');const normalized={...seed,...parsed,durationDays:normalizeDurationDays(parsed.durationDays),contributions:cleanList(parsed.contributions),expenses:cleanList(parsed.expenses),days:parsed.days&&typeof parsed.days==='object'&&!Array.isArray(parsed.days)?parsed.days:{},khidmatDuties:cleanList(parsed.khidmatDuties),directKhidmatEntries:cleanList(parsed.directKhidmatEntries),travellers:Number.isInteger(Number(parsed.travellers))&&Number(parsed.travellers)>=1&&Number(parsed.travellers)<=100?Number(parsed.travellers):seed.travellers};setPendingRestore({name:file.name,data:normalized})}catch{ping('Could not read this JSON backup file.')}};
 const confirmRestore=()=>{
  if(!pendingRestore)return;
  if(isCloudActive){setPendingRestore(null);setCloudOpen(true);ping('Sign out or create a new cloud journey to upload a backup.');return}
  const restorePayload=pendingRestore.data;
  requirePinConfirm({
   title:'Restore JSON backup?',
   description:`Replace all records on this device with ${pendingRestore.name}. Verify your Unique ID and 4-digit PIN to confirm.`,
   confirmLabel:'Restore backup',
   danger:true,
   onConfirm:()=>{if(save(restorePayload)){setPendingRestore(null);setModal('');ping('Backup restored on this device.')}},
  });
 };
 const submitHead=()=>{
  if(!canWrite)return ping('Read-only access. Ask an Admin for Finance access.');
  if(headInput.trim()==='')return ping('Enter a whole number from 0 to 100.');
  const value=Number(headInput);
  if(!Number.isInteger(value)||value<0||value>100)return ping('Headcount must be a whole number from 0 to 100.');
  if(value===head)return;
  const nextDay={...data.days[activeDay],headcount:value,closed:Boolean(data.days[activeDay]?.closed),closedAt:data.days[activeDay]?.closedAt||null};
  requirePinConfirm({
   title:'Update headcount?',
   description:`Change Day ${String(activeDay).padStart(2,'0')} travellers from ${head} to ${value}. Verify your Unique ID and 4-digit PIN to save.`,
   confirmLabel:'Update count',
   onConfirm:()=>saveDailyState(nextDay),
  });
 };

 if(supabaseConfigured&&authLoading){
  return <div className="auth-gate"><div className="auth-loading"><b>JH</b><p>Checking session…</p></div></div>;
 }
 if(supabaseConfigured&&!cloudUser){
  return <><AuthGate onAuthenticated={(user,meta)=>{applyAuthUser(user);if(meta?.isNew)setCloudOpen(true);ping(meta?.isNew?'Account created.':'Signed in.')}}/>{toast&&<div className="toast"><Check size={16}/>{toast}</div>}</>;
 }

 const nav=[['home','Overview',LayoutDashboard],['calendar',`${durationDays}-day calendar`,CalendarDays],['ledger','Activity',Activity],['people','Contributors',Users],['khidmat','Khidmat',HandCoins],['report','Final hisab',FileText]];
 const exportCsv=()=>{const rows=[['Type','Date','Day','Description','Category / Method','Amount','Paid by','Status'],...data.contributions.map(x=>['Contribution',x.date,'',x.name,x.method,x.amount,'Common fund','recorded']),...data.expenses.map(x=>['Expense',x.date,x.day,x.title,x.category,x.amount,x.paidBy,x.status||'recorded']),...khidmatActivityEntries(data.khidmatDuties||[]).map(x=>[x.type,x.date,x.day,x.label,x.category,x.amount,x.paidBy,x.status||'recorded']),...directKhidmatLedgerEntries(data.directKhidmatEntries||[]).map(x=>[x.type,x.date,x.day,x.title,x.category,x.amount,x.paidBy,x.status||'recorded'])];const csv=rows.map(r=>r.map(sanitizeCsvCell).join(',')).join('\n');const a=document.createElement('a');const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));a.href=url;a.download='jamath-hisab.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)};
 const activity=[...data.contributions.map(x=>({...x,type:'Contribution',label:x.name})),...data.expenses.map(x=>({...x,type:'Expense',label:x.title,sign:x.status==='void'?'':'−'})),...khidmatActivityEntries(data.khidmatDuties||[]),...directKhidmatLedgerEntries(data.directKhidmatEntries||[]).map(x=>({...x,label:x.title,sign:'−',type:x.type}))].sort((a,b)=>(b.date||'').localeCompare(a.date||''));
 const pillState=!isCloudActive?'local':!online?'offline':syncStatus;
 const headChanged=headInput.trim()!==''&&Number(headInput)!==head;
 const userHandle=cloudUser?`@${getUserUniqueId(cloudUser)}`:'';
 const closedDaysCount=Object.entries(data.days).filter(([k,x])=>Number(k)>=1&&Number(k)<=durationDays&&x?.closed).length;
 const rangeTabs=chunkCount>1&&<div className="range-tabs" role="tablist" aria-label="Day range">{Array.from({length:chunkCount},(_,i)=>{const start=i*30+1,end=Math.min(durationDays,(i+1)*30);return <button type="button" role="tab" aria-selected={safeChunk===i} key={i} className={safeChunk===i?'active':''} onClick={()=>setDayChunk(i)}>Days {start}–{end}</button>})}</div>;
 return <div className="shell"><input ref={fileInputRef} type="file" accept="application/json,.json" hidden onChange={handleBackupFile}/><aside className="sidebar"><div className="brand"><b>JH</b><span>Jamath Hisab<small>{durationLabel} fund manager</small></span></div><label>WORKSPACE</label>{nav.map(([id,name,I])=><button className={tab===id?'active':''} onClick={()=>setTab(id)} key={id}><I size={18}/>{name}</button>)}<div className="sidefoot"><ShieldCheck/> {isCloudActive?`${activeJourney.name} · ${activeJourney.role}`:(userHandle|| 'Private journey ledger')}</div><button onClick={()=>setCloudOpen(true)}><Cloud size={17}/> Cloud sync</button><button onClick={()=>open('settings')}><Settings size={17}/> Journey settings</button></aside>
 <main className="main"><header className="top"><div className="mobilebrand"><b>JH</b> Jamath Hisab</div><span>Journey finance　/　<strong>{nav.find(x=>x[0]===tab)?.[1]}</strong></span><div className="topActions"><CloudStatusPill state={pillState} onClick={()=>setCloudOpen(true)}/><InstallPWA/><button className="mobileSettingsBtn" aria-label="Journey settings" onClick={()=>open('settings')}><Settings size={17}/></button></div></header><div className="content">
 {isCloudActive&&activeJourney.role==='viewer'&&<div className="viewerBanner">Read-only access · Ask an Admin to promote you to Finance to add or edit entries.</div>}
 {tab==='home'&&<><div className="heading"><div><label>THE SHARED JOURNEY FUND</label><h1>Assalamu Alaikum.</h1><p>One common fund. Every contribution. Every expense accounted for.</p></div><button className="primary" onClick={()=>open('expense')}><Plus/> Add expense</button></div><section className="hero"><small>{durationLabel.toUpperCase()} JOURNEY OVERVIEW</small><h2>{data.journeyName}</h2><p>Collective contributions and shared journey spending, all in one clear hisab.</p><div>{data.travellers} travellers　·　{data.startDate?`${formatDisplayDate(data.startDate)}${endDate?` → ${formatDisplayDate(endDate)}`:''}`:'Start date not set'}</div></section><div className="stats"><Stat title="Total collected" value={money(pos.collected)} sub={data.contributions.length+' contributions'} Icon={ArrowDownLeft} tone="green"/><Stat title="Total spent" value={money(pos.spent)} sub="Fund-paid expenses" Icon={ArrowUpRight} tone="coral"/><Stat title="Fund balance" value={money(pos.balance)} sub="Collected less spending" Icon={Wallet} tone="plum"/><Stat title="Average / person" value={money(totalTripSpend/(data.travellers||1))} sub="Journey estimate" Icon={Users} tone="gold"/></div><section className="panel categorySummary"><Panel title="Expense breakdown" sub="Separate category totals, one shared journey fund"/><div className="twostats"><span>Travel <b>{money(sum(journeyExpenses.filter(x=>x.status!=='void'&&x.expenseGroup==='travel')))}</b></span><span>Khidmat <b>{money(sum(journeyExpenses.filter(x=>x.status!=='void'&&x.expenseGroup==='khidmat')))}</b></span><span>Other <b>{money(sum(journeyExpenses.filter(x=>x.status!=='void'&&x.expenseGroup==='other')))}</b></span></div></section><div className="columns"><section className="panel"><Panel title="Journey calendar" sub="Tap a day to open its hisab" action={<button className="link" onClick={()=>setTab('calendar')}>View all →</button>}/>{rangeTabs}<div className="minical">{visibleDays.map(d=><button onClick={()=>{setDay(d.day);setTab('calendar')}} className={(activeDay===d.day?'chosen ':'')+(data.days[d.day]?.closed?'closed ':journeyExpenses.some(x=>x.status!=='void'&&x.day===d.day)?'has':'')} key={d.day}>{d.day}</button>)}</div></section><section className="panel"><Panel title="Recent activity" sub="Latest contributions and expenses"/>{activity.filter(x=>x.status!=='void').slice(0,6).map(x=><div className="activity" key={x.id}><i>{x.type==='Contribution'?<ArrowDownLeft/>:<ReceiptIndianRupee/>}</i><div><b>{x.label}</b><small>{x.type} · {formatDisplayDate(x.date)||x.date}{x.expenseGroup?' · '+x.expenseGroup:''}</small></div><strong className={x.type==='Contribution'||x.sign==='+'?'greenText':''}>{x.sign || (x.type==='Contribution'?'+':'−')}{money(x.amount)}</strong></div>)}{!activity.filter(x=>x.status!=='void').length&&<Empty text="Record the first contribution or expense to begin."/>}</section></div></>}
 {tab==='calendar'&&<><Page durationDays={durationDays} title="Journey calendar" sub={`${durationDays} ${durationDays===1?'day':'days'}, each with its own expense history and daily close-out.`}/><div className="calLayout"><section className="panel"><Panel title={durationDays===1?'Day 1':`All ${durationDays} days`} sub="Select a day to inspect"/>{rangeTabs}<div className="calendar">{visibleDays.map(d=>{const rows=journeyExpenses.filter(x=>x.day===d.day&&x.status!=='void'),v=sum(rows);return <button className={(activeDay===d.day?'chosen ':'')+(data.days[d.day]?.closed?'closed ':v?'has':'')} onClick={()=>setDay(d.day)} key={d.day}><small>DAY {String(d.day).padStart(2,'0')}</small><b>{formatDisplayDate(d.date)||'Date pending'}</b><strong>{money(v)}</strong><i>{data.days[d.day]?.closed?'Closed':v?'Has expenses':'No entries'}</i></button>})}</div></section><section className="panel detail"><div className="detailHead"><div><label>SELECTED DAY</label><h2>Day {String(activeDay).padStart(2,'0')}</h2><small>{formatDisplayDate(activeDayObj.date)||<button className="kh-date-link" onClick={()=>open('settings')}>Set journey start date</button>}</small></div><span className={data.days[activeDay]?.closed?'badge done':'badge'}>{data.days[activeDay]?.closed?'Closed':'Open'}</span></div><div className="daytotal"><small>TOTAL SPENT TODAY</small><b>{money(total)}</b><strong>{money(per)} / person</strong></div><Field label="Travellers present today"><div className="head-edit-row"><input type="number" min="0" max="100" step="1" value={headInput} onChange={e=>setHeadInput(e.target.value)}/>{headChanged&&canWrite&&<button type="button" className="secondary head-save-btn" onClick={submitHead}>Save</button>}</div></Field><div className="twostats"><span>Transactions <b>{dayRows.length}</b></span><span>Per-person cost <b>{money(per)}</b></span></div><button className="primary wide" onClick={()=>open('expense')}><Plus/> Add expense</button><button className="secondary wide" onClick={toggleDayClosed}>{data.days[activeDay]?.closed?'Reopen day':'✓ Close day & save hisab'}</button><Panel title="Daily expense history" sub="Most recent first"/>{dayRows.slice().sort((a,b)=>(b.createdAt||b.date||'').localeCompare(a.createdAt||a.date||'')).map(x=><div className="activity" key={x.id}><i><ReceiptIndianRupee/></i><div><b>{x.title}</b><small>{x.category} · {x.paidBy} · {x.method}</small>{!x.dutyId&&x.type!=='Ameer Direct Khidmat'&&!data.days[activeDay]?.closed&&canWrite&&<button type="button" className="kh-void-btn" onClick={()=>voidExpense(x)}><Ban size={11}/> Void</button>}</div><strong>{money(x.amount)}</strong></div>)}{!dayRows.length&&<Empty text="No expenses recorded for this day yet."/>}</section></div></>}
 {tab==='khidmat'&&<KhidmatModule duties={data.khidmatDuties||[]} onSave={saveKhidmatDuties} startDate={data.startDate} durationDays={durationDays} onOpenSettings={()=>open('settings')} requirePinConfirm={requirePinConfirm}/>}
 {tab==='ledger'&&<><Page durationDays={durationDays} title="All activity" sub="A chronological register of every contribution and expense."/><section className="panel"><div className="tools"><div className="search"><Search/><input placeholder="Search activity" value={query} onChange={e=>setQuery(e.target.value)}/></div><button className="secondary" onClick={exportCsv}><Download/> Export CSV</button></div>{activity.filter(x=>(x.label+' '+(x.category||'')).toLowerCase().includes(query.toLowerCase())).map(x=><div className={`activity ${x.status==='void'?'is-void':''}`} key={x.id}><i>{x.type==='Contribution'?<ArrowDownLeft/>:<ReceiptIndianRupee/>}</i><div><b>{x.label}{x.status==='void'&&<span className="kh-void-tag">Void</span>}</b><small>{x.type} · {formatDisplayDate(x.date)||x.date} {x.day?'· Day '+x.day:''}</small></div><strong className={x.status==='void'?'':(x.type==='Contribution'||x.sign==='+'?'greenText':'')}>{x.sign!==undefined?x.sign:(x.type==='Contribution'?'+':'−')}{money(x.amount)}</strong></div>)}</section></>}
 {tab==='people'&&<><div className="heading"><Page durationDays={durationDays} title="Contributors" sub="Different amounts, one shared pool. No equal contribution assumption."/><button className="primary" onClick={()=>open('contribution')}><Plus/> Record contribution</button></div><div className="stats two"><Stat title="Total collected" value={money(pos.collected)} sub="All received contributions" Icon={HandCoins} tone="green"/><Stat title="Contributors" value={new Set(data.contributions.map(x=>x.name.toLowerCase())).size} sub="Unique recorded names" Icon={Users} tone="plum"/></div><section className="panel"><Panel title="Contribution register" sub="Individual entries into the common fund"/>{data.contributions.map(x=><div className="activity" key={x.id}><i><HandCoins/></i><div><b>{x.name}</b><small>{formatDisplayDate(x.date)||x.date} · {x.method}</small></div><strong className="greenText">+{money(x.amount)}</strong></div>)}{!data.contributions.length&&<Empty text="No contributions recorded yet."/>}</section></>}
 {tab==='report'&&<><Page durationDays={durationDays} title="The final hisab" sub="Collected, spent, remaining and day-wise cost transparency."/><section className="reportHero"><small>COMMON FUND BALANCE</small><b>{money(pos.balance)}</b><span>Total collected less fund-paid expenses</span></section><div className="stats"><Stat title="Total collected" value={money(pos.collected)} sub="Contributions" Icon={ArrowDownLeft} tone="green"/><Stat title="Total spent" value={money(pos.spent)} sub="Fund-paid expenses" Icon={ArrowUpRight} tone="coral"/><Stat title="Average / traveller" value={money(totalTripSpend/(data.travellers||1))} sub="Journey-wide estimate" Icon={Users} tone="plum"/><Stat title="Days closed" value={`${closedDaysCount} / ${durationDays}`} sub="Daily close-outs" Icon={CalendarDays} tone="gold"/></div><section className="panel"><Panel title="Day-wise hisab" sub="Daily spend and actual attendance"/>{rangeTabs}{visibleDays.map(d=>{const rows=journeyExpenses.filter(x=>x.day===d.day&&x.status!=='void'),t=sum(rows),h=Number(data.days[d.day]?.headcount??data.travellers);return <div className="reportrow" key={d.day}><b>Day {d.day}<small>{data.days[d.day]?.closed?'Closed':'Open'}{d.date?` · ${formatDisplayDate(d.date)}`:''}</small></b><span>{money(t)}</span><strong>{money(h?t/h:0)} / person</strong></div>})}</section><div className="exportBar"><button className="primary export" onClick={exportCsv}><Download/> Download complete CSV</button><button className="secondary export" onClick={()=>{const a=document.createElement('a');const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));a.href=url;a.download='jamath-backup.json';a.click();URL.revokeObjectURL(url)}}>Download JSON backup</button><button className="secondary export" onClick={()=>fileInputRef.current?.click()}><Upload size={15}/> Restore JSON backup</button></div></>}
 </div><nav className="bottom">{nav.map(([id,n,I])=><button className={tab===id?'active':''} onClick={()=>setTab(id)} key={id}><I/><small>{({home:'Home',calendar:'Days',ledger:'Activity',people:'People',khidmat:'Khidmat',report:'Hisab'})[id]}</small></button>)}</nav></main>
 {modal&&<Modal title={modal==='expense'?'Add expense':modal==='contribution'?'Record contribution':'Journey settings'} close={()=>setModal('')}><div className="formgrid">{modal==='settings'?<><div className="kh-span-full"><DurationPicker durationDays={form.durationDays??durationDays} onDurationChange={v=>setForm(f=>({...f,durationDays:v,journeyName:(!f.nameTouched&&v!=='')?defaultJourneyName(v):f.journeyName}))} startDate={form.startDate??data.startDate} onStartDateChange={v=>setForm(f=>({...f,startDate:v}))} disabled={!isAdmin}/></div><Field label="Journey name"><input disabled={!isAdmin} value={form.journeyName??data.journeyName} onChange={e=>setForm({...form,nameTouched:true,journeyName:e.target.value})}/></Field><Field label="Default travellers"><input disabled={!isAdmin} type="number" min="1" max="100" step="1" value={form.travellers??String(data.travellers)} onChange={e=>setForm({...form,travellers:e.target.value})}/></Field><div className="kh-span-full settingsBackupRow"><button type="button" className="secondary" onClick={()=>{setModal('');setCloudOpen(true)}}><Cloud size={15}/> {isCloudActive?'Manage cloud sync':'Connect Supabase cloud'}</button><button type="button" className="secondary" onClick={()=>fileInputRef.current?.click()}><Upload size={15}/> Restore JSON backup</button></div></>:modal==='contribution'?<><Field label="Contributor name"><input value={form.name||''} onChange={e=>setForm({...form,name:e.target.value})}/></Field><Field label="Amount received (₹)"><input type="number" min="0.01" step="0.01" inputMode="decimal" value={form.amount||''} onChange={e=>setForm({...form,amount:e.target.value})}/></Field><Field label="Method"><select value={form.method} onChange={e=>setForm({...form,method:e.target.value})}><option>Cash</option><option>UPI</option><option>Bank</option><option>Other</option></select></Field><Field label="Date"><input type="date" value={form.date||today()} onChange={e=>setForm({...form,date:e.target.value})}/></Field></>:<><Field label="Expense description"><input value={form.title||''} onChange={e=>setForm({...form,title:e.target.value})}/></Field><Field label="Amount (₹)"><input type="number" min="0.01" step="0.01" inputMode="decimal" value={form.amount||''} onChange={e=>setForm({...form,amount:e.target.value})}/></Field><Field label="Expense group"><select value={form.expenseGroup||'travel'} onChange={e=>setForm({...form,expenseGroup:e.target.value,category:e.target.value==='travel'?'Train ticket':e.target.value==='khidmat'?'Food & groceries':'Other'})}><option value="travel">Travel</option><option value="khidmat">Khidmat</option><option value="other">Other expenses</option></select></Field><Field label="Expense category"><select value={form.category} onChange={e=>setForm({...form,category:e.target.value})}>{cats.map(x=><option key={x}>{x}</option>)}</select></Field><Field label="Paid by"><input value={form.paidBy||''} onChange={e=>setForm({...form,paidBy:e.target.value})}/></Field><Field label="Paid from"><select value={form.paidFrom} onChange={e=>setForm({...form,paidFrom:e.target.value})}><option value="fund">Common fund</option><option value="personal">Personal (not yet reimbursed)</option></select></Field><Field label="Payment method"><select value={form.method} onChange={e=>setForm({...form,method:e.target.value})}><option>Cash</option><option>UPI</option><option>Bank</option><option>Card</option></select></Field><Field label="Date"><input type="date" value={form.date||today()} onChange={e=>setForm({...form,date:e.target.value})}/></Field></>}</div><div className="modalActions"><button className="secondary" onClick={()=>setModal('')}>Cancel</button><button className="primary" onClick={()=>modal==='settings'?submitSettings():add()}>{modal==='settings'?(isAdmin?'Save settings':'Done'):'Save entry'}</button></div></Modal>}
 {cloudOpen&&<CloudSyncModal close={()=>setCloudOpen(false)} user={cloudUser} activeJourney={activeJourney} syncStatus={pillState} syncError={syncError} lastSyncedAt={lastSyncedAt} localData={data} onSelectJourney={selectJourney} onRefresh={()=>activeJourney&&refreshCloud(activeJourney.id)} onSignedOut={()=>{writeCloudId('');setActiveJourney(null);setSyncStatus('local');setSyncError('');ping('Signed out. Sign in again to continue.')}} onNotify={ping} requirePinConfirm={requirePinConfirm}/>}
 {pendingRestore&&<Modal title="Restore JSON backup?" close={()=>setPendingRestore(null)}><p className="kh-confirm-copy">Replace all data on this device with <b>{pendingRestore.name}</b>? ({pendingRestore.data.contributions.length} contributions, {pendingRestore.data.expenses.length} expenses, {pendingRestore.data.khidmatDuties.length} Khidmat duties). Download a backup first if you want to keep current records.</p><div className="modalActions"><button className="secondary" onClick={()=>setPendingRestore(null)}>Cancel</button><button className="primary" onClick={confirmRestore}>Restore backup</button></div></Modal>}
 <PinConfirmModal user={cloudUser} request={pinRequest} onClose={()=>setPinRequest(null)}/>
 {toast&&<div className="toast"><Check size={16}/>{toast}</div>}</div>
}
function Panel({title,sub,action}){return <div className="panelTitle"><div><b>{title}</b><small>{sub}</small></div>{action}</div>}function Page({title,sub,durationDays=40}){return <div className="page"><label>JAMATH JOURNEY · {durationDays} {durationDays===1?'DAY':'DAYS'}</label><h1>{title}</h1><p>{sub}</p></div>}function Empty({text}){return <div className="empty"><ReceiptIndianRupee/><p>{text}</p></div>}

function CloudStatusPill({state='local',onClick}){
 const label={local:'Local',synced:'Synced',syncing:'Syncing',offline:'Offline',error:'Sync error'}[state]||'Local';
 return <button type="button" className={`syncPill state-${state}`} onClick={onClick} aria-label={`Cloud sync status: ${label}`}><i aria-hidden="true"/>{label}</button>;
}

function InstallPWA(){
 const [installPrompt,setInstallPrompt]=useState(null);
 const [installed,setInstalled]=useState(false);
 const [hint,setHint]=useState('');
 useEffect(()=>{
  const onBeforeInstall=e=>{e.preventDefault();setInstallPrompt(e)};
  const onInstalled=()=>{setInstalled(true);setInstallPrompt(null);setHint('')};
  if(window.matchMedia('(display-mode: standalone)').matches||window.navigator.standalone)setInstalled(true);
  window.addEventListener('beforeinstallprompt',onBeforeInstall);
  window.addEventListener('appinstalled',onInstalled);
  return()=>{window.removeEventListener('beforeinstallprompt',onBeforeInstall);window.removeEventListener('appinstalled',onInstalled)};
 },[]);
 if(installed) return null;
 const install=async()=>{
  if(!installPrompt){setHint('In Chrome, open ⋮ and choose Install app. If unavailable, choose Add to Home screen.');return}
  await installPrompt.prompt();
  const choice=await installPrompt.userChoice;
  if(choice.outcome==='accepted'){setInstallPrompt(null);setHint('Installing Jamath Hisab…')}
 };
 return <div className="installWrap"><button className="installButton" onClick={install}>Install app</button>{hint&&<button className="installHint" onClick={()=>setHint('')}>{hint} ×</button>}</div>
}
