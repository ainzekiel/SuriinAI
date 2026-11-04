/* Admin oversight uses report records as cases; evidence and verdicts are read-only. */
(() => {
 'use strict';
 let reports=null, experts=[], visible=10, selected=null, requestVersion=0, returnFocus=null, releasing=false;
 const closed=r=>['resolved','reviewed','dismissed','confirmed'].includes(String(r.status||'').toLowerCase());
 const expertName=id=>{const u=experts.find(u=>u.id===id);return u?.displayName||u?.name||u?.email||(id?'Former or unavailable expert':'Unassigned');};
 const el=id=>document.getElementById(id);
 const text=(tag,value)=>{const n=document.createElement(tag);n.textContent=value;return n;};
 function age(r){
  const value=r.assigned_to?(r.claimedAt||r.claimed_at):(r.queue_entered_at||r.created_at),at=Date.parse(value);
  if(!Number.isFinite(at))return 'Time unavailable';
  const minutes=Math.max(0,Math.floor((Date.now()-at)/60000));
  const duration=minutes<60?`${minutes}m`:minutes<1440?`${Math.floor(minutes/60)}h ${minutes%60}m`:`${Math.floor(minutes/1440)}d ${Math.floor(minutes%1440/60)}h`;
  return `${duration} ${r.assigned_to?'in progress':'waiting'}`;
 }
 function init(){
  const params=new URLSearchParams(location.search),filter=params.get('cases');
  if(['all','unassigned','investigating'].includes(filter))el('oversight-filter').value=filter;
  el('oversight-filter').onchange=()=>{visible=10;const url=new URL(location.href);url.searchParams.set('cases',el('oversight-filter').value);history.replaceState(null,'',url);render();};
  document.querySelectorAll('[data-case-filter]').forEach(a=>a.addEventListener('click',()=>{el('oversight-filter').value=a.dataset.caseFilter;visible=10;render();}));
  el('oversight-more').onclick=()=>{visible+=10;render();};
  el('case-close').onclick=()=>el('case-drawer').close();
  el('case-drawer').addEventListener('close',()=>{requestVersion++;selected=null;returnFocus?.focus();});
  el('case-release-form').onsubmit=release;
  el('case-release-reason').oninput=()=>{el('case-release-submit').disabled=releasing||el('case-release-reason').value.trim().length<3;};
 }
 let deepLinkOpened=false;
 function update(next,users){reports=next;experts=users||[];render();const id=new URLSearchParams(location.search).get('case');if(next&&id&&!deepLinkOpened){deepLinkOpened=true;open(id);}}
 function render(){
  const body=el('oversight-rows');body.replaceChildren();
  if(reports===null){el('oversight-count').textContent='Cases unavailable. Refresh to try again.';el('oversight-more').hidden=true;return;}
  const filter=el('oversight-filter').value,owner=new URLSearchParams(location.search).get('owner');
  const rows=reports.filter(r=>!closed(r)&&(!owner||r.assigned_to===owner)&&(filter==='unassigned'?!r.assigned_to:filter==='investigating'?!!r.assigned_to:true))
   .sort((a,b)=>Date.parse(a.queue_entered_at||a.created_at)-Date.parse(b.queue_entered_at||b.created_at));
  for(const r of rows.slice(0,visible)){
   const row=document.createElement('tr');
   for(const value of [r.id.length>16?r.id.slice(0,8)+'…'+r.id.slice(-4):r.id,r.status||'Unknown',expertName(r.assigned_to),age(r)])row.append(text('td',value));
   row.tabIndex=0;row.className='case-row';row.setAttribute('aria-label','Open case '+r.id);
   row.onclick=()=>open(r.id,row);row.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();open(r.id,row);}};body.append(row);
  }
  el('oversight-count').textContent=`${rows.length} open case${rows.length===1?'':'s'}${owner?' for the selected expert':''}${rows.length?` · Showing ${Math.min(visible,rows.length)}`:''}`;
  el('oversight-owner-reset').hidden=!owner;
  el('oversight-more').hidden=rows.length<=visible;
 }
 async function open(id,button){
  const version=++requestVersion;returnFocus=button||returnFocus;selected=null;
  el('case-title').textContent=`Case ${id}`;el('case-meta').textContent='Loading case…';
  el('case-evidence').replaceChildren();el('case-history').replaceChildren();el('case-verdict').textContent='';
  el('case-release-form').hidden=true;el('case-feedback').textContent='';
  if(!el('case-drawer').open)el('case-drawer').showModal();
  try{
   const doc=await window.__suriinRecords.table('scam_reports').record(id).get();
   if(version!==requestVersion)return;
   if(!doc.exists)throw new Error('Case unavailable');
   selected={id,...doc.data()};const r=selected;
   el('case-meta').textContent=`${r.status} · ${expertName(r.assigned_to)} · ${age(r)}`;
   el('case-verdict').textContent=r.expert_verdict?`Recorded expert verdict: ${r.expert_verdict}`:'No expert verdict recorded.';
   const evidence=el('case-evidence');
   const pdf=text('button','Preview report PDF');pdf.type='button';pdf.className='btn btn--ghost btn--sm';pdf.onclick=()=>window.SuriinPdfPreview.caseReport(id,pdf);evidence.append(pdf);
   if(r.privacy_version===2 && Array.isArray(r.evidence_items)){
    if(r.summary)evidence.append(text('p',r.summary));
    for(const [index,item] of [...r.evidence_items].sort((a,b)=>(a.order||0)-(b.order||0)).entries()){
     const details=document.createElement('details');details.append(text('summary',`Message ${index+1}`),text('blockquote',item.text||''));evidence.append(details);
    }
    if(r.user_context){const details=document.createElement('details');details.append(text('summary','Additional context'),text('p',r.user_context));evidence.append(details);}
    if(!r.evidence_items.length)evidence.append(text('p','No supporting messages were submitted.'));
   }else evidence.append(text('p','An anonymized evidence copy is not available for this older report. Original personal identifiers are withheld from this view.'));
   window.UserReportView.checks(evidence,r.scan_snapshot);
   el('case-release-form').hidden=!r.assigned_to||closed(r);
   el('case-release-reason').value='';el('case-release-submit').disabled=true;
   const history=await window.__suriinRecords.table('audit_logs').filter('targetId','==',id).sort('timestamp','desc').all();
   if(version!==requestVersion)return;
   const list=el('case-history');
   list.append(text('li',`Case received · ${new Date(r.created_at).toLocaleString()}`));
   for(const doc of history.docs){
    const event=doc.data(),meta=event.metadata||{};
    let description=String(event.action||'Activity').replaceAll('_',' ');
    if(event.action==='RELEASE_ASSIGNMENT')description=`Assignment released by ${event.actorEmail||'Admin'} · Previous owner: ${meta.previous_owner_email||expertName(meta.previous_owner)} · Reason: ${meta.reason||event.details||'Not recorded'}`;
    else if(event.action==='ASSIGNMENT_CLAIMED')description=`Claimed by ${event.actorEmail||expertName(meta.assigned_to)}`;
    else if(event.action==='CASE_STATUS_CHANGED')description=`${meta.previous_status} → ${meta.status} · ${event.actorEmail||'Expert'}`;
    else description+=` · ${event.actorEmail||'Staff'}`;
    list.append(text('li',`${new Date(event.timestamp).toLocaleString()} · ${description}`));
   }
   if(!history.docs.length)list.append(text('li','No assignment events recorded. Earlier assignments may predate case history.'));
   el('case-audit-link').href=`/admin-audit-logs?target=${encodeURIComponent(id)}`;
  }catch{if(version===requestVersion)el('case-feedback').textContent='Case or history unavailable. Close and reopen to retry.';}
 }
 async function release(event){
  event.preventDefault();const r=selected,reason=el('case-release-reason').value.trim();
  if(releasing||!r||!r.assigned_to||closed(r)||reason.length<3||reason.length>1000)return;
  releasing=true;const version=requestVersion;
  const button=el('case-release-submit');button.disabled=true;el('case-feedback').textContent='Releasing assignment…';
  try{
   const {error}=await window.__suriinSupabase.rpc('release_case_assignment',{p_report_id:r.id,p_reason:reason,p_expected_owner:r.assigned_to,p_expected_claim:r.claimedAt||r.claimed_at||null});
   if(error)throw error;
   await loadAdminOverview();if(version===requestVersion){await open(r.id);el('case-feedback').textContent='Assignment released. The case is available for another expert to claim.';}
  }catch{if(version===requestVersion)el('case-feedback').textContent='Release was not confirmed. The assignment may have changed. Close and reopen the case before retrying.';}finally{releasing=false;}
 }
 window.SuriinOversight={init,update,age,closed};
})();
