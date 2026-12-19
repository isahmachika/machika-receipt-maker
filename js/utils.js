export const $=id=>document.getElementById(id);
export const qs=(sel,root=document)=>root.querySelector(sel);
export const qsa=(sel,root=document)=>[...root.querySelectorAll(sel)];

export const safe=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const money=n=>Number(n||0).toLocaleString('en-NG',{minimumFractionDigits:2,maximumFractionDigits:2});
export const today=()=>new Date().toLocaleDateString('en-CA');
export function nextNo(prefix='REC'){return prefix+'-'+new Date().toISOString().slice(0,10).replaceAll('-','')+'-'+String(Date.now()).slice(-5)}

export function fmtDate(v){
  if(!v) return '';
  const s=String(v);
  const d=/^\d{4}-\d{2}-\d{2}$/.test(s)?new Date(s+'T00:00:00'):new Date(s);
  return isNaN(d)?s:d.toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'});
}

export const icon=(name,cls='')=>`<svg class="ico ${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`;

// Button busy state: disables the button and optionally swaps its label until released.
export function setBusy(btn,on,label){
  if(!btn) return;
  if(on){
    if(btn.dataset.html===undefined) btn.dataset.html=btn.innerHTML;
    btn.disabled=true;btn.setAttribute('aria-busy','true');
    if(label) btn.textContent=label;
  }else{
    btn.disabled=false;btn.removeAttribute('aria-busy');
    if(btn.dataset.html!==undefined){btn.innerHTML=btn.dataset.html;delete btn.dataset.html}
  }
}

// Non-blocking message (replaces alert()).
export function toast(message,type='info',ms=5000){
  const host=$('toasts'); if(!host) return;
  const el=document.createElement('div');
  el.className='toast toast-'+type;
  el.setAttribute('role',type==='error'?'alert':'status');
  el.innerHTML=icon(type==='error'?'alert':type==='success'?'check':'info')+'<span></span><button type="button" aria-label="Dismiss">'+icon('x')+'</button>';
  el.querySelector('span').textContent=message;
  const close=()=>el.remove();
  el.querySelector('button').addEventListener('click',close);
  host.appendChild(el);
  while(host.children.length>3) host.firstChild.remove();
  setTimeout(close,ms);
}

// Confirmation dialog (replaces confirm()). Resolves true when the person confirms.
export function confirmAction({title='Are you sure?',text='',okText='Confirm',danger=false}={}){
  const d=$('confirmDialog');
  if(!d||typeof d.showModal!=='function') return Promise.resolve(window.confirm(text||title));
  $('confirmTitle').textContent=title;
  $('confirmText').textContent=text;
  const ok=$('confirmOk');
  ok.textContent=okText;
  ok.className='btn '+(danger?'btn-danger-solid':'btn-primary');
  return new Promise(resolve=>{
    d.returnValue='';
    const done=()=>{d.removeEventListener('close',done);resolve(d.returnValue==='ok')};
    d.addEventListener('close',done);
    d.showModal();
  });
}

export async function copyText(text){
  try{await navigator.clipboard.writeText(text);return true}catch{}
  try{
    const ta=document.createElement('textarea');ta.value=text;ta.setAttribute('readonly','');ta.style.position='fixed';ta.style.opacity='0';
    document.body.appendChild(ta);ta.select();const ok=document.execCommand('copy');ta.remove();return ok;
  }catch{return false}
}

// Small dialog that asks for one number (e.g. a payment amount). Resolves to the number, or null if cancelled.
export function askNumber({title='Enter a number',text='',label='Amount',value='',okText='Save',min=0,max=null,step='any',prefix=''}={}){
  const d=$('promptDialog');
  if(!d||typeof d.showModal!=='function'){
    const v=window.prompt(title+(text?'\n'+text:''),String(value));
    if(v===null) return Promise.resolve(null);
    const n=Number(v);return Promise.resolve(Number.isFinite(n)&&n>=min&&(max===null||n<=max)?n:null);
  }
  $('promptTitle').textContent=title;
  $('promptText').textContent=text;
  $('promptLabel').textContent=label+(prefix?' ('+prefix+')':'');
  const input=$('promptInput');
  input.value=value===''||value===null?'':String(value);
  input.min=String(min);
  if(max===null) input.removeAttribute('max'); else input.max=String(max);
  input.step=step;
  $('promptError').textContent='';
  $('promptOk').textContent=okText;
  return new Promise(resolve=>{
    d.returnValue='';
    const form=$('promptForm');
    const bad=()=>{const n=Number(input.value);return input.value===''||!Number.isFinite(n)||n<min||(max!==null&&n>max)};
    const onSubmit=e=>{
      if(e.submitter&&e.submitter.value==='ok'&&bad()){
        e.preventDefault();
        $('promptError').textContent=max!==null?`Enter a number from ${min} to ${max}.`:`Enter a number of ${min} or more.`;
      }
    };
    const onClose=()=>{
      form.removeEventListener('submit',onSubmit);d.removeEventListener('close',onClose);
      resolve(d.returnValue==='ok'&&!bad()?Number(input.value):null);
    };
    form.addEventListener('submit',onSubmit);
    d.addEventListener('close',onClose);
    d.showModal();
    setTimeout(()=>{input.focus();input.select()},30);
  });
}

// Download rows as a CSV file that opens correctly in Excel.
export function downloadCsv(filename,headers,rows){
  const cell=v=>{
    let t=v==null?'':String(v);
    if(/^[=+\-@\t\r]/.test(t)) t="'"+t;   // stops spreadsheet formulas from running
    return '"'+t.replace(/"/g,'""')+'"';
  };
  const text='\ufeff'+[headers,...rows].map(r=>r.map(cell).join(',')).join('\r\n');
  const url=URL.createObjectURL(new Blob([text],{type:'text/csv;charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),4000);
}

/* ---------- Friendly error text ----------
   Every error shown on a screen goes through errorText(). It gives back one short, plain sentence.
   Server codes, table names and web addresses never reach the screen. The full error only goes to the
   browser console (press F12), so a developer can still find the real cause. */
const MSG={
  noNet:'No internet connection. Please check your data or Wi-Fi and try again.',
  slow:'The connection is too slow. Please try again.',
  busy:'The server is busy right now. Please try again in a moment.',
  session:'Your session has ended. Please log in again.',
  denied:'You do not have permission to do that.',
  generic:'Something went wrong. Please try again.',
  notReady:'This feature is not ready on the server yet. Please try again later.',
  tooMany:'Too many requests. Please wait a moment and try again.',
  tooBig:'That file is too large.'
};
// Wording that means "this device could not reach the server" (also when it arrives wrapped inside another error).
const NET_RE=/failed to fetch|networkerror|network request failed|network error|\bload failed|\bfetch failed|failed to send a request|err_internet_disconnected|err_network|err_name_not_resolved|err_connection|err_timed_out|econnrefused|econnreset|enotfound|socket hang up/i;
const SLOW_RE=/timed out|timeout|aborterror|operation was aborted|signal is aborted/i;
// Sign-in and sign-up messages from the account service, recognised even when the error has no name or code.
const AUTH_RE=/invalid login credentials|invalid credentials|email not confirmed|already registered|already been registered|user already exists|for security purposes|email rate limit|password should be|new password should be different|signups? not allowed|user is banned/i;
const SESSION_RE=/auth session missing|invalid refresh token|refresh token not found|refresh_token_not_found|session_not_found|bad_jwt|jwt expired|invalid jwt|\bjwt\b/i;
// Text meant for developers (class names, codes, web addresses, brackets, table names), never for the person using the site.
const TECH_RE=/exception|error:|stack ?trace|pgrst\d|sqlstate|violates|relation "|column "|record "|operator does not exist|syntax error|https?:\/\/|[{}[\]]|<[a-z!\/]|\bpublic\.|schema cache|invalid input|duplicate key|foreign key|null value in|unique constraint|row-level|permission denied|\bundefined\b|\bnull\b|typeerror|referenceerror|rangeerror|syntaxerror|is not a function|cannot read|\bbucket\b|\bpolic(y|ies)\b|image_path|\bjwt\b/i;

const looksTechnical=t=>{const s=String(t??'').trim();return !s||s.length>200||TECH_RE.test(s)};
const sentence=t=>{const s=String(t??'').trim();if(!s) return MSG.generic;const up=s[0].toUpperCase()+s.slice(1);return /[.!?]$/.test(s)?up:up+'.'};
// A sentence written by this site or by its own server, shown only when it reads like normal language.
const ownText=(t,fallback)=>{const s=String(t??'').trim();if(/^not allowed\.?$/i.test(s)) return MSG.denied;return looksTechnical(s)?fallback:sentence(s)};
const byStatus=(s,fallback=MSG.generic)=>s===401?MSG.session:s===403?MSG.denied:s===404?MSG.notReady:s===413?MSG.tooBig:s===429?MSG.tooMany:s>=500?MSG.busy:fallback;

function rawText(e){
  try{
    if(e==null) return '';
    if(typeof e==='string') return e;
    const bits=[e.message,e.details,e.hint,e.error_description,e.error].filter(x=>typeof x==='string'&&x);
    if(e.name&&e.name!=='Error') bits.unshift(String(e.name));
    return bits.join(' - ')||String(e);
  }catch{return ''}
}

function authText(err,low,c,status){
  if(c==='invalid_credentials'||/invalid login credentials|invalid credentials/.test(low)) return 'Wrong email or password. Please check them and try again.';
  if(c==='email_not_confirmed'||/email not confirmed/.test(low)) return 'Please confirm your email first. Open the link we sent to your inbox, then log in.';
  if(c==='user_already_exists'||c==='email_exists'||/already registered|already been registered|user already exists/.test(low)) return 'An account with this email already exists. Please log in instead.';
  if(/^over_.*rate_limit$/.test(c)||status===429||/rate limit|too many|only request this after|security purposes/.test(low)) return 'Too many attempts. Please wait a minute and try again.';
  if(c==='same_password'||/different from the old|same as the old|same password/.test(low)) return 'Your new password must be different from your old one.';
  const min=/at least (\d+)/.exec(low);
  if(min&&/password/.test(low)) return 'Your password must have at least '+min[1]+' characters.';
  if(c==='weak_password'||/weak|easily guessed|pwned/.test(low)) return 'That password is too easy to guess. Please choose a stronger one.';
  if(c==='signup_disabled'||/signups? (not allowed|is disabled|are disabled)/.test(low)) return 'Sign-up is not available right now.';
  if(c==='user_banned'||/banned/.test(low)) return 'This account has been suspended. Please contact support.';
  if(c==='email_address_invalid'||/unable to validate email|email address.*invalid/.test(low)) return 'Please enter a valid email address.';
  if(/sending.*email|email.*sending/.test(low)) return 'The email could not be sent right now. Please try again later.';
  if(/session|refresh token|jwt|invalid token/.test(low)) return MSG.session;
  if(c==='otp_expired'||c==='flow_state_expired'||/expired|otp/.test(low)) return 'This link has expired. Please ask for a new one.';
  return MSG.generic;
}

function storageText(err,low){
  if(Number(err?.statusCode)===413||/too large|exceeded|maximum allowed size|payload too large/.test(low)) return MSG.tooBig;
  if(/row-level security|unauthorized|permission|forbidden/.test(low)) return MSG.denied;
  if(/jwt/.test(low)) return MSG.session;
  if(/bucket not found/.test(low)) return MSG.notReady;
  if(/not found|does not exist/.test(low)) return 'That file could not be found.';
  return MSG.generic;
}

function dbText(code,low,msg){
  if(/row-level security|permission denied/.test(low)) return MSG.denied;
  if(code==='42501') return ownText(msg,MSG.denied);
  if(code==='23505') return 'That already exists.';
  if(code==='23503') return 'This is linked to other records, so it cannot be changed or removed.';
  if(['23502','23514','22P02','22003','22001'].includes(code)) return 'Some details are missing or not valid. Please check them and try again.';
  if(/^(08|53|57)/.test(code)||/^5\d\d$/.test(code)||['PGRST000','PGRST001','PGRST002','PGRST003'].includes(code)) return MSG.busy;
  if(['PGRST202','PGRST205','42P01','42883','42703'].includes(code)) return MSG.notReady;
  // A rule written in our own database functions, for example "Please wait a few seconds before sending another test."
  if(code==='P0001') return ownText(msg,MSG.generic);
  return MSG.generic;
}

function plain(err){
  const raw=rawText(err),low=raw.toLowerCase();
  const name=String(err?.name||''),code=String(err?.code??'').trim();
  const status=Number(err?.status)||Number(err?.context?.status)||0;
  const msg=typeof err==='string'?err:String(err?.message??'');

  // Problems with the connection come first.
  if(typeof navigator!=='undefined'&&navigator.onLine===false) return MSG.noNet;
  if(name==='FunctionsFetchError'||NET_RE.test(low)) return MSG.noNet;
  if(name==='AbortError'||code==='57014'||SLOW_RE.test(low)) return MSG.slow;

  // Server functions (admin panel, Telegram bot and linking service).
  if(name==='FunctionsRelayError') return MSG.busy;
  if(name==='FunctionsHttpError'||/non-2xx|edge function/.test(low)) return byStatus(status);

  // Sign-in sessions.
  if(name==='AuthSessionMissingError'||code==='PGRST301'||code==='PGRST303'||SESSION_RE.test(low)) return MSG.session;

  // Errors from the server pieces (sign in, files, database).
  if(name.startsWith('Auth')||/^[a-z][a-z0-9_]+$/.test(code)||AUTH_RE.test(low)) return authText(err,low,code.toLowerCase(),status);
  if(name.startsWith('Storage')) return storageText(err,low);
  if(/^(PGRST\d{3}|[0-9A-Z]{5})$/.test(code)) return dbText(code,low,msg);

  // A plain sentence written by this site or by its own server, for example "Please log in again."
  if((err instanceof Error||typeof err==='string'||typeof err?.message==='string')&&!looksTechnical(msg)) return ownText(msg,MSG.generic);
  return byStatus(status);
}

// Turns any error into one short, plain sentence. Pass what the person was doing ("Could not save the expense.") to put it in front.
export function errorText(err,what){
  try{console.warn('Machika error:',err)}catch{/* ignore */}
  let text=MSG.generic;
  try{text=plain(err)||MSG.generic}catch{text=MSG.generic}
  if(!what) return text;
  const w=String(what).trim();
  return text===MSG.generic?w+' Please try again.':w+' '+text;
}

// Turns a typed phone number into the digits WhatsApp links need. Nigerian 080... becomes 23480...
export function waNumber(raw){
  let n=String(raw||'').replace(/[^\d]/g,'');
  if(n.startsWith('00')) n=n.slice(2);
  if(n.startsWith('0')) n='234'+n.slice(1);
  return n.length>=10?n:'';
}
