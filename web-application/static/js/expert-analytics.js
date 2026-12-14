/* Personal analytics: fetch complete paginated ownership/reviewer sets, then aggregate. */
(() => {
 'use strict';
 const $=id=>document.getElementById(id),text=(id,value)=>{$(id).textContent=value;};
 let reports=[],uid=null,loaded=false,busy=false;
 let page=1;
 function reportTable(rows){
  const body=$('ea-reports');body.replaceChildren();
  const pages=Math.max(1,Math.ceil(rows.length/10));
  page=Math.min(page,pages);
  for(const report of rows.slice((page-1)*10,page*10)){
   const row=body.insertRow(),link=document.createElement('a');
   link.href='/expert-dashboard?report_id='+encodeURIComponent(report.id);
   link.textContent=report.id;row.insertCell().append(link);
   row.insertCell().textContent=report.status;
   const verdictCell=row.insertCell();
   if(String(report.status).toLowerCase()==='dismissed'){
    const badge=document.createElement('span');
    badge.className='badge badge--verdict-invalid';
    badge.textContent='Dismissed';
    verdictCell.append(badge);
   }else verdictCell.textContent=report.expert_verdict||report.expertVerdict||'Not recorded';
   row.className='row-clickable';row.onclick=e=>{if(!e.target.closest('a'))location.assign(link.href);};
  }
  if(!rows.length){const cell=body.insertRow().insertCell();cell.colSpan=3;cell.textContent='No reviewed reports in this period.';}
  text('ea-page',page+' / '+pages);
  $('ea-prev').disabled=page===1;$('ea-next').disabled=page===pages;
 }
 const charts=new Map();
 function unavailable(message){
  reportTable([]);
  for(const key of ['active','total','safe','threat','duration','agreement'])text('ea-'+key,'—');
  for(const key of ['duration-detail','agreement-detail','changes','registry'])text('ea-'+key,message);
  for(const c of charts.values())c.destroy();charts.clear();
  for(const key of ['verdicts','risk','categories','tactics']){text('ea-empty-'+key,message);$('ea-counts-'+key).replaceChildren();}
  const body=$('ea-check-rows');body.replaceChildren();const row=document.createElement('tr'),cell=document.createElement('td');cell.colSpan=6;cell.textContent=message;row.append(cell);body.append(row);
 }
 function chart(key,counts,empty){
  const entries=Object.entries(counts).length?Object.entries(counts):[['No recorded cases',0]],hasData=entries.some(([,n])=>n>0);
  const list=$('ea-counts-'+key);list.replaceChildren();
  for(const [label,n] of entries){const li=document.createElement('li');li.textContent=label+': '+n;list.append(li);}
  if(!entries.length){const li=document.createElement('li');li.textContent=empty;list.append(li);}
  charts.get(key)?.destroy();charts.delete(key);
  text('ea-empty-'+key,hasData?'':empty);
  if(typeof Chart!=='function'){text('ea-empty-'+key,'Chart unavailable. Counts appear below.');return;}
  const color=getComputedStyle(document.documentElement).getPropertyValue('--clr-text-secondary').trim()||'#aaa';
  charts.set(key,new Chart($('ea-chart-'+key),{type:'bar',data:{labels:entries.map(([label])=>label),datasets:[{label:'Cases',data:entries.map(([,n])=>n),backgroundColor:'#8178ed',borderRadius:4}]},options:{indexAxis:'y',responsive:true,maintainAspectRatio:false,plugins:{legend:{display:false}},scales:{x:{beginAtZero:true,ticks:{precision:0,color},grid:{color:'rgba(148,163,184,.12)'}},y:{ticks:{color},grid:{display:false}}}}}));
 }
 function render(){
  if(!loaded)return;
  const period=$('analytics-period').value;
  const m=ExpertAnalyticsMetrics.summarize(reports,uid,{days:period==='all'?null:Number(period)});
  reportTable(m.reviewed);
  for(const key of ['active','total','safe','threat'])text('ea-'+key,m[key]);
  const mins=m.averageMs===null?null:Math.round(m.averageMs/60000);
  text('ea-duration',mins===null?'—':mins<60?mins+' min':Math.floor(mins/60)+' h '+mins%60+' min');
  text('ea-duration-detail',m.timed?`Latest claim to resolution · ${m.timed} timed cases out of ${m.total} resolved.`:'No cases with valid claim and resolution times.');
  text('ea-agreement',m.agreement===null?'—':m.agreement+'%');
  text('ea-agreement-detail',m.compared?`${m.agreed} agreements out of ${m.compared} comparable reviews.`:'No comparable NLP decisions and expert verdicts in this period.');
  text('ea-changes',`NLP warning → expert safe: ${m.warningToSafe}. NLP no warning → expert threat: ${m.clearToThreat}. Excluded from comparison: ${m.total-m.compared}.`);
  chart('verdicts',{'Verified safe':m.safe,'Confirmed threat':m.threat,'Verdict not recorded':m.unknown},'No resolved cases in this period.');
  chart('risk',m.risks,'No resolved cases in this period.');
  const confirmed=$('analytics-category-source').value==='confirmed';
  text('ea-category-description',confirmed?'Expert-recorded categories for confirmed threats only. Missing corrections remain Not recorded.':'Suspected categories from the submitted scan, across all reviewed cases.');
  chart('categories',confirmed?m.confirmed:m.suspected,confirmed?'No confirmed-threat reviews in this period.':'No resolved cases in this period.');
  chart('tactics',m.tactics,m.total?'No model-suggested tactics recorded.':'No resolved cases in this period.');
  const body=$('ea-check-rows');body.replaceChildren();
  for(const [key,label] of [['business','Business checks'],['links','Link checks'],['message','Message checks']]){
   const tr=document.createElement('tr');for(const value of [label,...['completed','no_links','unavailable','not_checked','unknown'].map(k=>key!=='links'&&k==='no_links'?'—':m.checks[key][k])]){const td=document.createElement('td');td.textContent=value;tr.append(td);}body.append(tr);
  }
  text('ea-registry',Object.entries(m.registry).map(([label,n])=>label+' matches: '+n).join(' · '));
  text('analytics-feedback','Metrics reflect your recorded assignments and reviews.');
 }
 async function refresh(){
  if(busy)return;busy=true;loaded=false;
  $('analytics-refresh').disabled=true;$('analytics-content').hidden=false;$('analytics-content').setAttribute('aria-busy','true');text('analytics-feedback','Loading analytics…');
  unavailable('Loading…');
  try{
   const user=await window.suriinSession.currentUser();if(!user){window.location.href='/';return;}uid=user.id;
   const sets=await Promise.all(['assigned_to','reviewedBy','resolved_by_uid','reviewed_by'].map(field=>window.__suriinRecords.table('scam_reports').filter(field,'==',uid).all()));
   reports=sets.flatMap(set=>set.docs.map(doc=>({id:doc.id,...doc.data()})));loaded=true;
   render();text('analytics-updated','Last updated '+new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}));
  }catch{
   reports=[];unavailable('Couldn’t load data. Use Refresh to retry.');
   text('analytics-feedback','Couldn’t load analytics. Use Refresh to try again.');text('analytics-updated','Update unavailable');
  }finally{busy=false;$('analytics-refresh').disabled=false;$('analytics-content').setAttribute('aria-busy','false');}
 }
 document.addEventListener('DOMContentLoaded',async()=>{
  $('dashboard-wrapper').style.display='';$('loading-overlay').style.display='none';
  $('ea-prev').onclick=()=>{page--;render();};$('ea-next').onclick=()=>{page++;render();};
  $('analytics-refresh').addEventListener('click',refresh);
  for(const id of ['analytics-period','analytics-category-source'])$(id).addEventListener('change',()=>{page=1;render();});
  await refresh();
 });
})();
