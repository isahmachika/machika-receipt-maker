import {sb} from './supa.js';
import {SUPABASE_URL} from './config.js';
import {$,safe,icon} from './utils.js';
import {fullTime,dateOnly} from './timeago.js';

// What an announcement is made of, shared by the dashboard cards, the notification centre and the admin screen.
// The words and the colour of every category live here, so one place decides how an announcement looks.
export const CATEGORIES={
  general:{label:'Update',long:'General business update',tone:'blue',icon:'megaphone'},
  feature:{label:'New feature',long:'New feature',tone:'blue',icon:'sparkles'},
  maintenance:{label:'Maintenance',long:'Maintenance update',tone:'amber',icon:'wrench'},
  security:{label:'Security alert',long:'Security alert',tone:'red',icon:'shield'},
  account:{label:'Account notice',long:'Important account notice',tone:'slate',icon:'user'},
  promotion:{label:'Offer',long:'Promotion or special offer',tone:'violet',icon:'tag'}
};
export const PRIORITIES={normal:{label:'Normal'},important:{label:'Important'},urgent:{label:'Urgent'}};
export const catOf=c=>CATEGORIES[c]||CATEGORIES.general;
export const priOf=p=>PRIORITIES[p]?p:'normal';

// Pictures and files of announcements live in a public storage bucket. Only a plain path is accepted, never a web address.
const PATH_RE=/^[A-Za-z0-9/_.-]{1,200}$/;
export function mediaUrl(path){
  if(!path||!PATH_RE.test(path)||path.includes('..')) return '';
  return SUPABASE_URL+'/storage/v1/object/public/announcement-media/'+path.split('/').map(encodeURIComponent).join('/');
}

export const isExpired=a=>!!(a&&a.expires_at&&new Date(a.expires_at).getTime()<=Date.now());

// A notification row that came from an announcement, as an announcement.
export const announcementOf=n=>({
  id:n.announcement_id,title:n.title,body:n.body,category:n.data?.category||'general',priority:n.priority,
  created_at:n.created_at,expires_at:n.data?.expires_at||null,
  image_path:n.data?.image_path||null,attachment_path:n.data?.attachment_path||null,attachment_name:n.data?.attachment_name||null
});

export const priorityBadge=p=>priOf(p)==='normal'?'':`<span class="badge pr-${priOf(p)}">${safe(PRIORITIES[priOf(p)].label)}</span>`;

/* ---------- The detail window (one dialog in index.html, filled in by whoever opens it) ---------- */
export function showDetail({tone='blue',iconName='bell',badges=[],title='',when='',imageUrl='',bodyHtml='',files=[],actions=[]}){
  const d=$('detailDialog');
  if(!d||typeof d.showModal!=='function') return false;
  const tile=$('detailTile');
  tile.className='nc-tile tone-'+tone;
  tile.innerHTML=icon(iconName);
  $('detailBadges').innerHTML=badges.map(b=>`<span class="badge ${safe(b.cls||'')}">${safe(b.text)}</span>`).join('');
  $('detailTitle').textContent=title;
  $('detailWhen').textContent=when;
  const media=$('detailMedia');
  media.innerHTML=imageUrl?`<img src="${safe(imageUrl)}" alt="" loading="lazy">`:'';
  media.hidden=!imageUrl;
  const img=media.querySelector('img');
  if(img) img.addEventListener('error',()=>{media.hidden=true;media.innerHTML=''},{once:true});   // a picture that cannot load is simply left out
  $('detailBody').innerHTML=bodyHtml;
  $('detailFiles').innerHTML=files.map(f=>`<a class="detail-file" href="${safe(f.href)}" target="_blank" rel="noopener">${icon('paperclip')}<span>${safe(f.name)}</span></a>`).join('');
  const bar=$('detailActions');
  bar.innerHTML='';
  for(const a of actions){
    const b=document.createElement('button');
    b.type='button';b.className='btn'+(a.primary?' btn-primary':'');b.textContent=a.label;
    b.addEventListener('click',()=>{d.close();if(a.run) a.run()});
    bar.appendChild(b);
  }
  const close=document.createElement('button');
  close.type='button';close.className='btn';close.textContent='Close';
  close.addEventListener('click',()=>d.close());
  bar.appendChild(close);
  d.showModal();
  return true;
}

export function initDetail(){
  const d=$('detailDialog');
  if(!d) return;
  $('detailClose').addEventListener('click',()=>d.close());
  d.addEventListener('click',e=>{   // a click on the dim area around the window closes it
    if(e.target!==d) return;
    const r=d.getBoundingClientRect();
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom) d.close();
  });
}

// The complete announcement: picture, full message, file, priority, category and dates.
export function announcementDetail(a){
  const cat=catOf(a.category),pri=priOf(a.priority),gone=isExpired(a);
  const when=[a.created_at?'Published '+fullTime(a.created_at):'',a.expires_at?(gone?'Expired ':'Expires ')+dateOnly(a.expires_at):''].filter(Boolean).join('  |  ');
  const url=mediaUrl(a.attachment_path);
  return showDetail({
    tone:cat.tone,iconName:cat.icon,
    badges:[{text:cat.long,cls:'cat tone-'+cat.tone},{text:PRIORITIES[pri].label,cls:'pr-'+pri},...(gone?[{text:'Expired',cls:'pr-expired'}]:[])],
    title:a.title,when,imageUrl:mediaUrl(a.image_path),
    bodyHtml:`<p class="detail-text">${safe(a.body)}</p>`,
    files:url?[{href:url,name:a.attachment_name||'Download the attached file'}]:[]
  });
}

// The person opened the full announcement. That counts as read (and as opened for the admin's numbers).
// With the notification at hand it is opened directly; from the dashboard it is looked up by the announcement.
export async function markAnnouncementOpened(announcementId,notificationId){
  try{
    let id=notificationId;
    if(!id&&announcementId){
      const {data}=await sb.from('app_notifications').select('id').eq('announcement_id',announcementId).is('deleted_at',null).limit(1);
      id=data&&data[0]&&data[0].id;
    }
    if(id){
      const {error}=await sb.rpc('open_notification',{p_id:id});
      if(error) throw error;
    }else if(announcementId){
      const {error}=await sb.rpc('dismiss_announcements',{p_ids:[announcementId]});
      if(error) throw error;
    }
  }catch(err){console.warn('Could not record that the announcement was opened',err)}
  document.dispatchEvent(new Event('notify:changed'));
}
