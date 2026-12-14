/* Reporter-facing presentation. Never renders internal investigation fields. */
(() => {
 'use strict';
 const reference=id=>'#'+String(id||'').slice(-6).toUpperCase();
 const closed=r=>['resolved','reviewed','dismissed','confirmed'].includes(String(r.status).toLowerCase());
 const verdict=r=>String(r.status).toLowerCase()==='dismissed'?'dismissed':String(r.expert_verdict||r.expertVerdict||'').trim().toLowerCase();
 const safe=r=>['safe','verified safe','benign','false positive'].includes(verdict(r));
 function outcome(r){
  if(!closed(r))return ['under investigation','investigating','under review'].includes(String(r.status).toLowerCase())?'Review in progress':'Awaiting review';
  if(String(r.status).toLowerCase()==='dismissed')return 'Dismissed';
  if(safe(r))return 'Verified safe';
  if(['confirmed threat','confirmed scam','scam','critical','malicious'].includes(verdict(r)))return 'Confirmed threat';
  return 'Review completed';
 }
 function matches(r,tab,status='all',result='all'){
  const state=String(r.status||'unassigned').trim().toLowerCase();
  if(tab==='resolved')return closed(r)&&(result==='all'||(result==='dismissed'?state==='dismissed':result==='safe'?safe(r):['confirmed threat','confirmed scam','scam','critical','malicious'].includes(verdict(r))));
  if(closed(r))return false;
  if(status==='all')return ['unassigned','pending','under investigation','investigating','under review','reviewing'].includes(state);
  return status==='Pending'?['pending','unassigned'].includes(state):['under investigation','investigating','under review'].includes(state);
 }
 function risk(r){
  const snapshot=r.scan_snapshot?.version===1?r.scan_snapshot:null;
  let score=snapshot?snapshot.final_risk_score:r.risk_score;
  if(typeof score!=='number'||!Number.isFinite(score)||score<0||score>100)return {label:'Not recorded',className:''};
  if(!snapshot&&score<=1)score*=100;
  const band=String(snapshot?.risk_level||r.risk_level||'').toUpperCase();
  const labels={SAFE:'Low concern',LOW:'Low',MEDIUM:'Medium',HIGH:'High',CRITICAL:'Critical'};
  return {label:`${labels[band]||'Recorded risk'} · ${Math.round(score)}/100`,className:band==='CRITICAL'?'badge--critical':['MEDIUM','HIGH'].includes(band)?'badge--warning':''};
 }
 function platform(r){
  try{const host=new URL(r.url).hostname.replace(/^www\./,'');return /(^|\.)(facebook|messenger)\.com$/.test(host)?'Facebook':host;}catch{return r.platform||'Not recorded';}
 }
 const node=(tag,text)=>{const el=document.createElement(tag);if(text!==undefined)el.textContent=text;return el;};
 function section(host,title){const el=node('section');el.className='user-report-section';el.append(node('h3',title));host.append(el);return el;}
 function message(host,title,text,context=false){
  text=String(text||'');
  const card=node('article');card.className='user-message';card.append(node('h4',title));
  // Explicit character previews make expansion depend on actual omitted content.
  const limit=context?240:320, truncated=text.length>limit;
  const preview=node('p',truncated?text.slice(0,limit).trimEnd()+'…':text);
  preview.className='user-message-preview';card.append(preview);
  if(truncated){
   const details=node('details'),summary=node('summary',context?'Show more':'Show full message'),full=node('blockquote',text);
   details.append(summary,full);
   details.addEventListener('toggle',()=>{preview.hidden=details.open;summary.textContent=details.open?'Show less':context?'Show more':'Show full message';});
   card.append(details);
  }
  host.append(card);
 }
 function checks(host,s){
  const scans=Array.isArray(s?.assessments)&&s.assessments.length?s.assessments:s?[s]:[];
  if(!scans.some(a=>a.checks))return;
  const details=node('details');details.className='user-report-section user-scan-checks';details.append(node('summary','View original scan checks'));
  for(const [key,title] of [['business','Business findings'],['links','Link findings'],['message','Message findings']]){
   const group=section(details,title);
   for(const [index,a] of scans.entries()){
    if(scans.length>1)group.append(node('h4','Message '+(index+1)));
    const state=a.checks?.[key]?.status;
    const labels={no_links:'No links were found to check.',not_checked:'Not checked.',unavailable:'Check unavailable.',failed:'Check unavailable.',error:'Check unavailable.'};
    if(key==='links'){
     const check=a.checks?.links;
     const assessed=a.url_assessments||[];
     group.append(node('p',check?.label||labels[state]||(state==='completed'?'Link check completed.':'Not recorded.')));
     if(check?.detail)group.append(node('p',check.detail));
     for(const link of assessed){
      group.append(node('p',link.url||link.domain||'Submitted link'));
      for(const flag of link.flags||[])group.append(node('p',flag));
      if(!link.flags?.length && link.score===0)group.append(node('p','No suspicious URL patterns found—safety not guaranteed.'));
     }
     for(const link of a.url_findings||[])if(!assessed.some(item=>item.url===link.url))
      group.append(node('p',(link.url||link.domain)+' · Pattern check not recorded.'));
     continue;
    }
    if(state!=='completed'){group.append(node('p',labels[state]||'Not recorded.'));continue;}
    if(key==='business'){
     const matches=a.registry_matches||[];
     if(!matches.length)group.append(node('p','No matching business record was recorded. This does not establish fraud.'));
     for(const m of matches)group.append(node('p',[m.entity_name,m.matched_domain,m.context?.replaceAll('_',' '),m.source,m.type==='BLACKLIST'?'Advisory match':'Registration / trusted-list match'].filter(Boolean).join(' · ')));
    }else{
     const tactics=a.techniques||a.nlp_analysis?.techniques||[];
     group.append(node('p',a.model_warning===true?'Warning signs found in the submitted message.':a.model_warning===false?'No strong warning signs found.':'Message check completed.'));
     for(const t of tactics)group.append(node('p','Suggested tactic: '+String(t.label||t.name||'Not recorded').replace(/_/g,' ')));
    }
   }
  }
  host.append(details);
 }
 function verdictClass(r){
  return !closed(r)?'badge--pending':safe(r)?'badge--verdict-safe':outcome(r)==='Confirmed threat'?'badge--verdict-threat':'badge--verdict-invalid';
 }
 function explanationText(host,value,fallback){
  const text=String(value||'').trim();
  if(!text){host.append(node('p',fallback));return;}
  const first=text.match(/^.*?[.!?](?:\s|$)/s)?.[0]?.trim()||text;
  let end=Math.min(first.length,220);
  if(end<first.length){const space=text.lastIndexOf(' ',end);if(space>100)end=space;}
  host.append(node('p',text.slice(0,end)+(end<first.length?'…':'')));
  const rest=text.slice(end).trim();
  if(rest){const details=node('details');details.className='user-explanation-details';details.append(node('summary','Supporting details'),node('p',rest));host.append(details);}
 }
 function automatedExplanation(r,s){
  // Use saved language only: never invent a reason from the risk score.
  const text=String(s?.explanation||s?.nlp_analysis?.explanation||r.summary||'').trim();
  const sentences=text.match(/[^.!?]+[.!?]*(?:\s|$)/g)||[text];
  const useful=sentences.filter(part=>!/^\s*(NLP model score:|Category prediction:)/i.test(part)).join('').trim();
  return useful||text;
 }
 function render(r,host=document.getElementById('user-report-content')){
  if(!host)return;host.replaceChildren();
  const isClosed=closed(r),result=outcome(r);
  const progress=node('p',isClosed?(safe(r)?'An expert marked your report as verified safe. Read the explanation below.':result==='Confirmed threat'?'An expert confirmed a threat. Review the explanation and recommended actions below.':result==='Dismissed'?'Your report was dismissed. Read the closure explanation below.':'The expert review is complete. Read the explanation below.'):
   result==='Review in progress'?'An expert is reviewing your report. You’ll be notified when the review is complete.':'Your report is awaiting expert review. You’ll be notified when the review is complete.');
  window.CaseReview?.summary(host,r);
  progress.className='user-report-progress';host.append(progress);
  if(r.is_demo)host.append(node('p','Demo report · Fictional messages and simulated findings for testing.'));
  if(isClosed){
   const explanation=section(host,result==='Dismissed'?'Closure explanation':'Expert explanation');
   const reason=safe(r)?r.safety_justification||r.safetyJustification||r.verdict_reason:r.verdict_reason;
   explanationText(explanation,reason,'No expert explanation was recorded.');
   if(r.closure_category)explanation.append(node('p','Closure category: '+r.closure_category));
   if(result!=='Dismissed'){
    const actions=section(host,'Recommended actions');
    actions.append(node('p',!safe(r)&&(r.remediation_plan||r.remediationPlan)||'No additional actions were recorded.'));
   }
  }
  const s=r.scan_snapshot?.version===1?r.scan_snapshot:null;
  const assessment=()=>{
   let panel;
   if(isClosed){panel=node('details');panel.className='user-report-section';panel.append(node('summary','Original automated assessment'));host.append(panel);}
   else panel=section(host,'Automated assessment');
   const rating=risk(r),badge=node('span',rating.label);
   badge.className='badge '+rating.className;panel.append(badge);
   const category=s?.scam_category||s?.scam_type||r.suspected_category;
   if(category)panel.append(node('p','Suspected category: '+String(category).replace(/_/g,' ')));
   explanationText(panel,automatedExplanation(r,s),'No specific automated explanation was saved with this report.');
   panel.append(node('small','Original automated risk score, not a probability or an expert verdict.'));
   if(!s)panel.append(node('p','Detailed scan information was not recorded for this older report.'));
  };
  if(!isClosed)assessment();
  const evidence=section(host,'Messages you submitted');
  const items=[...(Array.isArray(r.evidence_items)?r.evidence_items:[])].sort((a,b)=>(a.order||0)-(b.order||0));
  for(const [i,item] of items.entries())message(evidence,`Message ${item.message_number||i+1}${item.direction==='incoming'?' · Incoming':item.direction==='outgoing'?' · Outgoing':''}`,item.text||'');
  if(!items.length)message(evidence,'Submitted message',r.evidence||r.text||'No message text was recorded.');
  if(r.user_context||r.userContext)message(evidence,'Your additional context',r.user_context||r.userContext,true);
  if(r.url){evidence.append(node('h4','Submitted URL'),node('p',String(r.url)));}
  if(isClosed)assessment();
  checks(host,s);
 }
 window.UserReportView={reference,risk,platform,outcome,render,message,checks,matches,closed,verdictClass};
})();
