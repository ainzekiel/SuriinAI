/* Admin oversight uses report records as cases; evidence and verdicts are read-only. */
(() => {
 'use strict';
 let pendingOnly=false;
 let reports=null, experts=[], page=1, selected=null, requestVersion=0, returnFocus=null, releasing=false;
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
  if(['all','unassigned','investigating','closed'].includes(filter))el('oversight-filter').value=filter;
  el('oversight-search').oninput=el('oversight-sort').onchange=()=>{page=1;render();};
  el('oversight-filter').onchange=()=>{page=1;const url=new URL(location.href);url.searchParams.set('cases',el('oversight-filter').value);history.replaceState(null,'',url);render();};
  document.querySelectorAll('[data-case-filter]').forEach(a=>a.addEventListener('click',()=>{el('oversight-filter').value=a.dataset.caseFilter;page=1;render();}));
  el('oversight-more').onclick=()=>{page++;render();};
  el('oversight-prev').onclick=()=>{page--;render();};
  for(const id of ['oversight-cases','oversight-requests']){
   el(id).onclick=()=>{
    pendingOnly=id==='oversight-requests';page=1;
    for(const button of [el('oversight-cases'),el('oversight-requests')]){
     const active=button.id===id;
     button.setAttribute('aria-pressed',String(active));
     button.className='btn btn--sm '+(active?'btn--primary':'btn--ghost');
    }
    el('oversight-filter').disabled=pendingOnly;
    render();
   };
  }
  initDrawer();
 }
 function initDrawer(){
  el('case-close').onclick=()=>el('case-drawer').close();
  el('case-drawer').addEventListener('close',()=>{requestVersion++;selected=null;returnFocus?.focus();});
  el('case-release-form').onsubmit=release;
  el('case-release-reason').oninput=()=>{el('case-release-submit').disabled=releasing||el('case-release-reason').value.trim().length<3;};
 }
 let deepLinkOpened=false;
 function update(next,users){reports=next;experts=users||[];render();const id=new URLSearchParams(location.search).get('case');if(next&&id&&!deepLinkOpened){deepLinkOpened=true;open(id);}}
 function render(){
  const body=el('oversight-rows');body.replaceChildren();
  if(reports===null){el('oversight-count').textContent='Cases unavailable. Refresh to try again.';el('oversight-prev').disabled=el('oversight-more').disabled=true;el('oversight-page').textContent='';return;}
  const filter=el('oversight-filter').value,owner=new URLSearchParams(location.search).get('owner');
  const query=el('oversight-search').value.trim().replace(/^#/,'').toLowerCase();
  const direction=el('oversight-sort').value==='oldest'?1:-1;
  const rows=reports.filter(r=>!!(r.release_request||r.reopen_request)===pendingOnly && (pendingOnly||(!owner||r.assigned_to===owner)&&(filter==='closed'?closed(r):filter==='all'||(!closed(r)&&(filter==='unassigned'?!r.assigned_to:!!r.assigned_to)))))
   .filter(r=>r.id.toLowerCase().includes(query)||(r.id.slice(0,8)+'…'+r.id.slice(-4)).toLowerCase().includes(query))
   .sort((a,b)=>direction*((Date.parse(a.created_at)||0)-(Date.parse(b.created_at)||0))||a.id.localeCompare(b.id));
  const pages=Math.max(1,Math.ceil(rows.length/10));
  page=Math.min(pages,Math.max(1,page));
  el('oversight-page').textContent=page+' / '+pages;
  el('oversight-prev').disabled=page===1;
  el('oversight-more').disabled=page===pages;
  for(const r of rows.slice((page-1)*10,page*10)){
   const row=document.createElement('tr');
   for(const value of [r.id.length>16?r.id.slice(0,8)+'…'+r.id.slice(-4):r.id,r.status||'Unknown',expertName(r.assigned_to),closed(r)?'Closed':age(r)])row.append(text('td',value));
   const pendingLabel=r.release_request?'Release requested':r.reopen_request?'Reopening requested':'';
   if(pendingLabel){
    const indicator=text('span',pendingLabel);
    indicator.className='badge badge--pending';
    row.cells[1].append(document.createElement('br'),indicator);
   }
   row.tabIndex=0;row.className='case-row';row.setAttribute('aria-label','Open case '+r.id);
   row.onclick=()=>open(r.id,row);row.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();open(r.id,row);}};body.append(row);
  }
  el('oversight-count').textContent=`${rows.length} case${rows.length===1?'':'s'}${owner?' for the selected expert':''}`;
  el('oversight-owner-reset').hidden=!owner;

 }
 function limitContent(container,items,limit){
  if(items.length<=limit)return;
  const extra=items.slice(limit),toggle=text('button','Show more');
  toggle.type='button';toggle.className='btn btn--ghost btn--sm';toggle.setAttribute('aria-expanded','false');
  extra.forEach(item=>item.hidden=true);
  toggle.onclick=()=>{
   const expand=toggle.getAttribute('aria-expanded')==='false';
   extra.forEach(item=>item.hidden=!expand);toggle.textContent=expand?'Show less':'Show more';
   toggle.setAttribute('aria-expanded',String(expand));
  };
  container.append(toggle);
 }
 async function open(id,button){
  const version=++requestVersion;returnFocus=button||returnFocus;selected=null;
  el('case-audit-link').hidden=true;
  el('case-assessment').replaceChildren();el('case-outcome').hidden=true;
  el('case-review-actions').replaceChildren();
  el('case-title').textContent=`Case ${id}`;el('case-meta').textContent='Loading case…';
  el('case-history').parentElement.querySelector('button')?.remove();
  el('case-evidence').replaceChildren();el('case-history').replaceChildren();el('case-verdict').textContent='';
  el('case-release-form').hidden=true;el('case-feedback').textContent='';
  if(!el('case-drawer').open)el('case-drawer').showModal();
  try{
   const doc=await window.__suriinRecords.table('scam_reports').record(id).get();
   if(version!==requestVersion)return;
   if(!doc.exists)throw new Error('Case unavailable');
   selected={id,...doc.data()};const r=selected;
   const meta=el('case-meta');meta.replaceChildren();
   for(const [label,value] of [
    ['Reporter ID',r.user_id||r.userId],['Submitted',r.created_at&&new Date(r.created_at).toLocaleString()],
    ['Platform',window.UserReportView.platform(r)],['Status',r.status],['Assigned expert',expertName(r.assigned_to)]
   ])meta.append(text('dt',label),text('dd',value||'Not recorded'));
   const evidence=el('case-evidence');
   window.CaseReview.summary(evidence,r);
   const assessment=el('case-assessment');
   assessment.replaceChildren(text('p','Original risk score: '+window.UserReportView.risk(r).label));
   const verdict=el('case-verdict');
   el('case-outcome').hidden=!closed(r);
   if(closed(r)){
    verdict.append(text('strong',window.UserReportView.outcome(r)),text('p',r.verdict_reason||r.safety_justification||r.safetyJustification||r.dismissalNotes||'No explanation recorded.'));
    if(r.remediation_plan||r.remediationPlan)verdict.append(text('h4','Recommended actions'),text('p',r.remediation_plan||r.remediationPlan));
   }
   window.CaseReview.controls(el('case-review-actions'),r,'admin');
   const pdf=text('button','Preview report PDF');pdf.type='button';pdf.className='btn btn--ghost btn--sm';pdf.onclick=()=>window.SuriinPdfPreview.caseReport(id,pdf);evidence.append(pdf);
   const items=Array.isArray(r.evidence_items)?[...r.evidence_items].sort((a,b)=>(a.order||0)-(b.order||0)):[];
   for(const [index,item] of items.entries()){
    if(item.text)window.UserReportView.message(evidence,'Message '+(item.message_number||index+1),item.text);
   }
   if(!items.length && r.privacy_version===2 && typeof r.evidence==='string')window.UserReportView.message(evidence,'Submitted message',r.evidence);
   if(r.user_context)window.UserReportView.message(evidence,'Additional context',r.user_context,true);
   limitContent(evidence,[...evidence.querySelectorAll('.user-message')],3);
   const snapshot=r.scan_snapshot;
   const scans=snapshot?.assessments?.length?snapshot.assessments:snapshot?[snapshot]:[];
   for(const [key,label] of [['business','Business'],['links','Links'],['message','Message']]){
    const results=new Set();
    for(const scan of scans){
     const check=scan.checks?.[key];
     if(!check)continue;
     let result=check.label||String(check.status||'Not recorded').replaceAll('_',' ');
     if(!check.label && check.status==='completed'){
      if(key==='message' && typeof scan.model_warning==='boolean')result=scan.model_warning?'Warning signs found':'No strong warning signs';
      if(key==='business')result=scan.registry_matches?.length?'Registry match found':'No registry match recorded';
     }
     results.add(result);
    }
    if(results.size)assessment.append(text('p',label+' · '+[...results].join(' / ')));
   }
   el('case-release-form').hidden=!el('oversight-filter')||!r.assigned_to||!!r.release_request||closed(r);
   el('case-release-reason').value='';el('case-release-submit').disabled=true;
   const history=await window.__suriinRecords.table('audit_logs').filter('targetId','==',id).sort('timestamp','desc').all();
   if(version!==requestVersion)return;
   const requestId=r.release_request||r.reopen_request;
   const requestEvent=requestId && history.docs.find(doc=>doc.id===requestId);
   if(requestEvent)el('case-review-actions').querySelector('.case-request-status')?.after(text('p','Expert’s explanation: '+(requestEvent.data().metadata?.reason||requestEvent.data().details)));
   const list=el('case-history');
   list.append(text('li',`Case received · ${new Date(r.created_at).toLocaleString()}`));
   for(const event of window.CaseReview.auditEvents(history.docs.map(doc=>({id:doc.id,...doc.data()})))){
    const meta=event.metadata||{};
    let description=window.CaseReview.auditLabel(event.action, event.metadata)||String(event.action||'Activity').replaceAll('_',' ');
    if(event.action==='RELEASE_ASSIGNMENT')description=`Release case · ${event.actorEmail||'Admin'} · Previous owner: ${meta.previous_owner_email||expertName(meta.previous_owner)} · Reason: ${meta.reason||event.details||'Not recorded'}`;
    else if(event.action==='ASSIGNMENT_CLAIMED')description=`Claim report · ${event.actorEmail||expertName(meta.assigned_to)}`;
    else if(event.action==='CASE_STATUS_CHANGED')description=`${meta.previous_status} → ${meta.status} · ${event.actorEmail||'Expert'}`;
    else if(['CASE_DISMISS','CASE_REQUEST','CASE_REOPEN','CASE_DECLINE','CASE_RELEASE_REQUEST','CASE_RELEASE_APPROVE','CASE_RELEASE_DECLINE'].includes(event.action))description+=' · '+(meta.reason||event.details)+' · '+(event.actorEmail||'Staff');
    else description+=` · ${event.actorEmail||'Staff'}`;
    list.append(text('li',`${new Date(event.timestamp).toLocaleString()} · ${description}`));
   }
   if(!history.docs.length)list.append(text('li','No assignment events recorded. Earlier assignments may predate case history.'));
   list.append(list.firstElementChild);
   limitContent(list.parentElement,[...list.children],2);
   el('case-audit-link').hidden=!history.docs.length;
   el('case-audit-link').href=`/admin-audit-logs?target=${encodeURIComponent(id)}`;
  }catch{if(version===requestVersion)el('case-feedback').textContent='Case or history unavailable. Close and reopen to retry.';}
 }
 async function release(event){
  event.preventDefault();const r=selected,reason=el('case-release-reason').value.trim();
  if(releasing||!r||!r.assigned_to||!!r.release_request||closed(r)||reason.length<3||reason.length>1000)return;
  releasing=true;const version=requestVersion;
  const button=el('case-release-submit');button.disabled=true;el('case-feedback').textContent='Releasing assignment…';
  try{
   const {error}=await window.__suriinSupabase.rpc('release_case_assignment',{p_report_id:r.id,p_reason:reason,p_expected_owner:r.assigned_to,p_expected_claim:r.claimedAt||r.claimed_at||null});
   if(error)throw error;
   await loadAdminOverview();if(version===requestVersion){await open(r.id);el('case-feedback').textContent='Assignment released. The case is available for another expert to claim.';}
  }catch{if(version===requestVersion)el('case-feedback').textContent='Release was not confirmed. The assignment may have changed. Close and reopen the case before retrying.';}finally{releasing=false;}
 }
 window.SuriinOversight={init,initDrawer,open,update,age,closed,setExperts(users){experts=users;}};
})();
