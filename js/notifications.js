import {sb} from './supa.js';
import {$,qsa,safe,toast,errorText,icon,setBusy} from './utils.js';
import {state,profileOf} from './state.js';
import {go,currentPath} from './router.js';
import {lowStockItems} from './catalog.js';
import {relTime,fullTime,groupOf,GROUPS} from './timeago.js';
import {PRIORITIES,catOf,priOf,priorityBadge,announcementOf,announcementDetail,showDetail,initDetail} from './announce.js';

// The notification centre. Everything lives in the account (table app_notifications), so it is the same on every phone,
// computer and browser, and it is never cleared by logging out. This file shows it, and changes only what the person asks:
// read, unread, delete (with undo). The server creates the notifications (reports, debt reminders, payments, news, security).
const PAGE=30,POLL_MS=60000,MAX_LOADED=120;
const COLS='id,user_id,kind,title,body,route,created_at,read_at,announcement_id,priority,data,opened_at,updated_at';

const FILTERS=[
  {id:'all',label:'All'},
  {id:'unread',label:'Unread'},
  {id:'read',label:'Read'},
  {id:'reports',label:'Business reports',kinds:['daily_report']},
  {id:'payments',label:'Payments',kinds:['payment_received','receipt_created']},
  {id:'debts',label:'Debts',kinds:['debt_reminder']},
  {id:'announcements',label:'Announcements',kinds:['announcement']},
  {id:'account',label:'Account & security',kinds:['security','account']}
];

const KIND={
  daily_report:{label:'Daily report',icon:'trend',tone:'blue'},
  debt_reminder:{label:'Debt reminder',icon:'banknote',tone:'amber'},
  payment_received:{label:'Payment received',icon:'check-circle',tone:'green'},
  receipt_created:{label:'New receipt',icon:'file-plus',tone:'teal'},
  announcement:{label:'Announcement',icon:'megaphone',tone:'blue'},
  account:{label:'Account update',icon:'user',tone:'slate'},
  security:{label:'Security',icon:'shield',tone:'slate'},
  test:{label:'Test message',icon:'bell',tone:'slate'}
};

const EMPTY={
  all:['You are all caught up','Daily reports, debt reminders, payments and news from Machika will show up here.'],
  unread:['Nothing unread','You have read everything. New notifications will appear here.'],
  read:['No read notifications yet','Notifications you open are kept here.'],
  reports:['No daily reports yet','Your report arrives once a day, at the time you choose in Settings.'],
  payments:['No payment activity yet','You will be told when a customer pays and when you create a receipt.'],
  debts:['No debt reminders','When customers owe you money, a reminder shows up here.'],
  announcements:['No announcements','News from Machika, new features and offers will appear here.'],
  account:['No account or security notices','Sign-in alerts and important account notices will appear here.']
};

const S={
  uid:null,filter:'all',q:'',items:[],more:false,status:'idle',error:'',gen:0,
  counts:{total:0,unread:0,by_kind:{}},hidden:new Set(),fresh:new Set(),prefs:null,
  chan:null,poll:null,refreshTimer:null,undo:null,undoTimer:null,searchTimer:null,clock:null
};

const round2=n=>Math.round((Number(n)||0)*100)/100;
const owed=r=>round2(Math.max(0,(Number(r.total)||0)-(r.payment_status==='unpaid'?0:(Number(r.amount_paid)||0))));
const naira=n=>{const v=Number(n)||0;return '₦'+(Number.isInteger(v)?v.toLocaleString('en-NG'):v.toLocaleString('en-NG',{minimumFractionDigits:2,maximumFractionDigits:2}))};
const wait=ms=>new Promise(r=>setTimeout(r,ms));
// Reading or deleting an announcement here also takes its card off the dashboard, so the dashboard loads its cards again.
const newsChanged=()=>document.dispatchEvent(new Event('news:reload'));
const onPage=()=>currentPath()==='/notifications';
const tzOffset=()=>-new Date().getTimezoneOffset();

function viewOf(n){
  if(n.kind==='announcement'){const c=catOf(n.data&&n.data.category);return {label:c.label,icon:c.icon,tone:c.tone}}
  if(n.kind==='security'){const p=priOf(n.priority);return {label:'Security',icon:'shield',tone:p==='urgent'?'red':p==='important'?'amber':'slate'}}
  return KIND[n.kind]||{label:'Notification',icon:'bell',tone:'slate'};
}

/* ---------- The bell: the unread number comes from the account, so it is the same everywhere ---------- */
function setBadge(n){
  const dot=$('bellDot'),btn=$('bellBtn');
  if(!dot||!btn) return;
  const v=Math.max(0,Number(n)||0);
  dot.hidden=!v;
  dot.textContent=v>99?'99+':String(v);
  btn.setAttribute('aria-label',v?`Notifications, ${v} unread`:'Notifications');
}

async function refreshCounts(){
  const uid=S.uid;
  if(!uid) return;
  try{
    const {data,error}=await sb.rpc('notification_counts');
    if(error) throw error;
    if(S.uid!==uid||!data) return;
    S.counts={total:Number(data.total)||0,unread:Number(data.unread)||0,by_kind:data.by_kind||{}};
  }catch(err){
    console.warn('Notification counts could not load',err);
    try{   // the lighter number is enough for the bell
      const {data,error}=await sb.rpc('my_unread_count');
      if(error||S.uid!==uid||typeof data!=='number') return;
      S.counts.unread=data;
    }catch{return}
  }
  setBadge(S.counts.unread);
  drawChips();drawHead();
}

// A change made here, moved into the numbers at once (the server numbers replace them a moment later).
function bumpUnread(n,delta){
  S.counts.unread=Math.max(0,S.counts.unread+delta);
  const k=S.counts.by_kind[n.kind]||(S.counts.by_kind[n.kind]={total:0,unread:0});
  k.unread=Math.max(0,(k.unread||0)+delta);
  setBadge(S.counts.unread);drawChips();drawHead();
}

/* ---------- Loading the list ---------- */
// Characters that mean something to the search syntax are removed; commas and dots stay (amounts like 15,250).
const cleanTerm=s=>String(s||'').replace(/[%_*\\"]/g,' ').replace(/\s+/g,' ').trim().slice(0,60);

async function fetchRows(from,to){
  let q=sb.from('app_notifications').select(COLS).eq('user_id',S.uid).is('deleted_at',null)
    .order('created_at',{ascending:false}).order('id',{ascending:false}).range(from,to);
  const f=FILTERS.find(x=>x.id===S.filter);
  if(f&&f.kinds) q=q.in('kind',f.kinds);
  if(S.filter==='unread') q=q.is('read_at',null);
  if(S.filter==='read') q=q.not('read_at','is',null);
  const t=cleanTerm(S.q);
  if(t) q=q.or(`title.ilike."*${t}*",body.ilike."*${t}*"`);
  const {data,error}=await q;
  if(error) throw error;
  return data||[];
}

async function load({silent=false,append=false}={}){
  const uid=S.uid;
  if(!uid) return;
  const gen=++S.gen;
  if(!silent&&!append){S.status='loading';S.error='';S.items=[];S.more=false;render()}
  try{
    const have=S.items.length;
    const size=append?PAGE:silent?Math.min(Math.max(PAGE,have),MAX_LOADED):PAGE;
    const from=append?have:0;
    const rows=(await fetchRows(from,from+size-1)).filter(r=>!S.hidden.has(r.id));
    if(gen!==S.gen||uid!==S.uid) return;
    if(append){
      const known=new Set(S.items.map(x=>x.id));
      S.items=S.items.concat(rows.filter(r=>!known.has(r.id)));
    }else{
      if(silent&&have){const known=new Set(S.items.map(x=>x.id));rows.forEach(r=>{if(!known.has(r.id)) S.fresh.add(r.id)})}
      S.items=rows;
    }
    S.more=rows.length>=size;
    S.status='ready';S.error='';
    render();
  }catch(err){
    if(gen!==S.gen||uid!==S.uid) return;
    if(silent){console.warn('Notifications could not refresh',err);return}
    S.status='error';S.error=errorText(err,'Your notifications could not be loaded.');
    render();
  }
}

/* ---------- Drawing ---------- */
function skeleton(){
  return Array.from({length:4},()=>'<div class="nc-card nc-skel" aria-hidden="true"><span class="nc-tile"></span><div class="nc-body"><i class="sk sk-t"></i><i class="sk sk-l"></i><i class="sk sk-l s"></i><i class="sk sk-m"></i></div></div>').join('');
}

function cardHtml(n){
  const v=viewOf(n),unread=!n.read_at,pri=priOf(n.priority);
  const long=n.kind==='announcement'||n.kind==='account'||n.kind==='test'||n.kind==='security';
  const touched=(n.kind==='debt_reminder'||n.kind==='announcement')&&n.updated_at&&new Date(n.updated_at)-new Date(n.created_at)>60e3;
  return `<article class="nc-card tone-${v.tone} pr-${pri}${unread?' is-unread':''}${long?' is-long':''}${S.fresh.has(n.id)?' is-fresh':''}" data-id="${safe(n.id)}" data-kind="${safe(n.kind)}">`
    +`<div class="nc-hit" role="button" tabindex="0">`
    +`<span class="nc-tile" aria-hidden="true">${icon(v.icon)}</span>`
    +`<div class="nc-body"><div class="nc-titleline"><h3 class="nc-title">${unread?'<span class="sr-only">Unread. </span>':''}${safe(n.title)}</h3>${priorityBadge(pri)}</div>`
    +`<p class="nc-text">${safe(n.body)}</p>`
    +`<div class="nc-meta"><span class="nc-cat">${safe(v.label)}</span><time class="nc-time" datetime="${safe(n.created_at)}" title="${safe(fullTime(n.created_at))}">${safe(relTime(n.created_at))}</time>${touched?`<span class="nc-upd">Updated ${safe(relTime(n.updated_at))}</span>`:''}</div></div>`
    +`<div class="nc-side">${unread?'<span class="nc-dot" role="img" aria-label="Unread"></span>':''}${icon('chevron-right','nc-chev')}</div>`
    +`</div>`
    +`<div class="nc-actions"><button type="button" class="nc-act" data-act="toggle" aria-label="${unread?'Mark as read':'Mark as unread'}" title="${unread?'Mark as read':'Mark as unread'}">${icon(unread?'check':'mail')}</button>`
    +`<button type="button" class="nc-act danger" data-act="delete" aria-label="Delete notification" title="Delete">${icon('trash')}</button></div>`
    +`</article>`;
}

function emptyHtml(){
  const t=cleanTerm(S.q);
  if(t) return `<div class="nc-empty">${icon('search')}<b>No results for "${safe(t)}"</b><span>Try a different word, or clear the search to see everything.</span><button type="button" class="btn" data-clear-search>Clear search</button></div>`;
  const [h,p]=EMPTY[S.filter]||EMPTY.all;
  return `<div class="nc-empty">${icon(S.filter==='all'||S.filter==='unread'?'inbox':'bell')}<b>${safe(h)}</b><span>${safe(p)}</span></div>`;
}

function render(){
  const host=$('ncList');
  if(!host) return;
  host.setAttribute('aria-busy',S.status==='loading'?'true':'false');
  const more=$('ncMore');
  if(S.status==='loading'||S.status==='idle'){host.innerHTML=skeleton();if(more) more.hidden=true;return}
  if(S.status==='error'&&!S.items.length){
    host.innerHTML=`<div class="nc-empty nc-error" role="alert">${icon('alert')}<b>We could not load your notifications</b><span>${safe(S.error)}</span><button type="button" class="btn btn-primary" data-retry>Try again</button></div>`;
    if(more) more.hidden=true;
    return;
  }
  const rows=S.items.filter(n=>!S.hidden.has(n.id));
  if(!rows.length){host.innerHTML=emptyHtml();if(more) more.hidden=true;return}
  const now=new Date(),groups=new Map(GROUPS.map(g=>[g,[]]));
  rows.forEach(n=>groups.get(groupOf(n.created_at,now)).push(n));
  host.innerHTML=GROUPS.filter(g=>groups.get(g).length).map(g=>`<section class="nc-group" aria-label="${g}"><h3 class="nc-group-title">${g}</h3>${groups.get(g).map(cardHtml).join('')}</section>`).join('');
  S.fresh.clear();
  if(more) more.hidden=!S.more;
}

function drawChips(){
  const host=$('ncFilters');
  if(!host) return;
  const by=S.counts.by_kind||{};
  host.innerHTML=FILTERS.map(f=>{
    const n=f.id==='unread'?S.counts.unread:f.kinds?f.kinds.reduce((s,k)=>s+((by[k]&&by[k].unread)||0),0):0;
    const on=f.id===S.filter;
    return `<button type="button" class="nc-chip${on?' is-active':''}" data-filter="${f.id}" aria-pressed="${on}">${safe(f.label)}${n?`<span class="nc-count" aria-label="${n} unread">${n>99?'99+':n}</span>`:''}</button>`;
  }).join('');
}

function drawHead(){
  const b=$('ncReadAll');
  if(b) b.disabled=!S.counts.unread;
}

function attentionItems(){
  const out=[];
  if(!state.user) return out;
  const p=profileOf(state.user);
  if(!(p.business&&p.phone&&p.address)) out.push({icon:'store',title:'Finish your business profile',text:'Add your shop name, phone and address so they appear on every receipt.',href:'/profile'});
  if(state.receiptsLoaded){
    const rows=state.owing.filter(r=>r.doc_type!=='quote').map(owed).filter(b=>b>0);
    if(rows.length){
      const total=round2(rows.reduce((s,b)=>s+b,0));
      out.push({icon:'banknote',title:naira(total)+' still owed to you',text:`${rows.length} receipt${rows.length===1?'':'s'} ${rows.length===1?'has':'have'} a balance to collect.`,href:'/money'});
    }
  }
  const low=lowStockItems();
  if(low.length){
    const shown=low.slice(0,3).map(x=>`${x.name} (${x.left<=0?'out':x.left})`).join(', ');
    out.push({icon:'alert',title:`${low.length} item${low.length===1?' is':'s are'} running low`,text:shown+(low.length>3?` and ${low.length-3} more`:''),href:'/profile'});
  }
  return out;
}

// Things that need you right now, worked out from your business data each time (they are not saved notifications).
function drawAttention(){
  const host=$('ncAttention');
  if(!host) return;
  const items=(S.filter==='all'&&!cleanTerm(S.q))?attentionItems():[];
  host.hidden=!items.length;
  host.innerHTML=items.length
    ?'<h3 class="nc-group-title">Needs your attention</h3>'+items.map(i=>`<a class="nc-attn" href="${i.href}" data-route="${i.href}"><span class="nc-tile mini" aria-hidden="true">${icon(i.icon)}</span><span class="nc-body"><b>${safe(i.title)}</b><span>${safe(i.text)}</span></span>${icon('chevron-right','nc-chev')}</a>`).join('')
    :'';
}

function tickTimes(){
  qsa('.nc-time').forEach(t=>{const v=relTime(t.getAttribute('datetime'));if(v&&t.textContent!==v) t.textContent=v});
}

/* ---------- Changing things ---------- */
const byId=id=>S.items.find(x=>x.id===id);

function leave(id){
  const el=document.querySelector(`.nc-card[data-id="${CSS.escape(id)}"]`);
  if(!el) return Promise.resolve();
  el.classList.add('is-leaving');
  return wait(190);
}

async function setRead(ids,read){
  const targets=S.items.filter(x=>ids.includes(x.id)&&!!x.read_at===!read);
  if(!targets.length) return;
  const stamp=new Date().toISOString();
  targets.forEach(n=>{n.read_at=read?stamp:null;bumpUnread(n,read?-1:1)});
  if((S.filter==='unread'&&read)||(S.filter==='read'&&!read)){
    await Promise.all(targets.map(n=>leave(n.id)));
    S.items=S.items.filter(x=>!targets.includes(x));
  }
  render();
  try{
    const {error}=await sb.rpc(read?'mark_notifications_read':'mark_notifications_unread',{p_ids:targets.map(n=>n.id)});
    if(error) throw error;
    if(targets.some(n=>n.announcement_id||n.kind==='security')) newsChanged();   // the dashboard card follows
  }catch(err){
    toast(errorText(err,read?'Could not mark it as read.':'Could not mark it as unread.'),'error');
    load({silent:true});
  }
  refreshCounts();
}

async function markAll(){
  if(!S.counts.unread) return;
  const btn=$('ncReadAll');
  setBusy(btn,true);
  try{
    const {error}=await sb.rpc('mark_notifications_read',{p_ids:null});
    if(error) throw error;
    const stamp=new Date().toISOString();
    S.items.forEach(n=>{if(!n.read_at) n.read_at=stamp});
    S.counts.unread=0;
    Object.values(S.counts.by_kind).forEach(k=>{k.unread=0});
    setBadge(0);
    if(S.filter==='unread'){S.items=[];S.more=false}
    drawChips();render();
    toast('All notifications are marked as read.','success',3500);
    newsChanged();
  }catch(err){
    toast(errorText(err,'Could not mark everything as read.'),'error');
  }finally{setBusy(btn,false);drawHead()}
  refreshCounts();
}

async function remove(id){
  const n=byId(id);
  if(!n) return;
  await leave(id);
  S.hidden.add(id);
  S.items=S.items.filter(x=>x.id!==id);
  if(!n.read_at) bumpUnread(n,-1);
  render();
  try{
    const {error}=await sb.rpc('delete_notifications',{p_ids:[id]});
    if(error) throw error;
    showUndo(id);
    if(n.announcement_id||n.kind==='security') newsChanged();
  }catch(err){
    S.hidden.delete(id);
    toast(errorText(err,'Could not delete it.'),'error');
    load({silent:true});
  }
  refreshCounts();
}

function showUndo(id){
  const ids=[...(S.undo?S.undo.ids:[]),id];
  S.undo={ids};
  $('ncUndoText').textContent=ids.length===1?'Notification deleted.':`${ids.length} notifications deleted.`;
  $('ncUndo').hidden=false;
  clearTimeout(S.undoTimer);
  S.undoTimer=setTimeout(hideUndo,8000);
}
function hideUndo(){
  S.undo=null;clearTimeout(S.undoTimer);
  const u=$('ncUndo');
  if(u) u.hidden=true;
}
async function undoDelete(){
  const u=S.undo;
  if(!u) return;
  hideUndo();
  try{
    const {error}=await sb.rpc('restore_notifications',{p_ids:u.ids});
    if(error) throw error;
    u.ids.forEach(id=>S.hidden.delete(id));
    toast(u.ids.length===1?'Notification restored.':'Notifications restored.','success',3000);
    await load({silent:true});
    refreshCounts();
  }catch(err){toast(errorText(err,'Could not restore it.'),'error')}
}

/* ---------- Opening a notification ---------- */
// "Label: value" lines (the daily report) as a small table, plus this month's figures when the server saved them.
function reportRows(n){
  const rows=[];
  String(n.body||'').split('\n').forEach(line=>{
    const m=/^([^:]{1,40}):\s*(.+)$/.exec(line.trim());
    if(m) rows.push([m[1],m[2]]);
  });
  const d=n.data||{};
  if(d.month_sales!=null){
    const sales=Number(d.month_sales)||0,exp=Number(d.month_expenses)||0;
    rows.push(['Sales this month',naira(sales)]);
    if(exp>0){rows.push(['Expenses this month',naira(exp)]);rows.push(['Profit this month',naira(sales-exp)])}
  }
  return rows;
}

function simpleDetail(n,actions=[]){
  const v=viewOf(n),pri=priOf(n.priority);
  showDetail({
    tone:v.tone,iconName:v.icon,
    badges:[{text:v.label,cls:'cat tone-'+v.tone},...(pri==='normal'?[]:[{text:PRIORITIES[pri].label,cls:'pr-'+pri}])],
    title:n.title,when:fullTime(n.created_at),bodyHtml:`<p class="detail-text">${safe(n.body)}</p>`,actions
  });
}

function showReport(n){
  const rows=reportRows(n);
  showDetail({
    tone:'blue',iconName:'trend',badges:[{text:'Daily report',cls:'cat tone-blue'}],
    title:n.title,when:fullTime(n.created_at),
    bodyHtml:rows.length?`<dl class="detail-rows">${rows.map(([a,b])=>`<div><dt>${safe(a)}</dt><dd>${safe(b)}</dd></div>`).join('')}</dl>`:`<p class="detail-text">${safe(n.body)}</p>`,
    actions:[{label:'Open sales report',primary:true,run:()=>{go('/dashboard');setTimeout(()=>{const el=$('reportPanel');if(el) el.scrollIntoView({behavior:'smooth',block:'start'})},120)}}]
  });
}

async function openReceipt(n){
  const id=n.data&&n.data.receipt_id;
  if(!id){go('/my-receipts');return}
  let r=[...state.receipts,...state.owing].find(x=>String(x.id)===String(id));
  if(!r){
    const {data,error}=await sb.from('receipts').select('*').eq('id',id).eq('user_id',state.user.id).maybeSingle();
    if(error) throw error;
    r=data;
  }
  if(!r){toast('That receipt was deleted, so it cannot be opened.','info',6000);go('/my-receipts');return}
  document.dispatchEvent(new CustomEvent('receipt:open',{detail:r}));
}

async function openItem(id){
  const n=byId(id);
  if(!n) return;
  if(!n.read_at){n.read_at=new Date().toISOString();bumpUnread(n,-1);render()}
  sb.rpc('open_notification',{p_id:n.id}).then(({error})=>{
    if(error) console.warn('Could not record that the notification was opened',error);
    if(n.announcement_id||n.kind==='security') newsChanged();
    refreshCounts();
  },err=>console.warn('Could not record that the notification was opened',err));
  try{
    switch(n.kind){
      case 'daily_report': showReport(n);break;
      case 'debt_reminder': go('/money');break;
      case 'payment_received':
      case 'receipt_created': await openReceipt(n);break;
      case 'announcement': announcementDetail(announcementOf(n));break;
      case 'security': simpleDetail(n,[{label:'Review my account',primary:true,run:()=>go('/account')}]);break;
      default: simpleDetail(n);
    }
  }catch(err){toast(errorText(err,'Could not open it.'),'error')}
}

/* ---------- Settings ---------- */
const PREF_IDS=['prefReport','prefReportTime','prefDebt','prefDebtEvery','prefPay','prefNews','prefSec'];

function fillPrefs(p){
  $('prefReport').checked=!!p.daily_report;
  $('prefReportTime').value=p.report_time||'20:00';
  $('prefDebt').checked=!!p.debt_reminders;
  $('prefDebtEvery').value=String(p.debt_every_days||1);
  $('prefPay').checked=!!p.payments;
  $('prefNews').checked=!!p.announcements;
  $('prefSec').checked=!!p.security;
  $('prefReportTime').disabled=!p.daily_report;
  $('prefDebtEvery').disabled=!p.debt_reminders;
}

function prefsStatus(text,isError=false){
  const el=$('prefsStatus');
  el.textContent=text;
  el.className='status'+(isError?' error':'');
}

async function loadPrefs(){
  const d=$('prefsDialog');
  PREF_IDS.forEach(id=>{$(id).disabled=true});
  prefsStatus('Loading your settings...');
  try{
    const {data,error}=await sb.rpc('get_notification_prefs',{p_tz_offset_min:tzOffset()});
    if(error) throw error;
    S.prefs=data;
    PREF_IDS.forEach(id=>{$(id).disabled=false});
    fillPrefs(data);
    prefsStatus('');
  }catch(err){
    if(d.open) prefsStatus(errorText(err,'Your settings could not be loaded.'),true);
  }
}

async function savePref(params){
  PREF_IDS.forEach(id=>{$(id).disabled=true});
  prefsStatus('Saving...');
  try{
    const {data,error}=await sb.rpc('set_notification_prefs',params);
    if(error) throw error;
    S.prefs=data;
    PREF_IDS.forEach(id=>{$(id).disabled=false});
    fillPrefs(data);
    prefsStatus('Saved.');
  }catch(err){
    PREF_IDS.forEach(id=>{$(id).disabled=false});
    if(S.prefs) fillPrefs(S.prefs);   // put the control back to what the account really has
    prefsStatus(errorText(err,'That setting could not be saved.'),true);
  }
}

function openSettings(){
  const d=$('prefsDialog');
  if(!d||typeof d.showModal!=='function') return;
  if(S.prefs) fillPrefs(S.prefs);
  d.showModal();
  loadPrefs();
}

/* ---------- Staying up to date ---------- */
function unsubscribe(){
  try{if(S.chan&&sb.removeChannel) sb.removeChannel(S.chan)}catch(e){console.warn('Live updates could not stop',e)}
  S.chan=null;
}

function subscribe(){
  unsubscribe();
  const uid=S.uid;
  if(!uid||typeof sb.channel!=='function') return;
  try{
    S.chan=sb.channel('notifications-'+uid)
      .on('postgres_changes',{event:'*',schema:'public',table:'app_notifications',filter:'user_id=eq.'+uid},payload=>{
        const row=payload&&payload.new;
        if(payload&&payload.eventType==='INSERT'&&row&&row.title&&row.kind!=='test'&&!onPage()&&!document.hidden) toast(row.title,'info',6000);
        scheduleRefresh();
      })
      .subscribe();
  }catch(err){console.warn('Live notification updates are not available; the page refreshes by itself every minute.',err)}
}

// Saving a receipt or recording a payment can create a notification on the server (the bell is updated at once, without
// waiting for the live connection or the next minute).
let countsTimer=null;
function countsSoon(){
  clearTimeout(countsTimer);
  countsTimer=setTimeout(()=>{if(S.uid) refreshCounts()},700);
}

function scheduleRefresh(){
  clearTimeout(S.refreshTimer);
  S.refreshTimer=setTimeout(()=>{
    if(!S.uid) return;
    refreshCounts();
    if(onPage()) load({silent:true});
  },500);
}

function tick(){
  if(!S.uid||document.hidden) return;
  refreshCounts();
  if(onPage()) load({silent:true});
}

export function startNotifications(){
  stopNotifications();
  if(!state.user) return;
  S.uid=state.user.id;
  refreshCounts();
  subscribe();
  S.poll=setInterval(tick,POLL_MS);
  S.clock=setInterval(()=>{if(!document.hidden&&onPage()) tickTimes()},POLL_MS);
  // Creates the default settings and tells the server this person's time zone, so reports arrive at the right local time.
  sb.rpc('get_notification_prefs',{p_tz_offset_min:tzOffset()}).then(({data,error})=>{
    if(error){console.warn('Notification settings could not load',error);return}
    if(S.uid===state.user?.id) S.prefs=data;
  },err=>console.warn('Notification settings could not load',err));
}

export function stopNotifications(){
  clearInterval(S.poll);clearInterval(S.clock);clearTimeout(S.refreshTimer);clearTimeout(S.searchTimer);clearTimeout(countsTimer);
  S.poll=null;S.clock=null;
  unsubscribe();
  hideUndo();
  S.gen++;
  Object.assign(S,{uid:null,filter:'all',q:'',items:[],more:false,status:'idle',error:'',counts:{total:0,unread:0,by_kind:{}},prefs:null});
  S.hidden=new Set();S.fresh=new Set();
  setBadge(0);
  for(const id of ['ncList','ncAttention','ncFilters']){const el=$(id);if(el) el.innerHTML=''}
}

// The page was opened (or opened again): start from "All" with a fresh list.
export function showNotifications(){
  if(!S.uid) return;
  S.filter='all';S.q='';
  const s=$('ncSearch');
  if(s) s.value='';
  hideUndo();
  drawChips();drawHead();drawAttention();
  load();
  refreshCounts();
}

export function initNotifications(){
  if(!$('bellBtn')) return;
  initDetail();
  $('ncFilters').addEventListener('click',e=>{
    const b=e.target.closest('[data-filter]');
    if(!b||b.dataset.filter===S.filter) return;
    S.filter=b.dataset.filter;
    drawChips();drawAttention();load();
  });
  $('ncSearch').addEventListener('input',()=>{
    clearTimeout(S.searchTimer);
    S.searchTimer=setTimeout(()=>{
      const v=$('ncSearch').value;
      if(cleanTerm(v)===cleanTerm(S.q)) return;
      S.q=v;drawAttention();load();
    },300);
  });
  $('ncReadAll').addEventListener('click',markAll);
  $('ncSettings').addEventListener('click',openSettings);
  $('ncMoreBtn').addEventListener('click',()=>load({append:true}));
  $('ncUndoBtn').addEventListener('click',undoDelete);
  $('ncList').addEventListener('click',e=>{
    if(e.target.closest('[data-retry]')){load();return}
    if(e.target.closest('[data-clear-search]')){$('ncSearch').value='';S.q='';drawAttention();load();return}
    const card=e.target.closest('.nc-card');
    if(!card||card.classList.contains('nc-skel')) return;
    const act=e.target.closest('[data-act]');
    if(act){
      const n=byId(card.dataset.id);
      if(!n) return;
      if(act.dataset.act==='delete') remove(n.id); else setRead([n.id],!n.read_at);
      return;
    }
    if(e.target.closest('.nc-hit')) openItem(card.dataset.id);
  });
  $('ncList').addEventListener('keydown',e=>{
    if(e.key!=='Enter'&&e.key!==' ') return;
    const hit=e.target.closest('.nc-hit');
    if(!hit||e.target!==hit) return;
    e.preventDefault();
    openItem(hit.closest('.nc-card').dataset.id);
  });

  // Settings: every change is saved at once.
  $('prefReport').addEventListener('change',e=>savePref({p_daily_report:e.target.checked}));
  $('prefReportTime').addEventListener('change',e=>{if(e.target.value) savePref({p_report_time:e.target.value})});
  $('prefDebt').addEventListener('change',e=>savePref({p_debt_reminders:e.target.checked}));
  $('prefDebtEvery').addEventListener('change',e=>savePref({p_debt_every_days:Number(e.target.value)}));
  $('prefPay').addEventListener('change',e=>savePref({p_payments:e.target.checked}));
  $('prefNews').addEventListener('change',e=>savePref({p_announcements:e.target.checked}));
  $('prefSec').addEventListener('change',e=>savePref({p_security:e.target.checked}));
  $('prefsClose').addEventListener('click',()=>$('prefsDialog').close());
  $('prefsDone').addEventListener('click',()=>$('prefsDialog').close());

  document.addEventListener('notify:refresh',drawAttention);   // owed / low stock / profile changed
  document.addEventListener('notify:changed',scheduleRefresh);  // something changed in the account (news read, dismissed, ...)
  document.addEventListener('receipts:updated',countsSoon);     // a receipt or a payment was saved
  document.addEventListener('visibilitychange',()=>{if(!document.hidden) tick()});
  window.addEventListener('online',tick);
  window.addEventListener('focus',tick);
  drawChips();
}
