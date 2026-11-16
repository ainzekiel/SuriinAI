/* Admin operational overview. Detailed comparisons and charts live in Analytics. */
'use strict';
window.addEventListener('suriin:auth-ready',event=>{
  if(event.detail.role!=='admin')return;
  document.getElementById('admin-overview-refresh').onclick=loadAdminOverview;
  window.SuriinOversight?.init();
  loadAdminOverview();
});
function overviewText(id,value){const el=document.getElementById(id);if(el)el.textContent=value;}
function overviewList(id,items,empty){
  const list=document.getElementById(id);list.replaceChildren();
  for(const item of items.length?items:[{text:empty}]){
    const li=document.createElement('li'),content=document.createElement(item.href?'a':'span');
    content.textContent=item.text;if(item.href)content.href=item.href;li.append(content);list.append(li);
  }
}
async function loadAdminOverview(){
  const button=document.getElementById('admin-overview-refresh');button.disabled=true;
  const db=window.__suriinRecords,m=window.SuriinAdminMetrics;
  try {
    const [reportsResult,usersResult,auditResult,registryResult]=await Promise.allSettled([
      db.table('scam_reports').all(),db.table('users').all(),db.table('audit_logs').sort('timestamp','desc').limit(10).get(),
      (async()=>{const {data}=await window.__suriinSupabase.auth.getSession();const response=await fetch('/api/v1/admin/scrapers/status',{headers:{Authorization:`Bearer ${data.session?.access_token || ''}`}});if(!response.ok)throw new Error('Unavailable');return response.json();})()
    ]);
    const reports=reportsResult.status==='fulfilled'?reportsResult.value.docs.map(doc=>({id:doc.id,...doc.data()})):null;
    const users=usersResult.status==='fulfilled'?usersResult.value.docs.map(doc=>({id:doc.id,...doc.data()})):null;
    window.SuriinOversight?.update(reports,users);
    const attention=[];
    if(reports){
      const counts=m.counts(reports);
      for(const [id,key] of [['stat-total-reports','total'],['stat-unassigned-reports','unassigned'],['stat-investigating-reports','investigating'],['stat-resolved-reports','resolved']])overviewText(id,counts[key]);
      if(counts.unassigned)attention.push({text:`${counts.unassigned} unassigned report${counts.unassigned===1?'':'s'} awaiting an expert claim`,href:'/admin-dashboard?cases=unassigned#case-oversight'});

    }else{
      for(const id of ['stat-total-reports','stat-unassigned-reports','stat-investigating-reports','stat-resolved-reports'])overviewText(id,'Unavailable');
      attention.push({text:'Report counts unavailable. Refresh to try again.'});
    }
    const job=registryResult.status==='fulfilled'?registryResult.value.job:null;
    if(registryResult.status==='rejected')attention.push({text:'Registry refresh status unavailable',href:'/admin-intelligence'});
    else if(job && ['failed','partial'].includes(job.status))attention.push({text:`Latest registry refresh ${job.status}. Review collection results.`,href:'/admin-intelligence'});
    overviewList('admin-attention',attention,'✓ Nothing needs attention.');
    const staffName=id=>{const u=(users||[]).find(u=>u.id===id);return u?.displayName||u?.name||'Staff';};
    const labels={CLAIM_REPORT:'Report claimed',ASSIGNMENT_CLAIMED:'Report claimed',RELEASE_ASSIGNMENT:'Case released',CASE_STATUS_CHANGED:'Case status updated',REVIEW_REPORT:'Verdict submitted',RESOLVE_REPORT:'Case resolved',ROLE_CHANGE:'Account role updated',SUSPEND_USER:'Expert account disabled',REACTIVATE_USER:'Expert account enabled',PROVISION_EXPERT:'Expert account created'};
    const activity= auditResult.status==='fulfilled'?window.CaseReview.auditEvents(auditResult.value.docs.map(doc=>({id:doc.id,...doc.data()}))).slice(0,5):null;
    const activityList=document.getElementById('admin-activity');activityList.replaceChildren();
    if(activity)for(const log of activity){const li=document.createElement('li'),title=document.createElement('strong'),meta=document.createElement('small'),link=document.createElement('a');
      title.textContent=window.CaseReview?.auditLabel(log.action, log.metadata)||labels[log.action]||'Staff activity';meta.textContent=staffName(log.actorId)+' · '+new Date(log.timestamp).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
      const isCase=log.targetType==='report';link.textContent=isCase?'View case →':'View event →';link.href=isCase?'/admin-dashboard?case='+encodeURIComponent(log.targetId)+'#case-oversight':'/admin-audit-logs?event='+encodeURIComponent(log.id);li.append(title,meta,link);activityList.append(li);
    }
    if(!activity?.length)overviewList('admin-activity',[],activity?'No recorded activity yet.':'Activity unavailable. Refresh to try again.');
    const workload=document.getElementById('admin-workload');workload.replaceChildren();
    const rows=reports&&users?users.filter(u=>String(u.role).toLowerCase()==='expert').map(u=>({id:u.id,name:u.displayName||u.name||'Expert',count:reports.filter(r=>r.assigned_to===u.id&&!m.resolved(r)).length})).sort((a,b)=>b.count-a.count):null;
    if(rows?.length)for(const r of rows){const tr=document.createElement('tr'),name=document.createElement('td'),count=document.createElement('td'),link=document.createElement('a');link.textContent=r.name;link.href='/admin-analytics?tab=expert-performance&expert='+encodeURIComponent(r.id);name.append(link);count.textContent=r.count;tr.append(name,count);workload.append(tr);}
    else {const tr=document.createElement('tr'),td=document.createElement('td');td.colSpan=2;td.textContent=rows?'No expert accounts yet.':'Workload unavailable.';tr.append(td);workload.append(tr);}
    overviewText('admin-overview-updated',`Last updated: ${new Date().toLocaleString()}${[reportsResult,usersResult,auditResult,registryResult].some(r=>r.status==='rejected')?' · Some sections unavailable':''}`);
  }catch{window.SuriinOversight?.update(null,[]);overviewText('admin-overview-updated','Overview unavailable. Refresh to try again.');
    for(const id of ['stat-total-reports','stat-unassigned-reports','stat-investigating-reports','stat-resolved-reports'])overviewText(id,'Unavailable');
    for(const id of ['admin-attention','admin-activity'])overviewList(id,[],'Unavailable. Refresh to try again.');
    const workload=document.getElementById('admin-workload');workload.replaceChildren();
    const row=document.createElement('tr'),cell=document.createElement('td');cell.colSpan=2;cell.textContent='Workload unavailable. Refresh to try again.';row.append(cell);workload.append(row);
  }
  finally{button.disabled=false;document.querySelectorAll('.stat-card .is-skeleton').forEach(el=>el.classList.remove('is-skeleton'));}
}
