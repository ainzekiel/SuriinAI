/* One filter model drives all three tabs and the printed PDF. */
(() => {
 'use strict';
 const $=id=>document.getElementById(id),m=()=>window.SuriinAdminMetrics;
 let reports=[],users=[],ready=false,visible=20,reportPage=1,tab='threat-trends',updated=null;
 const node=(tag,value)=>{const e=document.createElement(tag);if(value!==undefined)e.textContent=value;return e;};
 const date=v=>{const t=Date.parse(v);return Number.isFinite(t)?t:null;};
 function bounds(value,start,end,now=new Date()){
  if(value==='all')return [-Infinity,Infinity];
  const day=86400000,today=Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate());
  if(value==='custom'){const a=date(start),b=date(end);if(a===null||b===null||a>b)throw Error('Choose a valid start and end date.');return [a,b+day];}
  return [today-(Number(value)-1)*day,today+day];
 }
 const inPeriod=(value,range)=>{const t=date(value);return t===null?range[0]===-Infinity:t>=range[0]&&t<range[1];};
 const group=(rows,key)=>{const counts=new Map();for(const r of rows){const label=key(r);counts.set(label,(counts.get(label)||0)+1);}return [...counts].sort((a,b)=>b[1]-a[1]);};
 function platform(r){try{let h=new URL(r.url).hostname.replace(/^www\./,'');return /(^|\.)(facebook\.com|messenger\.com)$/.test(h)?'Facebook':h;}catch{return 'Not recorded';}}
 function resolvedTime(r){return r.resolvedAt||r.resolved_at||r.reviewedAt||r.reviewed_at;}
 function performance(all,staff,range){return staff.filter(u=>String(u.role).toLowerCase()==='expert').map(u=>{
  const owned=all.filter(r=>(r.assigned_to||r.reviewedBy||r.updated_by)===u.id);
  const done=owned.filter(r=>m().resolved(r)&&date(resolvedTime(r))!==null&&inPeriod(resolvedTime(r),range));
  const durations=done.map(r=>{const a=date(r.claimedAt||r.claimed_at),b=date(resolvedTime(r));return a!==null&&b!==null&&b>=a?b-a:null;}).filter(t=>t!==null);
  return {id:u.id,name:u.displayName||u.name||'Expert',active:owned.filter(r=>!m().resolved(r)).length,resolved:done.length,average:durations.length?durations.reduce((a,b)=>a+b,0)/durations.length:null,scam:done.filter(r=>m().expertVerdict(r)===true).length,safe:done.filter(r=>m().expertVerdict(r)===false).length};
 }).sort((a,b)=>b.resolved-a.resolved||b.active-a.active);}
 function empty(id,message,loading=false){const frame=$(id);frame.replaceChildren();frame.classList.toggle('is-loading',loading);const p=node('p',message);p.className='chart-empty';frame.append(p);}
 function bars(id,entries,message='No reports in this period.'){
  const frame=$(id);frame.replaceChildren();frame.classList.remove('is-loading');
  const hasData=entries.some(e=>e[1]>0);
  if(!entries.length)entries=[['Recorded cases',0]];
  const max=Math.max(...entries.map(e=>e[1]),1),list=node('div');list.className='bar-chart';
  for(const [label,count] of entries){const row=node('div'),name=node('span',label),track=node('span'),fill=node('i'),value=node('strong',count);row.className='bar-row';track.className='bar-track';fill.style.width=(count/max*100)+'%';track.append(fill);row.append(name,track,value);list.append(row);}frame.append(list);if(!hasData)frame.append(node('p',message));
 }
 function timeline(rows){
  const points=group(rows.filter(r=>date(r.created_at)!==null),r=>new Date(r.created_at).toISOString().slice(0,10)).sort((a,b)=>a[0].localeCompare(b[0]));
  if(!points.length){bars('time-chart',[['Submitted reports',0]],rows.length?'Submission dates were not recorded; a time trend is unavailable.':'No reports in this period.');return;}
  const frame=$('time-chart');frame.replaceChildren();frame.classList.remove('is-loading');
  const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 720 220');svg.setAttribute('role','img');svg.setAttribute('aria-label','Reports by recorded submission date; gaps are not zero-filled');
  const max=Math.max(...points.map(p=>p[1])),first=date(points[0][0]),last=date(points.at(-1)[0]);
  const add=(tag,attrs,label)=>{const e=document.createElementNS(ns,tag);for(const [k,v] of Object.entries(attrs))e.setAttribute(k,v);if(label)e.textContent=label;svg.append(e);return e;};
  add('path',{d:'M45 10V180H700',fill:'none',stroke:'#77748b'});add('text',{x:8,y:20,fill:'currentColor'},String(max));add('text',{x:24,y:184,fill:'currentColor'},'0');
  for(const [day,count] of points){const x=first===last?370:55+(date(day)-first)/(last-first)*630,y=175-count/max*150;const dot=add('circle',{cx:x,cy:y,r:5,fill:'#9187ff'});const title=document.createElementNS(ns,'title');title.textContent=`${day}: ${count} reports`;dot.append(title);}
  add('text',{x:50,y:208,fill:'currentColor'},points[0][0]);if(points.length>1)add('text',{x:600,y:208,fill:'currentColor'},points.at(-1)[0]);frame.append(svg);
  const details=node('div'),summary=node('h3','Recorded counts');details.className="analytics-counts";details.append(summary);for(const [day,count] of points)details.append(node('p',`${day}: ${count}`));frame.append(details,node('small','Only dates with recorded submissions are plotted. Gaps are not treated as zero.'));
 }
 function metrics(id,entries){const parent=$(id);parent.replaceChildren();for(const [label,value,caption] of entries){const box=node('article');box.className='reports-section metric-box';box.append(node('h3',label),node('strong',value));if(caption)box.append(node('small',caption));parent.append(box);}}
 function showTab(next){tab=next;document.querySelectorAll('[role=tabpanel]').forEach(p=>p.hidden=p.id!==tab);document.querySelectorAll('[data-tab]').forEach(b=>{b.setAttribute('aria-selected',String(b.dataset.tab===tab));b.tabIndex=b.dataset.tab===tab?0:-1;});const url=new URL(location.href);url.searchParams.set('tab',tab);history.replaceState(null,'',url);$('analytics-print-title').textContent=document.querySelector(`[data-tab="${tab}"]`).textContent;}
 function linkOutcome(r){
  const snapshot=r.scan_snapshot;
  if(snapshot?.version===1){
   const status=snapshot.checks?.links?.status;
   if(status==='no_links')return 'no_links';
   if(status!=='completed')return 'unknown';
   if(!Array.isArray(snapshot.url_assessments)||!snapshot.url_assessments.length)return 'unknown';
   return snapshot.url_assessments.some(link=>Number(link.score)>0)?'warning':'clear';
  }
  return r.url_heuristics?.is_suspicious===true?'warning':r.url_heuristics?.is_suspicious===false?'clear':'unknown';
 }
 function render(){
  if(!ready)return;let range;try{range=bounds($('analytics-range').value,$('analytics-start').value,$('analytics-end').value);}catch(e){$('analytics-feedback').textContent=e.message;$('analytics-export').disabled=true;return;}
  $('analytics-feedback').textContent='';$('analytics-export').disabled=false;
  const period=reports.filter(r=>inPeriod(r.created_at,range)),label=$('analytics-range').selectedOptions[0].textContent+($('analytics-range').value==='custom'?`: ${$('analytics-start').value} – ${$('analytics-end').value}`:'');
  $('analytics-period-label').textContent=label+' · UTC · Reports use submission date; expert resolutions use resolution date. Active cases are current.';
  metrics('trend-counts',[['Submitted reports',period.length],['Unresolved cases',period.filter(r=>!m().resolved(r)).length,'Submitted in this period'],['Expert-confirmed scam cases',period.filter(r=>m().resolved(r)&&m().expertVerdict(r)===true).length]]);
  timeline(period);bars('platform-chart',group(period,platform));
  const confirmed=$('category-mode').value==='confirmed',categoryRows=confirmed?period.filter(r=>m().resolved(r)&&m().expertVerdict(r)===true):period;
  bars('category-chart',group(categoryRows,r=>String(confirmed?(r.expert_category||r.expert_scam_category||'Not recorded'):(r.scan_snapshot?.scam_category||r.suspected_category||r.scam_category||r.scam_type||'Not recorded')).replaceAll('_',' ')),confirmed?'No expert-confirmed scam categories in this period.':'No reports in this period.');
  const filter=$('admin-report-filter').value,drill=m().filter(period,filter).sort((a,b)=>(date(b.created_at)||0)-(date(a.created_at)||0));const tbody=$('admin-report-rows');tbody.replaceChildren();
  const pages=Math.max(1,Math.ceil(drill.length/20));reportPage=Math.min(reportPage,pages);
  const pageRows=visible===Infinity?drill:drill.slice((reportPage-1)*20,reportPage*20);
  for(const r of pageRows){const tr=node('tr');tr.append(node('td',r.id),node('td',r.status||'Unknown'),node('td',date(r.created_at)!==null?new Date(r.created_at).toLocaleDateString():'Not recorded'));tr.className='row-clickable';tr.tabIndex=0;tr.setAttribute('aria-label','Open report '+r.id);tr.onclick=()=>window.SuriinOversight.open(r.id,tr);tr.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();window.SuriinOversight.open(r.id,tr);}};tbody.append(tr);}
  $('admin-report-count').textContent=`${drill.length} reports · Page ${reportPage} of ${pages}`;
  $('admin-report-prev').disabled=reportPage===1;$('admin-report-more').disabled=reportPage>=pages;
  $('admin-report-page').textContent=`${reportPage} / ${pages}`;
  const selectedExpert=new URLSearchParams(location.search).get('expert'),perf=performance(reports,users,range).filter(r=>!selectedExpert||r.id===selectedExpert);$('expert-filter-reset').hidden=!selectedExpert;
  bars('expert-chart',perf.map(r=>[r.name,r.resolved]),'No resolved cases in this period.');const expertBody=$('expert-table');expertBody.replaceChildren();
  for(const r of perf){const tr=node('tr');for(const value of [r.name,r.active,r.resolved,r.average===null?'—':`${Math.round(r.average/60000)} min`,r.scam,r.safe])tr.append(node('td',value));expertBody.append(tr);}
  if(!perf.length){const tr=node('tr'),td=node('td','No expert accounts to display.');td.colSpan=6;tr.append(td);expertBody.append(tr);}
  const eligible=period.filter(r=>m().resolved(r)&&m().aiVerdict(r)!==null&&m().expertVerdict(r)!==null),a=m().agreement(period);
  metrics('quality-counts',[['AI–Expert agreement',a.percent===null?'—':a.percent+'%',a.eligible?`Based on ${a.eligible} reviewed cases`:'No reviewed cases yet.'],['Verdict changes',a.changes,a.eligible+' comparable reviews'],['SEC advisory matches',period.filter(m().sec).length,'Reports with a recorded SEC match']]);
  const matrix=[[0,0],[0,0]];for(const r of eligible)matrix[m().aiVerdict(r)?0:1][m().expertVerdict(r)?0:1]++;
  {const frame=$('verdict-matrix');frame.replaceChildren();frame.classList.remove('is-loading');const table=node('table');table.className='reports-table';const head=node('tr');for(const label of ['Automated / Expert','Scam','Safe'])head.append(node('th',label));table.append(head);matrix.forEach((values,i)=>{const tr=node('tr');tr.append(node('th',i?'No warning':'Warning'));values.forEach(n=>tr.append(node('td',n)));table.append(tr);});frame.append(table);if(!eligible.length)frame.append(node('p','No comparable reviews yet. Counts are zero; agreement is not available.'));}
  bars('sources-chart',[
   ['Automated warning recorded',period.filter(r=>m().aiVerdict(r)===true).length],['Automated no warning recorded',period.filter(r=>m().aiVerdict(r)===false).length],['Automated decision unavailable / not recorded',period.filter(r=>m().aiVerdict(r)===null).length],
   ['SEC advisory match recorded',period.filter(m().sec).length],['SEC no match explicitly recorded',period.filter(r=>!m().sec(r)&&r.sec_match===false).length],['SEC outcome unavailable / not recorded',period.filter(r=>!m().sec(r)&&r.sec_match!==false).length],
   ['Link warning explicitly recorded',period.filter(r=>linkOutcome(r)==='warning').length],['Link no warning explicitly recorded',period.filter(r=>linkOutcome(r)==='clear').length],['No eligible links recorded',period.filter(r=>linkOutcome(r)==='no_links').length],['Link outcome unavailable / not recorded',period.filter(r=>linkOutcome(r)==='unknown').length]
  ]);
 }
 async function load(){ready=false;$('analytics-export').disabled=true;$('analytics-refresh').disabled=true;document.querySelectorAll('.chart-frame').forEach(e=>empty(e.id,'Loading…',true));
  try{const [r,u]=await Promise.all([window.__suriinRecords.table('scam_reports').all(),window.__suriinRecords.table('users').all()]);reports=r.docs.map(d=>({id:d.id,...d.data()}));users=u.docs.map(d=>({id:d.id,...d.data()}));window.SuriinOversight.setExperts(users);updated=new Date();ready=true;$('analytics-updated').textContent='Last updated: '+updated.toLocaleString();render();}
  catch{document.querySelectorAll('.chart-frame').forEach(e=>{empty(e.id,'Couldn’t load data');const retry=node('button','Retry');retry.className='btn btn--ghost btn--sm';retry.onclick=load;e.append(retry);});$('admin-report-count').textContent='Couldn’t load data';$('analytics-feedback').textContent='Couldn’t load data. Retry to refresh all sections.';$('analytics-updated').textContent='Update failed';for(const id of ['trend-counts','quality-counts','admin-report-rows','expert-table'])$(id).replaceChildren();}
  finally{$('analytics-refresh').disabled=false;}
 }
 window.addEventListener('suriin:auth-ready',e=>{if(e.detail.role!=='admin')return;window.SuriinOversight.initDrawer();
  const params=new URLSearchParams(location.search),requested=params.get('tab')||location.hash.slice(1);showTab(['threat-trends','expert-performance','detection-quality'].includes(requested)?requested:params.has('expert')?'expert-performance':'threat-trends');
  const reportFilter=params.get('reports');if(reportFilter)$('analytics-range').value='all';if(['all','unassigned','investigating','resolved','high-today'].includes(reportFilter))$('admin-report-filter').value=reportFilter;
  document.querySelectorAll('[data-tab]').forEach(b=>{b.onclick=()=>showTab(b.dataset.tab);b.onkeydown=ev=>{const buttons=[...document.querySelectorAll('[data-tab]')],i=buttons.indexOf(b);if(['ArrowLeft','ArrowRight','Home','End'].includes(ev.key)){ev.preventDefault();const next=ev.key==='Home'?0:ev.key==='End'?2:(i+(ev.key==='ArrowRight'?1:2))%3;buttons[next].click();buttons[next].focus();}};});
  for(const id of ['analytics-range','analytics-start','analytics-end','category-mode','admin-report-filter'])$(id).onchange=()=>{$('analytics-custom').hidden=$('analytics-range').value!=='custom';visible=20;reportPage=1;render();};
  $('analytics-refresh').onclick=load;$('admin-report-more').onclick=()=>{reportPage++;render();};$('admin-report-prev').onclick=()=>{reportPage=Math.max(1,reportPage-1);render();};
  let beforePrintLimit=20;$('analytics-export').title='Print the selected tab or save it as PDF';
  $('analytics-export').onclick=()=>{if(ready){beforePrintLimit=visible;visible=Infinity;render();document.body.classList.add('analytics-print');window.print();}};window.addEventListener('afterprint',()=>{document.body.classList.remove('analytics-print');visible=beforePrintLimit;render();});
  load();
 });
 window.SuriinAnalytics={bounds,inPeriod,performance};
})();
