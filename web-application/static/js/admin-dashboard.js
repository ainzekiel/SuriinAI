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

// Only fetch list fields. The case drawer loads evidence and notes on demand.
async function overviewRows(table, fields) {
  const rows=[];
  let total;
  do {
    let query=window.__suriinSupabase.from(table).select(fields,rows.length?{}:{count:'exact'})
      .order('id').limit(500);
    if(rows.length)query=query.gt('id',rows.at(-1).id);
    const {data,error,count}=await query;
    if(error)throw error;
    if(!rows.length)total=count;
    if(!Number.isInteger(total)||(!data.length && rows.length<total))throw Error('Incomplete list');
    rows.push(...data);
  } while(rows.length<total);
  return rows;
}

function renderCounts(reports){
  const m=window.SuriinAdminMetrics;
  const attention=[];
    if(reports){
      const counts=m.counts(reports);
      for(const [id,key] of [['stat-total-reports','total'],['stat-unassigned-reports','unassigned'],['stat-investigating-reports','investigating'],['stat-resolved-reports','resolved']])overviewText(id,counts[key]);
      if(counts.unassigned)attention.push({text:`${counts.unassigned} unassigned report${counts.unassigned===1?'':'s'} awaiting an expert claim`,href:'/admin-dashboard?cases=unassigned#case-oversight'});

    }else{
      for(const id of ['stat-total-reports','stat-unassigned-reports','stat-investigating-reports','stat-resolved-reports'])overviewText(id,'Unavailable');
      attention.push({text:'Report counts unavailable. Refresh to try again.'});
    }

  document.querySelectorAll('.stat-card .is-skeleton').forEach(el=>el.classList.remove('is-skeleton'));
  return attention;
}
function renderActivity(activity,users){
    const staffName=id=>{const u=(users||[]).find(u=>u.id===id);return u?.displayName||u?.name||'Staff';};
    const labels={CLAIM_REPORT:'Report claimed',ASSIGNMENT_CLAIMED:'Report claimed',RELEASE_ASSIGNMENT:'Case released',CASE_STATUS_CHANGED:'Case status updated',REVIEW_REPORT:'Verdict submitted',RESOLVE_REPORT:'Case resolved',ROLE_CHANGE:'Account role updated',SUSPEND_USER:'Expert account disabled',REACTIVATE_USER:'Expert account enabled',PROVISION_EXPERT:'Expert account created'};
    const activityList=document.getElementById('admin-activity');activityList.replaceChildren();
    if(activity)for(const log of activity){const li=document.createElement('li'),title=document.createElement('strong'),meta=document.createElement('small'),link=document.createElement('a');
      title.textContent=window.CaseReview?.auditLabel(log.action, log.metadata)||labels[log.action]||'Staff activity';meta.textContent=staffName(log.actorId)+' · '+new Date(log.timestamp).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
      const isCase=log.targetType==='report';link.textContent=isCase?'View case →':'View event →';link.href=isCase?'/admin-dashboard?case='+encodeURIComponent(log.targetId)+'#case-oversight':'/admin-audit-logs?event='+encodeURIComponent(log.id);li.append(title,meta,link);activityList.append(li);
    }
    if(!activity?.length)overviewList('admin-activity',[],activity?'No recorded activity yet.':'Activity unavailable. Refresh to try again.');

}
function renderWorkload(reports,users){
  const m=window.SuriinAdminMetrics;
    const workload=document.getElementById('admin-workload');workload.replaceChildren();
    const rows=reports&&users?users.filter(u=>String(u.role).toLowerCase()==='expert').map(u=>({id:u.id,name:u.displayName||u.name||'Expert',count:reports.filter(r=>r.assigned_to===u.id&&!m.resolved(r)).length})).sort((a,b)=>b.count-a.count):null;
    if(rows?.length)for(const r of rows){const tr=document.createElement('tr'),name=document.createElement('td'),count=document.createElement('td'),link=document.createElement('a');link.textContent=r.name;link.href='/admin-analytics?tab=expert-performance&expert='+encodeURIComponent(r.id);name.append(link);count.textContent=r.count;tr.append(name,count);workload.append(tr);}
    else {const tr=document.createElement('tr'),td=document.createElement('td');td.colSpan=2;td.textContent=rows?'No expert accounts yet.':'Workload unavailable.';tr.append(td);workload.append(tr);}

}
let overviewVersion=0;
async function loadAdminOverview(){
  const version=++overviewVersion;
  const button=document.getElementById('admin-overview-refresh');
  button.disabled=true;
  overviewText('admin-overview-updated','Loading overview...');
  let failed=false;
  async function section(name,read){
    try{return await read();}
    catch(error){failed=true;console.warn('Admin overview unavailable',name,error?.code);return null;}
  }
  const reports=section('reports',async()=>{
    const rows=await overviewRows('scam_reports',
      'id,status,assigned_to,created_at,data->claimedAt,data->claimed_at,data->queue_entered_at,data->release_request,data->reopen_request');
    for(const row of rows){
      for(const key of ['claimedAt','claimed_at','queue_entered_at'])row[key]=row[key]?.iso??row[key];
    }
    return rows;
  });
  const users=section('users',()=>overviewRows('users','id,name,email,role'));
  const audit=section('activity',async()=>{
    const result=await window.__suriinRecords.table('audit_logs').sort('timestamp','desc').limit(10).get();
    return window.CaseReview.auditEvents(result.docs.map(doc=>({id:doc.id,...doc.data()}))).slice(0,5);
  });
  const registry=section('registry',async()=>{
    const {data}=await window.__suriinSupabase.auth.getSession();
    const response=await fetch('/api/v1/admin/scrapers/status',{
      headers:{Authorization:'Bearer '+data.session.access_token},signal:AbortSignal.timeout(8000)
    });
    if(!response.ok)throw Error('Unavailable');
    return response.json();
  });
  const counts=reports.then(rows=>{
    if(version!==overviewVersion)return;
    const attention=renderCounts(rows);
    overviewList('admin-attention',[...attention,{text:'Checking registry status...'}]);
    overviewText('admin-overview-updated','Finishing overview...');
    return attention;
  });
  const sections=await Promise.allSettled([
    Promise.all([reports,users]).then(([rows,staff])=>{
      if(version!==overviewVersion)return;
      renderWorkload(rows,staff);
      window.SuriinOversight?.update(rows,staff||[]);
    }),
    Promise.all([audit,users]).then(([logs,staff])=>{
      if(version===overviewVersion)renderActivity(logs,staff);
    }),
    Promise.all([counts,registry]).then(([attention,status])=>{
      if(version!==overviewVersion)return;
      const job=status?.job;
      if(!status)attention.push({text:'Registry refresh status unavailable',href:'/admin-intelligence'});
    else if(job && ['failed','partial'].includes(job.status))attention.push({text:`Latest registry refresh ${job.status}. Review collection results.`,href:'/admin-intelligence'});
    overviewList('admin-attention',attention,'✓ Nothing needs attention.');

    })
  ]);
  if(version!==overviewVersion)return;
  button.disabled=false;
  const partial=failed||sections.some(r=>r.status==='rejected');
  overviewText('admin-overview-updated','Last updated: '+new Date().toLocaleString()+(partial?' - Some sections unavailable':''));
}
