/* Pure analytics definitions: original scan, current ownership, final expert review. */
(() => {
 const norm=v=>String(v||'').trim().toLowerCase();
 const closed=r=>['resolved','reviewed','dismissed','confirmed'].includes(norm(r.status));
 const time=v=>{if(!v)return null;const n=new Date(v?.iso||v).getTime();return Number.isFinite(n)?n:null;};
 const reviewer=r=>r.reviewedBy||r.resolved_by_uid||r.reviewed_by;
 const closedAt=r=>time(r.resolvedAt||r.resolved_at||r.reviewedAt||r.dismissedAt);
 const verdict=r=>norm(r.status)==='dismissed'?null:['verified safe','safe','legitimate'].includes(norm(r.expert_verdict||r.expertVerdict))?false:['confirmed threat','confirmed scam','scam'].includes(norm(r.expert_verdict||r.expertVerdict))?true:null;
 const scans=r=>r.scan_snapshot?.version===1?(r.scan_snapshot.assessments?.length?r.scan_snapshot.assessments:[r.scan_snapshot]):[];
 function modelDecision(r){
  const parts=scans(r).map(a=>a.checks?.message?.status==='completed' && typeof a.nlp_analysis?.is_scam==='boolean'?a.nlp_analysis.is_scam:null);
  return parts.includes(true)?true:parts.length&&parts.every(v=>v===false)?false:null;
 }
 const add=(obj,k)=>{obj[k]=(obj[k]||0)+1;};
 function summarize(reports,uid,{days=30,now=Date.now()}={}){
  const unique=[...new Map(reports.map(r=>[r.id,r])).values()];
  const own=unique.filter(r=>reviewer(r)===uid||r.assigned_to===uid);
  const eligible=own.filter(r=>r.is_demo!==true);
  const start=days===null?-Infinity:now-days*86400000;
  const reviewed=eligible.filter(r=>reviewer(r)===uid&&closed(r)&&closedAt(r)!==null&&closedAt(r)>=start&&closedAt(r)<=now);
  const result={reviewed:reviewed.sort((a,b)=>closedAt(b)-closedAt(a)),active:eligible.filter(r=>r.assigned_to===uid&&!closed(r)).length,total:reviewed.length,safe:0,threat:0,unknown:0,averageMs:null,timed:0,compared:0,agreed:0,warningToSafe:0,clearToThreat:0,agreement:null,risks:{SAFE:0,LOW:0,MEDIUM:0,HIGH:0,CRITICAL:0,'Not recorded':0},suspected:{},confirmed:{},tactics:{},registry:{'SEC advisory':0,'SEC registration':0,'DTI advisory':0,'DTI registration':0},checks:{},missingDates:eligible.filter(r=>reviewer(r)===uid&&closed(r)&&closedAt(r)===null).length};
  for(const k of ['business','links','message'])result.checks[k]={completed:0,no_links:0,unavailable:0,not_checked:0,unknown:0};
  let duration=0;
  for(const r of reviewed){
   const v=verdict(r);result[v===true?'threat':v===false?'safe':'unknown']++;
   const claim=time(r.claimedAt||r.claimed_at),end=closedAt(r);
   if(claim!==null&&claim<=end){duration+=end-claim;result.timed++;}
   const decision=modelDecision(r);
   if(v!==null&&decision!==null){result.compared++;if(v===decision)result.agreed++;else result[decision?'warningToSafe':'clearToThreat']++;}
   const s=r.scan_snapshot?.version===1?r.scan_snapshot:null;
   add(result.risks,['SAFE','LOW','MEDIUM','HIGH','CRITICAL'].includes(s?.risk_level)?s.risk_level:'Not recorded');
   add(result.suspected,s?.scam_category||s?.scam_type||'Not recorded');
   if(v===true)add(result.confirmed,r.expert_category||'Not recorded');
   const parts=scans(r);
   for(const tactic of new Set(parts.flatMap(a=>(a.techniques||[]).map(t=>t.label||t.name).filter(Boolean))))add(result.tactics,tactic);
   for(const kind of Object.keys(result.registry)){
    const [source,type]=kind.split(' ');
    if(parts.some(a=>(a.registry_matches||[]).some(m=>String(m.source).toUpperCase()===source&&m.type===(type==='advisory'?'BLACKLIST':'WHITELIST'))))result.registry[kind]++;
   }
   for(const k of Object.keys(result.checks)){
    const states=parts.map(a=>a.checks?.[k]?.status);
    const outcome=states.some(s=>['error','failed','unavailable'].includes(s))?'unavailable':!states.length||states.some(s=>!['completed','no_links','not_checked'].includes(s))?'unknown':states.some(s=>s==='not_checked')?'not_checked':states.every(s=>s==='no_links')?'no_links':'completed';
    result.checks[k][outcome]++;
   }
  }
  result.averageMs=result.timed?duration/result.timed:null;
  result.agreement=result.compared?Math.round(result.agreed/result.compared*1000)/10:null;
  return result;
 }
 window.ExpertAnalyticsMetrics={summarize,modelDecision,closedAt,verdict};
})();
