/* One read-only assessment renderer for active and closed cases. */
(() => {
 'use strict';
 const bands={SAFE:'Low concern',LOW:'Low risk',MEDIUM:'Medium risk',HIGH:'High risk',CRITICAL:'Critical risk'};
 const categoryLabels={non_scam:'Non-scam',credential_phishing:'Credential phishing',investment:'Investment',prize_advance_fee:'Prize / advance fee',job_task:'Job / task',shopping:'Shopping',romance:'Romance',emergency_impersonation:'Emergency impersonation',other_scam:'Other scam',unclear:'Unclear'};
 const readableLabel=value=>categoryLabels[value]||String(value||'').replace(/_/g,' ');
 const node=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
 const snapshot=r=>r?.scan_snapshot?.version===1?r.scan_snapshot:null;
 function score(r){const s=snapshot(r);if(s)return s.final_risk_score;const n=r?.risk_score;if(typeof n!=='number'||!Number.isFinite(n)||n<0||n>100)return null;return n<=1?n*100:n;}
 function band(r){return snapshot(r)?.risk_level || (bands[r?.risk_level]?r.risk_level:null);}
 function label(r){const n=score(r);return `${bands[band(r)]||'Legacy risk score'}${n===null?' · Not recorded':` · ${Math.round(n)}/100`}`;}
 function category(r){return snapshot(r)?.scam_category || snapshot(r)?.scam_type || r?.suspected_category || 'Not recorded';}
 function disclosure(parent,title){const d=node('details');d.append(node('summary',title));parent.append(d);return d;}
 function render(r){
  const host=document.getElementById('expert-assessment');if(!host)return;host.replaceChildren();
  const s=snapshot(r),header=node('section'),risk=node('strong',label(r));risk.className='expert-overall-risk'+(band(r)==='CRITICAL'?' expert-overall-risk--critical':'');header.append(node('h3','Automated assessment'),risk,node('p','Model-suggested category (unverified): '+(s?.scam_category||s?.scam_type||r.suspected_category||'Not recorded')));
  if(s?.explanation||r.summary)header.append(node('p',s?.explanation||r.summary));
  if(!s)header.append(node('p','Detailed scan checks were not recorded for this older report. Missing findings are not evidence of safety.'));

  if(r.expert_category)header.append(node('p','Expert category: '+readableLabel(r.expert_category)));
  window.CaseReview?.summary(header,r);
  if(String(r.status).toLowerCase()==='dismissed' && !document.getElementById('modal-final-verdict-display'))header.append(node('h3','Dismissed'),node('p',r.verdict_reason||r.dismissalNotes||'No closure explanation recorded.'));
  if(r.release_request){const pending=node('aside','Release request pending — waiting for administrator approval. The case remains assigned to the current expert until a decision is made.');pending.className='case-request-status';pending.setAttribute?.('role','status');header.append(pending);}
  host.append(header);
  const evidence=node('section');evidence.append(node('h3','Submitted evidence'));
  const items=[...(r.evidence_items||[])].sort((a,b)=>(a.order||0)-(b.order||0));
  const primary=(s?.target_message_id && items.find(x=>x.message_id===s.target_message_id))||items.find(x=>x.support?.length);
  for(const [i,item] of items.entries()){
   const title=(r.is_group?'Participant '+participant(item.participant_number)+' · ':'')+'Message '+(item.message_number||i+1)+' · '+(item.direction==='outgoing'?'Outgoing':item.direction==='incoming'?'Incoming':'Direction not recorded');
   const card=node('article');card.className='expert-message';card.append(node('h4',title));
   const preview=node('p',item.text||'');preview.className='expert-message-preview';card.append(preview);
   const d=disclosure(card,'Show full message');d.open=item===primary;
   const update=()=>{preview.hidden=d.open;d.firstElementChild.textContent=d.open?'Collapse message':'Show full message';};
   d.addEventListener('toggle',update);update();d.append(node('blockquote',item.text||''));evidence.append(card);
   const reasons=[...new Set((item.support||[]).map(x=>x.name).filter(Boolean))];if(reasons.length)d.append(node('p','Recorded indicators: '+reasons.map(readableLabel).join(', ')));
  }
  if(!items.length)evidence.append(node('p',r.evidence||r.text||'No evidence recorded.'));
  if(r.user_context){const card=node('article');card.className='expert-message';card.append(node('h4','Reporter context'));const preview=node('p',r.user_context);preview.className='expert-message-preview';card.append(preview);const d=disclosure(card,'Show full context');d.append(node('blockquote',r.user_context));d.addEventListener('toggle',()=>{preview.hidden=d.open;d.firstElementChild.textContent=d.open?'Collapse context':'Show full context';});evidence.append(card);}
  const coverage=r.scan_coverage;if(coverage){evidence.append(node('p',`Checked ${coverage.analyzed??'an unknown number of'} received messages.${coverage.context_used?' Earlier messages were used for context.':''}${coverage.omitted?' Some messages were omitted.':''}${coverage.text_omitted?' Some text could not be checked.':''}${coverage.failed?' Some checks failed.':''}`));}
  host.append(evidence);
  if(s){const checks=node('section');checks.append(node('h3','Recorded checks'));
   const scans=s.assessments?.length?s.assessments:[s];
   if(scans.length>1)checks.append(node('p','The overall score summarizes the highest-risk assessment. Expand each check to review all recorded assessments.'));
   for(const [key,title] of [['business','Business checks'],['links','Link checks'],['message','Message checks']]){
    const d=disclosure(checks,title+' · '+checkSummary(scans,key));d.open=true;
    for(const [i,a] of scans.entries()){
     const state=a.checks?.[key]?.status;
     const section=node('div');section.className='assessment-check';if(scans.length>1)section.append(node('h4','Assessment '+(i+1)));
     if(key==='links'){
      const assessed=a.url_assessments||[];
      section.append(node('p',a.checks?.links?.label||checkSummary([a],key)));
      for(const link of assessed){section.append(node('p',link.url||link.domain));for(const f of link.flags||[])section.append(node('p',f));if(!link.flags?.length && link.score===0)section.append(node('p','No suspicious URL patterns found—safety not guaranteed.'));}
      for(const link of a.url_findings||[])if(!assessed.some(item=>item.url===link.url))section.append(node('p',(link.url||link.domain)+' · Pattern check not recorded.'));
     }else if(!state||['unavailable','failed','error'].includes(state)){section.append(node('p',state?'Check unavailable':'Outcome not recorded'));}
     else if(state==='not_checked'){section.append(node('p','Not checked for this assessment'));}
     else if(key==='business'){
      const matches=a.registry_matches||[];section.append(node('p',matches.length?'Registry matches recorded':'No matching record'));
      for(const m of matches){section.append(node('p',`${m.source||'Source not recorded'} · ${m.type==='BLACKLIST'?'Advisory match':'Registration / trusted-list match'} · ${[m.entity_name,m.matched_domain].filter(Boolean).join(' · ')||'Record'}${m.context?' · '+m.context:''}`));if(m.source_url){try{const url=new URL(m.source_url);if(url.protocol==='https:'){const link=node('a','View registry source');link.href=url.href;link.target='_blank';link.rel='noopener noreferrer';section.append(link);}}catch{}}if(m.updated_at)section.append(node('small',' · Registry updated '+m.updated_at));}
      section.append(node('small','No match does not establish fraud. A registration match does not verify the sender or guarantee an offer is legitimate.'));
     }else{
      section.append(node('p',a.model_warning?'Scam warning signs found':'No strong warning signs found'));
      if(a.nlp_analysis?.explanation)section.append(node('p',a.nlp_analysis.explanation));
      const indicators=a.indicators||a.nlp_analysis?.indicators||[];
      if((a.techniques||[]).length || a.nlp_analysis?.scam_type)section.append(node('small','Category and tactic predictions below are unverified model suggestions. They may be incorrect even when the scam warning is correct; confirm them against the quoted evidence.'));
      for(const t of a.techniques||[]){const text=t.label||t.name||'Predicted tactic';section.append(node('p','Model-suggested tactic: '+text));}
      for(const finding of indicators){const p=node('p',(finding.name||finding.label||'Supported indicator')+': '+(finding.text||''));if(finding.source_message_id){const item=items.find(x=>x.message_id===finding.source_message_id);p.append(node('small',' · '+(item?'Message '+item.message_number:'Evidence reference '+finding.source_message_id)));}section.append(p);}
     }
     d.append(section);
    }
   }
   host.append(checks);

  }
  const full=document.getElementById('expert-case-reference');if(full){full.replaceChildren(node('span',shortRef(r.id)));const copy=node('button','Copy full ID');copy.type='button';copy.className='btn btn--ghost btn--sm';copy.onclick=async()=>{try{await navigator.clipboard.writeText(r.id);copy.textContent='Copied';}catch{copy.textContent=r.id;}};full.append(copy);const pdf=node('button','Preview report PDF');pdf.type='button';pdf.className='btn btn--ghost btn--sm';pdf.onclick=()=>window.SuriinPdfPreview.caseReport(r.id,pdf);full.append(pdf);} 
 }
 function checkSummary(scans,key){
  const states=scans.map(a=>a.checks?.[key]?.status);
  if(states.some(x=>['error','failed','unavailable'].includes(x)))return 'Check unavailable';
  if(states.some(x=>!x))return 'Outcome not recorded';
  if(states.every(x=>x==='not_checked'))return 'Not checked';
  if(key==='business' && states.some(x=>x==='not_checked'))return 'Partly checked';
  if(key==='business')return scans.some(a=>a.registry_matches?.length)?'Registry matches recorded':'No matching record';
  if(key==='links')return states.every(x=>x==='no_links')?'No links to check':scans.some(a=>a.url_assessments?.some(x=>x.score>0))?'Suspicious link patterns detected':states.some(x=>x==='not_checked')?'Partly checked':'No suspicious link patterns found';
  return scans.some(a=>a.model_warning)?'Scam warning signs found':states.some(x=>x==='not_checked')?'Partly checked':'No strong warning signs found';
 }
 function participant(n){let out='';while(n>0){n--;out=String.fromCharCode(65+n%26)+out;n=Math.floor(n/26);}return out||'Unknown';}
 const shortRef=id=>'#'+String(id||'').slice(-6).toUpperCase();
 window.ExpertAssessment={shortRef,snapshot,score,band,label,category,readableLabel,render};
})();
