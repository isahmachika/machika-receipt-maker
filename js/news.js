import {sb} from './supa.js';
import {$,safe,icon} from './utils.js';
import {state} from './state.js';
import {catOf,priOf,priorityBadge,isExpired,announcementDetail,markAnnouncementOpened} from './announce.js';
import {relTime} from './timeago.js';

// News from the admin, shown as cards at the top of the dashboard. The full list (with search, filters and history) is in Notifications.
// Which news a person has read or dismissed is kept in their account, so it stays gone after logging out, in another browser,
// on a phone and in the Android app. Opening or dismissing a card marks the matching notification as read, and reading a
// notification anywhere removes its card here. This browser keeps a copy too, so it also works offline.
const SHOW_DAYS=30,MAX_SHOWN=3;
const COLS='id,title,body,created_at,published_at,category,priority,expires_at,image_path,attachment_path,attachment_name';
const RANK={urgent:0,important:1,normal:2};
const key=()=>'machika-news-x-'+(state.user?.id||'');
const readLocal=()=>{try{return new Set(JSON.parse(localStorage.getItem(key())||'[]'))}catch{return new Set()}};
const writeLocal=ids=>{try{localStorage.setItem(key(),JSON.stringify([...ids].slice(-200)))}catch{/* ignore */}};
const stamp=a=>a.published_at||a.created_at;
const fresh=a=>Date.now()-new Date(stamp(a)).getTime()<SHOW_DAYS*864e5&&!isExpired(a);

let lastLoad=0;
let gone=new Set();   // news this account has read or dismissed: this browser's copy plus what the account remembers

export const recentNews=()=>state.news.filter(fresh);
export const dismissedNews=()=>gone;
// Urgent first, then important, then the rest; newest first inside each group.
const pending=()=>recentNews().filter(a=>!gone.has(a.id)).sort((a,b)=>RANK[priOf(a.priority)]-RANK[priOf(b.priority)]||new Date(stamp(b))-new Date(stamp(a)));

// What the account remembers. Never throws: when it cannot be read, this browser's own copy is used.
async function accountGone(){
  try{
    const {data,error}=await sb.from('announcement_dismissals').select('announcement_id').limit(1000);
    if(error){console.warn('Dismissed news could not load',error);return null}
    return new Set((data||[]).map(r=>r.announcement_id));
  }catch(err){console.warn('Dismissed news could not load',err);return null}
}

// Tells the account (this also marks the matching notifications as read). Never throws: the dismissal still works in
// this browser, and the next load tries again.
async function saveGone(ids){
  const uid=state.user?.id,list=[...ids];
  if(!uid||!list.length) return false;
  try{
    const {error}=await sb.rpc('dismiss_announcements',{p_ids:list});
    if(!error) return true;
    console.warn('Dismissed news could not be saved with the notification system',error);
  }catch(err){console.warn('Dismissed news could not be saved with the notification system',err)}
  try{   // fallback: remember only the dismissal
    const {error}=await sb.from('announcement_dismissals').upsert(list.map(id=>({user_id:uid,announcement_id:id})),{onConflict:'user_id,announcement_id',ignoreDuplicates:true});
    if(error) console.warn('Dismissed news could not be saved',error);
    return !error;
  }catch(err){console.warn('Dismissed news could not be saved',err);return false}
}

export async function loadNews({force=false}={}){
  if(!state.user) return;
  if(!force&&Date.now()-lastLoad<60000) return;
  const uid=state.user.id;
  lastLoad=Date.now();
  // Only what every user sees. An admin can also read scheduled, archived and chosen-people announcements from this table.
  const [{data,error},remote]=await Promise.all([
    sb.from('announcements').select(COLS).eq('status','published').eq('audience','all').order('created_at',{ascending:false}).limit(20),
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

const longText=a=>String(a.body||'').length>140||String(a.body||'').includes('\n')||!!a.image_path||!!a.attachment_path;

function card(a){
  const c=catOf(a.category),p=priOf(a.priority);
  return `<article class="news tone-${c.tone} pr-${p}">`
    +`<div class="news-main" role="button" tabindex="0" data-news-open="${safe(a.id)}" aria-label="Open announcement: ${safe(a.title)}">`
    +`<span class="news-ico" aria-hidden="true">${icon(c.icon)}</span>`
    +`<div class="news-text"><div class="news-head"><b>${safe(a.title)}</b>${priorityBadge(p)}</div>`
    +`<p>${safe(a.body)}</p>`
    +`<small><span class="news-info"><span>${safe(c.label)}</span><time datetime="${safe(stamp(a))}">${safe(relTime(stamp(a)))}</time></span>${longText(a)?'<span class="news-more">Read more</span>':''}</small></div>`
    +`</div>`
    +`<button type="button" data-news-x="${safe(a.id)}" aria-label="Dismiss this announcement">${icon('x')}</button></article>`;
}

export const newsCard=card;   // the admin editor shows the same card as a preview

function draw(){
  const host=$('newsList');
  if(!host) return;
  const all=pending();
  host.innerHTML=all.slice(0,MAX_SHOWN).map(card).join('')
    +(all.length>1||all.length>MAX_SHOWN?`<div class="news-all">${all.length>MAX_SHOWN?'<a class="link-btn" href="/notifications" data-route="/notifications">See all notifications</a>':''}${all.length>1?`<button type="button" class="link-btn" data-news-all>Dismiss all (${all.length})</button>`:''}</div>`:'');
}

async function dismiss(ids){
  if(!ids.length) return;
  ids.forEach(id=>gone.add(id));
  writeLocal(gone);
  draw();
  document.dispatchEvent(new Event('notify:refresh'));
  if(await saveGone(ids)) document.dispatchEvent(new Event('notify:changed'));   // the bell and the Notifications page follow
}

// Opening the full announcement counts as reading it: the card goes away and the notification becomes read.
function openNews(id){
  const a=state.news.find(x=>x.id===id);
  if(!a) return;
  announcementDetail({...a,created_at:stamp(a)});
  gone.add(id);
  writeLocal(gone);
  draw();
  document.dispatchEvent(new Event('notify:refresh'));
  markAnnouncementOpened(id);
}

export function initNews(){
  const host=$('newsList');
  if(!host) return;
  host.addEventListener('click',e=>{
    const one=e.target.closest('[data-news-x]');
    if(one){dismiss([one.dataset.newsX]);return}
    if(e.target.closest('[data-news-all]')){dismiss(pending().map(a=>a.id));return}
    const main=e.target.closest('[data-news-open]');
    if(main) openNews(main.dataset.newsOpen);
  });
  host.addEventListener('keydown',e=>{
    if(e.key!=='Enter'&&e.key!==' ') return;
    const main=e.target.closest('[data-news-open]');
    if(!main||e.target!==main) return;
    e.preventDefault();
    openNews(main.dataset.newsOpen);
  });
  // Coming back to the tab: pick up anything new (at most once a minute).
  document.addEventListener('visibilitychange',()=>{if(!document.hidden) loadNews()});
  // The Notifications page read, unread or deleted an announcement: the dashboard cards follow.
  document.addEventListener('news:reload',()=>loadNews({force:true}));
  // Cards show a relative time ("Yesterday"); keep it fresh without a reload.
  setInterval(()=>{
    if(document.hidden||!state.user) return;
    host.querySelectorAll('time').forEach(t=>{const v=relTime(t.getAttribute('datetime'));if(v&&t.textContent!==v) t.textContent=v});
  },120000);
}
