import {sb} from './supa.js';
import {$,safe,fmtDate,icon} from './utils.js';
import {state} from './state.js';

// News from the admin: shown at the top of the dashboard and in the notification bell.
// Which news a person dismissed is kept in their account (table announcement_dismissals), so it stays dismissed after
// logging out, in another browser, on a phone and in the Android app. This browser keeps a copy too, so it also works offline.
const SHOW_DAYS=30,MAX_SHOWN=3;
const key=()=>'machika-news-x-'+(state.user?.id||'');
const readLocal=()=>{try{return new Set(JSON.parse(localStorage.getItem(key())||'[]'))}catch{return new Set()}};
const writeLocal=ids=>{try{localStorage.setItem(key(),JSON.stringify([...ids].slice(-200)))}catch{/* ignore */}};
const fresh=a=>Date.now()-new Date(a.created_at).getTime()<SHOW_DAYS*864e5;

let lastLoad=0;
let gone=new Set();   // news dismissed by the signed-in account: this browser's copy plus what the account remembers

export const recentNews=()=>state.news.filter(fresh);
export const dismissedNews=()=>gone;
const pending=()=>recentNews().filter(a=>!gone.has(a.id));

// What the account remembers. Never throws: when it cannot be read, this browser's own copy is used.
async function accountGone(){
  try{
    const {data,error}=await sb.from('announcement_dismissals').select('announcement_id').limit(1000);
    if(error){console.warn('Dismissed news could not load',error);return null}
    return new Set((data||[]).map(r=>r.announcement_id));
  }catch(err){console.warn('Dismissed news could not load',err);return null}
}

// Tells the account. Never throws: the dismissal still works in this browser, and the next load tries again.
async function saveGone(ids){
  const uid=state.user?.id,list=[...ids];
  if(!uid||!list.length) return;
  try{
    const {error}=await sb.from('announcement_dismissals').upsert(list.map(id=>({user_id:uid,announcement_id:id})),{onConflict:'user_id,announcement_id',ignoreDuplicates:true});
    if(error) console.warn('Dismissed news could not be saved',error);
  }catch(err){console.warn('Dismissed news could not be saved',err)}
}

export async function loadNews({force=false}={}){
  if(!state.user) return;
  if(!force&&Date.now()-lastLoad<60000) return;
  const uid=state.user.id;
  lastLoad=Date.now();
  // Only what every user sees. An admin can also read scheduled, archived and chosen-people announcements from this table.
  const [{data,error},remote]=await Promise.all([
    sb.from('announcements').select('id,title,body,created_at').eq('status','published').eq('audience','all').order('created_at',{ascending:false}).limit(20),
    accountGone()
  ]);
  if(state.user?.id!==uid) return;
  if(error){console.warn('News could not load',error);return}
  state.news=data||[];
  const local=readLocal();
  gone=new Set([...local,...(remote||[])]);
  if(remote){
    writeLocal(gone);
    // Dismissed in this browser before the account remembered it (an older version of the site, or no internet): tell the account.
    const shown=new Set(state.news.map(a=>a.id));
    const missing=[...local].filter(id=>shown.has(id)&&!remote.has(id));
    if(missing.length) saveGone(missing);
  }
  draw();
  document.dispatchEvent(new Event('notify:refresh'));
}

export function resetNews(){state.news=[];lastLoad=0;gone=new Set();draw()}

const card=a=>`<article class="news"><div><b>${safe(a.title)}</b><p>${safe(a.body)}</p><small>${safe(fmtDate(a.created_at))}</small></div><button type="button" data-news-x="${safe(a.id)}" aria-label="Dismiss this news">${icon('x')}</button></article>`;

function draw(){
  const host=$('newsList');
  if(!host) return;
  const all=pending();
  host.innerHTML=all.slice(0,MAX_SHOWN).map(card).join('')
    +(all.length>1?`<div class="news-all"><button type="button" class="link-btn" data-news-all>Dismiss all (${all.length})</button></div>`:'');
}

function dismiss(ids){
  if(!ids.length) return;
  ids.forEach(id=>gone.add(id));
  writeLocal(gone);
  draw();
  document.dispatchEvent(new Event('notify:refresh'));   // the bell shows dismissed news as read
  saveGone(ids);
}

export function initNews(){
  const host=$('newsList');
  if(!host) return;
  host.addEventListener('click',e=>{
    const one=e.target.closest('[data-news-x]');
    if(one){dismiss([one.dataset.newsX]);return}
    if(e.target.closest('[data-news-all]')) dismiss(pending().map(a=>a.id));
  });
  // Coming back to the tab: pick up anything new (at most once a minute).
  document.addEventListener('visibilitychange',()=>{if(!document.hidden) loadNews()});
}
