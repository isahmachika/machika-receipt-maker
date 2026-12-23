// Dates for the notification pages: "Just now", "5 minutes ago", "Yesterday, 8:00 PM", "17 Dec 2026, 8:00 PM",
// and the groups Today / Yesterday / This week / Earlier. Plain functions that never touch the page.
const DAY=864e5;
const startOfDay=d=>new Date(d.getFullYear(),d.getMonth(),d.getDate()).getTime();
const clock=d=>d.toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'});
const plural=(n,w)=>n+' '+w+(n===1?'':'s');

export const GROUPS=['Today','Yesterday','This week','Earlier'];

// Whole calendar days between a date and today (0 = today, 1 = yesterday). NaN when the date is not a date.
export function dayGap(value,now=new Date()){
  const d=new Date(value);
  if(isNaN(d)) return NaN;
  return Math.round((startOfDay(now)-startOfDay(d))/DAY);
}

// "20 Dec 2026, 8:00 PM"
export function fullTime(value){
  const d=new Date(value);
  if(isNaN(d)) return '';
  return d.toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'})+', '+clock(d);
}

// "20 Dec 2026"
export function dateOnly(value){
  const d=new Date(value);
  return isNaN(d)?'':d.toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'});
}

export function relTime(value,now=new Date()){
  const d=new Date(value);
  if(isNaN(d)) return '';
  const diff=now.getTime()-d.getTime();
  const gap=dayGap(d,now);
  if(diff<45e3) return 'Just now';   // also covers a clock that is a little behind the server
  if(gap<=0){
    const m=Math.floor(diff/6e4);
    if(m<60) return plural(Math.max(m,1),'minute')+' ago';
    return plural(Math.floor(diff/36e5),'hour')+' ago';
  }
  if(gap===1) return 'Yesterday, '+clock(d);
  if(gap<7) return d.toLocaleDateString('en-US',{weekday:'long'})+', '+clock(d);
  return fullTime(d);
}

export function groupOf(value,now=new Date()){
  const gap=dayGap(value,now);
  if(isNaN(gap)) return 'Earlier';
  if(gap<=0) return 'Today';
  if(gap===1) return 'Yesterday';
  if(gap<7) return 'This week';
  return 'Earlier';
}
