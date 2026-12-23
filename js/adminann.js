import {sb} from './supa.js';
import {SUPABASE_URL,SUPABASE_PUBLISHABLE_KEY} from './config.js';
import {$,qsa,safe,toast,confirmAction,errorText,icon,setBusy} from './utils.js';
import {CATEGORIES,catOf,priOf,priorityBadge,mediaUrl,isExpired} from './announce.js';
import {fullTime,dateOnly} from './timeago.js';
import {loadNews,newsCard} from './news.js';

// Super admin: the announcement manager. Everything here is checked again by the server (every function refuses anyone who
// is not an admin), so this screen is only a convenient way to use those functions.
const BOT_URL=SUPABASE_URL+'/functions/v1/rapid-handler';
const MAX_BYTES=5*1024*1024;
const BUCKET='announcement-media';
const FILTERS=[['published','Published'],['scheduled','Scheduled'],['archived','Archived'],['all','All']];
const IMAGE_EXT={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif'};

const M={
  filter:'published',items:[],status:'idle',error:'',setStatus:()=>{},
  editing:null,chosen:new Map(),usersTimer:null,usersGen:0,
  image:{file:null,path:null,remove:false,url:''},
  doc:{file:null,path:null,name:null,remove:false}
};

const uid=()=>(window.crypto&&crypto.randomUUID?crypto.randomUUID():String(Date.now())+'-'+Math.random().toString(16).slice(2,10));
const num=n=>(Number(n)||0).toLocaleString('en-NG');
const pad=n=>String(n).padStart(2,'0');
// <input type="datetime-local"> works in local time without a zone
const toLocalInput=v=>{if(!v) return '';const d=new Date(v);return isNaN(d)?'':`${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`};
const fromLocalInput=v=>{if(!v) return null;const d=new Date(v);return isNaN(d)?null:d.toISOString()};

/* ---------- Telegram (the bot sends it to people who linked their account) ---------- */
async function broadcastToTelegram(id){
  const {data,error}=await sb.auth.getSession();
  if(error||!data.session) throw new Error('Please log in again.');
  const response=await fetch(BOT_URL,{
    method:'POST',
    headers:{'Content-Type':'application/json','apikey':SUPABASE_PUBLISHABLE_KEY,'Authorization':'Bearer '+data.session.access_token},
    body:JSON.stringify({action:'broadcast',id})
  });
  let result={};
  try{result=await response.json()}catch{}
  if(!response.ok||!result.ok) throw Object.assign(new Error(typeof result.error==='string'&&result.error?result.error:'The Telegram bot did not accept it.'),{status:response.status});
  return result;
}
const tgMessage=r=>`Sent to ${r.sent} Telegram chat${r.sent===1?'':'s'}`+(r.failed?` (${r.failed} could not be reached)`:'')+'.';

/* ---------- The list ---------- */
const statusBadge=a=>`<span class="badge st-${safe(a.status)}">${a.status==='published'?'Published':a.status==='scheduled'?'Scheduled':'Archived'}</span>`;

function audienceText(a){
  return a.audience==='all'?'Everyone':`${num(a.target_count)} selected ${a.target_count===1?'person':'people'}`;
}

function whenText(a){
  if(a.status==='scheduled') return 'Goes out '+fullTime(a.publish_at);
  if(a.status==='archived') return 'Archived '+fullTime(a.archived_at)+(a.published_at?' (published '+dateOnly(a.published_at)+')':'');
  return 'Published '+fullTime(a.published_at||a.created_at);
}

function cardHtml(a){
  const c=catOf(a.category),p=priOf(a.priority),done=isExpired(a);
  const tg=a.telegram_sent_at?`Sent to ${num(a.telegram_count)} Telegram chat${a.telegram_count===1?'':'s'}`:'Not sent to Telegram';
  const buttons=[
    `<button type="button" class="btn btn-sm" data-am="edit" data-id="${safe(a.id)}">${icon('pencil')}Edit</button>`,
    a.status==='scheduled'?`<button type="button" class="btn btn-sm btn-primary" data-am="publish_now" data-id="${safe(a.id)}">${icon('send')}Publish now</button>`:'',
    a.status==='published'?`<button type="button" class="btn btn-sm" data-am="archive" data-id="${safe(a.id)}">${icon('archive')}Archive</button>`:'',
    a.status==='archived'?`<button type="button" class="btn btn-sm" data-am="restore" data-id="${safe(a.id)}">${icon('refresh')}Restore</button>`:'',
    a.status==='published'&&a.audience==='all'&&!a.telegram_sent_at?`<button type="button" class="btn btn-sm" data-am="telegram" data-id="${safe(a.id)}">${icon('send')}Send to Telegram</button>`:'',
    `<button type="button" class="btn btn-sm btn-danger" data-am="delete" data-id="${safe(a.id)}">${icon('trash')}Delete</button>`
  ].join('');
  const phone=a.recipients?`Phone alerts: ${num(a.pushed)} sent`+(a.failed?`, ${num(a.failed)} failed`:'')+(a.no_device?`, ${num(a.no_device)} without the app`:'')+(a.waiting?`, ${num(a.waiting)} waiting`:''):'';
  return `<article class="am-card tone-${c.tone}${a.status==='archived'?' is-archived':''}" data-id="${safe(a.id)}">`
    +`<div class="am-head"><span class="nc-tile" aria-hidden="true">${icon(c.icon)}</span><div style="min-width:0;flex:1"><h3 class="am-title">${safe(a.title)}</h3>`
    +`<div class="am-badges">${statusBadge(a)}<span class="badge cat tone-${c.tone}">${safe(c.long)}</span>${priorityBadge(p)}${done?'<span class="badge pr-expired">Expired</span>':''}</div></div></div>`
    +`<p class="am-text">${safe(a.body)}</p>`
    +`<div class="am-meta"><span>${icon('users')}${safe(audienceText(a))}</span><span>${icon('clock')}${safe(whenText(a))}</span>`
    +(a.expires_at?`<span>${icon('calendar')}${done?'Expired ':'Expires '}${safe(dateOnly(a.expires_at))}</span>`:'')
    +(a.image_path?`<span>${icon('image')}Picture</span>`:'')+(a.attachment_path?`<span>${icon('paperclip')}${safe(a.attachment_name||'File')}</span>`:'')
    +`<span>${icon('send')}${safe(tg)}</span></div>`
    +`<div class="am-stats" aria-label="Delivery numbers"><div class="am-stat"><b>${num(a.recipients)}</b><span>Received</span></div><div class="am-stat"><b>${num(a.opened_count)}</b><span>Opened</span></div><div class="am-stat"><b>${num(a.read_count)}</b><span>Read</span></div></div>`
    +(phone?`<p class="am-note">${safe(phone)}</p>`:'')
    +`<div class="am-btns">${buttons}</div></article>`;
}

function drawList(){
  const host=$('amList');
  if(!host) return;
  qsa('#amFilters [data-am-filter]').forEach(b=>{const on=b.dataset.amFilter===M.filter;b.classList.toggle('is-active',on);b.setAttribute('aria-pressed',String(on))});
  if(M.status==='loading'){host.innerHTML='<p class="muted">Loading announcements...</p>';return}
  if(M.status==='error'){host.innerHTML=`<div class="nc-empty nc-error" role="alert">${icon('alert')}<b>Announcements could not load</b><span>${safe(M.error)}</span><button type="button" class="btn btn-primary" data-am="reload">Try again</button></div>`;return}
  const rows=M.items.filter(a=>M.filter==='all'||a.status===M.filter);
  host.innerHTML=rows.length?rows.map(cardHtml).join('')
    :`<div class="nc-empty">${icon('megaphone')}<b>${M.filter==='all'?'No announcements yet':'No '+M.filter+' announcements'}</b><span>${M.filter==='all'||M.filter==='published'?'Write one and it reaches people\'s dashboard and notifications.':'Nothing here right now.'}</span></div>`;
}

export async function loadAnnouncementList(){
  M.status='loading';drawList();
  try{
    const {data,error}=await sb.rpc('admin_list_announcements',{p_limit:100});
    if(error) throw error;
    M.items=data||[];M.status='ready';
    const n=M.items.length;
    M.setStatus(n?`${n} announcement${n===1?'':'s'}.`:'No announcements yet.');
  }catch(err){
    M.status='error';M.error=errorText(err,'Could not load announcements.');
    M.setStatus(M.error,true);
  }
  drawList();
}

export function showAnnouncementManager(setStatus){
  M.setStatus=setStatus||(()=>{});
  $('adminResults').innerHTML=
    '<p class="am-help"><b>Received</b> is how many people got it. <b>Opened</b> is how many opened the full details. <b>Read</b> is how many read it (opened, marked as read or dismissed). '
    +'Archive hides it from dashboards but people keep it in their notification history. Delete removes it for everyone, including their history.</p>'
    +'<div class="am-bar"><div class="seg" id="amFilters" role="group" aria-label="Show announcements">'+FILTERS.map(([k,l])=>`<button type="button" class="seg-btn" data-am-filter="${k}" aria-pressed="false">${l}</button>`).join('')+'</div>'
    +`<button type="button" class="btn btn-primary" data-am="new">${icon('plus')}New announcement</button></div>`
    +'<div class="am-list" id="amList"></div>';
  M.setStatus('Announcements reach each person\'s dashboard and their notification centre.');
  loadAnnouncementList();
}

/* ---------- Actions on one announcement ---------- */
async function runAction(a,action){
  const texts={
    archive:{title:'Archive this announcement?',text:'It disappears from dashboards. People who already received it keep it in their notification history. You can restore it later.',okText:'Archive'},
    delete:{title:'Delete this announcement?',text:'This removes it for everyone, including from their notification history. It cannot be undone. Use Archive instead if you only want to hide it from dashboards.',okText:'Delete',danger:true},
    publish_now:{title:'Publish it now?',text:'It goes out to everyone it is for right away, instead of waiting for the scheduled time.',okText:'Publish now'}
  };
  if(texts[action]&&!await confirmAction(texts[action])) return;
  try{
    const {error}=await sb.rpc('admin_announcement_action',{p_id:a.id,p_action:action});
    if(error) throw error;
    toast({archive:'Archived.',restore:'Restored. It shows on dashboards again.',publish_now:'Published.',delete:'Deleted.'}[action],'success');
    if(action==='delete') removeMedia([a.image_path,a.attachment_path]);
    loadNews({force:true});
  }catch(err){toast(errorText(err,'That did not work.'),'error')}
  loadAnnouncementList();
}

async function sendTelegram(a,btn){
  setBusy(btn,true);
  try{toast(tgMessage(await broadcastToTelegram(a.id)),'success',7000)}
  catch(err){toast(errorText(err,'Telegram failed.'),'error',9000)}
  loadAnnouncementList();
}

// Old pictures and files are cleaned up after a change (best effort: a file that stays behind does no harm).
async function removeMedia(paths){
  const list=[...new Set(paths.filter(Boolean))];
  if(!list.length) return;
  try{await sb.storage.from(BUCKET).remove(list)}catch(err){console.warn('Old announcement files could not be removed',err)}
}

/* ---------- The editor ---------- */
const val=id=>$(id).value;
const radio=name=>{const r=document.querySelector(`input[name="${name}"]:checked`);return r?r.value:''};
const editorStatus=(msg,isError=false)=>{const el=$('annStatus');el.textContent=msg;el.className='status'+(isError?' error':'')};

function previewData(){
  const now=new Date().toISOString();
  return {
    id:'preview',title:val('annTitle').trim()||'Your title',body:val('annBody').trim()||'Your message appears here.',
    category:val('annCategory'),priority:val('annPriority'),created_at:now,published_at:now,
    image_path:M.image.file||M.image.path?'x':null,attachment_path:M.doc.file||M.doc.path?'x':null
  };
}

function drawPreview(){
  $('annPreview').innerHTML=newsCard(previewData());
  $('annTitleCount').textContent=val('annTitle').length+' / 100';
  $('annBodyCount').textContent=val('annBody').length+' / 1000';
}

function drawMedia(){
  const imgName=M.image.file?M.image.file.name:M.image.path&&!M.image.remove?M.image.path.split('/').pop():'';
  $('annImageName').textContent=imgName?'Picture: '+imgName:'PNG, JPG, WebP or GIF, up to 5 MB.';
  $('annImageClear').hidden=!imgName;
  const docName=M.doc.file?M.doc.file.name:M.doc.path&&!M.doc.remove?(M.doc.name||M.doc.path.split('/').pop()):'';
  $('annFileName').textContent=docName?'Attachment: '+docName:'A PDF up to 5 MB.';
  $('annFileClear').hidden=!docName;
  drawPreview();
}

function drawChosen(){
  const n=M.chosen.size;
  $('annChosenText').textContent=n?`${n} ${n===1?'person':'people'} selected.`:'Nobody selected yet.';
}

async function loadUsers(){
  const gen=++M.usersGen,host=$('annUserList');
  host.innerHTML='<p class="muted" style="padding:10px 12px">Loading people...</p>';
  try{
    const {data,error}=await sb.rpc('admin_list_users',{p_search:val('annUserSearch').trim()||null,p_limit:100});
    if(error) throw error;
    if(gen!==M.usersGen) return;
    host.innerHTML=(data||[]).length?data.map(u=>`<label class="ann-user" role="option"><input type="checkbox" data-uid="${safe(u.uid)}" data-email="${safe(u.email)}"${M.chosen.has(u.uid)?' checked':''}><span><b>${safe(u.full_name||u.business||u.email)}</b><small>${safe(u.email)}${u.business&&u.full_name?' - '+safe(u.business):''}</small></span></label>`).join('')
      :'<p class="muted" style="padding:10px 12px">Nobody matches that search.</p>';
  }catch(err){
    if(gen===M.usersGen) host.innerHTML=`<p class="status error" style="padding:10px 12px">${safe(errorText(err,'People could not load.'))}</p>`;
  }
}

function syncVisibility(){
  const editing=!!M.editing,selected=radio('annAudience')==='selected',later=radio('annWhen')==='later';
  $('annAudienceBox').hidden=editing;
  $('annPicker').hidden=!selected||editing;
  $('annWhenBox').hidden=editing&&M.editing.status!=='scheduled';
  qsa('#annWhenBox .ann-radio').forEach(l=>{l.hidden=editing});   // a scheduled announcement can only be moved to another time
  $('annWhenLegend').textContent=editing?'Goes out at':'When';
  $('annPublishAt').hidden=!later;
  // Telegram only for a new announcement to everyone that goes out now
  $('annTgRow').hidden=editing||selected||later;
  $('annSave').textContent=editing?'Save changes':later?'Schedule':'Publish';
}

function openEditor(a){
  M.editing=a||null;M.chosen=new Map();M.usersGen++;
  M.image={file:null,path:a?.image_path||null,remove:false,url:''};
  M.doc={file:null,path:a?.attachment_path||null,name:a?.attachment_name||null,remove:false};
  $('annDialogTitle').textContent=a?'Edit announcement':'New announcement';
  $('annTitle').value=a?.title||'';$('annBody').value=a?.body||'';
  $('annCategory').value=a?.category||'general';$('annPriority').value=a?.priority||'normal';
  document.querySelector('input[name="annAudience"][value="all"]').checked=true;
  document.querySelector(`input[name="annWhen"][value="${a&&a.status==='scheduled'?'later':'now'}"]`).checked=true;
  $('annPublishAt').value=a&&a.status==='scheduled'?toLocalInput(a.publish_at):'';
  $('annExpires').value=a?toLocalInput(a.expires_at):'';
  $('annImage').value='';$('annFile').value='';$('annTelegram').checked=!a;
  $('annUserSearch').value='';$('annUserList').innerHTML='';
  editorStatus('');drawChosen();syncVisibility();drawMedia();
  const d=$('annDialog');
  if(typeof d.showModal==='function'&&!d.open) d.showModal();
  $('annTitle').focus();
}

function pickFile(input,kind){
  const f=input.files&&input.files[0];
  input.value='';
  if(!f) return;
  if(f.size>MAX_BYTES){editorStatus('That file is larger than 5 MB.',true);return}
  if(kind==='image'&&!IMAGE_EXT[f.type]){editorStatus('Choose a PNG, JPG, WebP or GIF picture.',true);return}
  if(kind==='doc'&&f.type!=='application/pdf'){editorStatus('The attachment must be a PDF.',true);return}
  editorStatus('');
  if(kind==='image') M.image={...M.image,file:f,remove:false}; else M.doc={...M.doc,file:f,remove:false};
  drawMedia();
}

async function upload(file,path){
  const {error}=await sb.storage.from(BUCKET).upload(path,file,{contentType:file.type,upsert:false,cacheControl:'3600'});
  if(error) throw error;
  return path;
}

async function save(e){
  e.preventDefault();
  const title=val('annTitle').trim(),body=val('annBody').trim(),editing=M.editing;
  const selected=!editing&&radio('annAudience')==='selected',later=radio('annWhen')==='later'&&(!editing||editing.status==='scheduled');
  if(!title){editorStatus('Write a title.',true);$('annTitle').focus();return}
  if(!body){editorStatus('Write the message.',true);$('annBody').focus();return}
  if(selected&&!M.chosen.size){editorStatus('Choose at least one person.',true);return}
  const publishAt=later?fromLocalInput(val('annPublishAt')):null,expires=fromLocalInput(val('annExpires'));
  if(later&&(!publishAt||new Date(publishAt).getTime()<=Date.now()+60000)){editorStatus('Choose a publish time in the future.',true);$('annPublishAt').focus();return}
  if(expires&&new Date(expires).getTime()<=Math.max(Date.now(),publishAt?new Date(publishAt).getTime():0)){editorStatus('The expiry must be after the publish time.',true);$('annExpires').focus();return}

  const btn=$('annSave');
  setBusy(btn,true,'Saving...');
  const uploaded=[];
  try{
    let imagePath=M.image.remove?null:M.image.path,filePath=M.doc.remove?null:M.doc.path,fileName=M.doc.remove?null:M.doc.name;
    if(M.image.file){imagePath=await upload(M.image.file,`img/${uid()}.${IMAGE_EXT[M.image.file.type]}`);uploaded.push(imagePath)}
    if(M.doc.file){filePath=await upload(M.doc.file,`files/${uid()}.pdf`);uploaded.push(filePath);fileName=M.doc.file.name.slice(0,120)}
    const common={p_title:title,p_body:body,p_category:val('annCategory'),p_priority:val('annPriority'),p_expires_at:expires,p_image_path:imagePath,p_attachment_path:filePath,p_attachment_name:fileName};
    let note;
    if(editing){
      const {error}=await sb.rpc('admin_update_announcement',{p_id:editing.id,...common,p_publish_at:editing.status==='scheduled'?publishAt:null});
      if(error) throw error;
      note='Saved. People who already received it see the new text.';
      removeMedia([M.image.file||M.image.remove?editing.image_path:null,M.doc.file||M.doc.remove?editing.attachment_path:null]);
    }else{
      const {data,error}=await sb.rpc('admin_create_announcement',{...common,p_audience:selected?'selected':'all',p_user_ids:selected?[...M.chosen.keys()]:[],p_publish_at:publishAt});
      if(error) throw error;
      note=later?'Scheduled. It goes out at the time you chose.':selected?`Published to ${M.chosen.size} ${M.chosen.size===1?'person':'people'}.`:'Published. Everyone will see it on their dashboard and in Notifications.';
      if(!later&&!selected&&$('annTelegram').checked&&data){
        try{note='Published. '+tgMessage(await broadcastToTelegram(data))}
        catch(err){toast(errorText(err,'Published on the website, but Telegram failed.'),'error',9000)}
      }
    }
    toast(note,'success',7000);
    $('annDialog').close();
    loadNews({force:true});
    loadAnnouncementList();
  }catch(err){
    removeMedia(uploaded);   // the announcement was not saved, so its new files are not needed
    editorStatus(errorText(err,'Could not save.'),true);
  }finally{setBusy(btn,false);syncVisibility()}
}

export function initAnnouncementManager(){
  const root=$('adminResults');
  if(!root||!$('annDialog')) return;
  root.addEventListener('click',e=>{
    const f=e.target.closest('[data-am-filter]');
    if(f){M.filter=f.dataset.amFilter;drawList();return}
    const b=e.target.closest('[data-am]');
    if(!b) return;
    const act=b.dataset.am;
    if(act==='new'){openEditor(null);return}
    if(act==='reload'){loadAnnouncementList();return}
    const a=M.items.find(x=>x.id===b.dataset.id);
    if(!a) return;
    if(act==='edit') openEditor(a);
    else if(act==='telegram') sendTelegram(a,b);
    else runAction(a,act);
  });
  $('annForm').addEventListener('submit',save);
  $('annClose').addEventListener('click',()=>$('annDialog').close());
  $('annCancel').addEventListener('click',()=>$('annDialog').close());
  ['annTitle','annBody','annCategory','annPriority'].forEach(id=>$(id).addEventListener('input',drawPreview));
  qsa('input[name="annAudience"]').forEach(r=>r.addEventListener('change',()=>{syncVisibility();if(radio('annAudience')==='selected'&&!$('annUserList').children.length) loadUsers()}));
  qsa('input[name="annWhen"]').forEach(r=>r.addEventListener('change',()=>{syncVisibility();if(radio('annWhen')==='later'&&!val('annPublishAt')){const d=new Date(Date.now()+3600e3);d.setMinutes(0,0,0);$('annPublishAt').value=toLocalInput(d)}}));
  $('annImage').addEventListener('change',e=>pickFile(e.target,'image'));
  $('annFile').addEventListener('change',e=>pickFile(e.target,'doc'));
  $('annImageClear').addEventListener('click',()=>{M.image={...M.image,file:null,remove:true};drawMedia()});
  $('annFileClear').addEventListener('click',()=>{M.doc={...M.doc,file:null,remove:true};drawMedia()});
  $('annUserSearch').addEventListener('input',()=>{clearTimeout(M.usersTimer);M.usersTimer=setTimeout(loadUsers,300)});
  $('annUserList').addEventListener('change',e=>{
    const c=e.target.closest('input[data-uid]');
    if(!c) return;
    if(c.checked) M.chosen.set(c.dataset.uid,{email:c.dataset.email}); else M.chosen.delete(c.dataset.uid);
    drawChosen();
  });
}

// Used by tests and by the Admin page: what the manager shows for a category.
export const categoryChoices=()=>Object.entries(CATEGORIES).map(([id,c])=>({id,label:c.long}));
