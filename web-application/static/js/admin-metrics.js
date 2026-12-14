/* Shared definitions for admin overview and analytics. Unknown is never zero. */
(() => {
  const normalize = value => String(value || '').trim().toLowerCase().replace(/_/g,' ');
  const time = value => { const n=Date.parse(value); return Number.isFinite(n)?n:null; };
  const score = report => {
    if (report.risk_score === null || report.risk_score === undefined || report.risk_score === '') return null;
    let n=Number(report.risk_score); if(n>1)n/=100;
    return Number.isFinite(n)&&n>=0&&n<=1?n:null;
  };
  const unassigned = r => ['pending','unassigned'].includes(normalize(r.status)) && !r.assigned_to;
  const investigating = r => ['under investigation','investigating','under review'].includes(normalize(r.status));
  const resolved = r => ['resolved','reviewed','dismissed','confirmed'].includes(normalize(r.status));
  const high = r => score(r)>=.7 || ['high','critical'].includes(normalize(r.ai_verdict));
  const today = (r,now=new Date()) => time(r.created_at)!==null && new Date(r.created_at).toISOString().slice(0,10)===now.toISOString().slice(0,10);
  const expertVerdict = r => {
    if(normalize(r.status)==='dismissed')return null;
    const v=normalize(r.expert_verdict || r.expertVerdict);
    if (['confirmed scam','confirmed threat','scam'].includes(v)) return true;
    if (['verified safe','safe','legitimate'].includes(v)) return false;
    return null;
  };
  const aiVerdict = r => {
    // Model decisions only. The combined risk index is not a model prediction.
    const model=r.scan_snapshot?.version===1 ? r.scan_snapshot.nlp_analysis : r.nlp_analysis || r.ai_analysis;
    if(r.scan_snapshot?.version===1 && !model)return null;
    if(typeof model?.is_scam==='boolean')return model.is_scam;
    const v=normalize(model?.status || r.ai_status || r.ai_verdict);
    if(['scam','threat','suspicious','warning','critical','high','confirmed scam'].includes(v))return true;
    if(['safe','clean','non scam','legitimate'].includes(v))return false;
    return null;
  };
  const sec = r => r.sec_match===true || (r.scan_snapshot?.registry_matches || r.registry_matches || []).some(m=>String(m.source||'').toUpperCase()==='SEC' && m.type!=='WHITELIST') ||
    (r.gov_records?.is_flagged===true && String(r.gov_records?.source||'').toUpperCase()==='SEC');
  function agreement(reports) {
    const eligible=reports.filter(r=>resolved(r)&&expertVerdict(r)!==null&&aiVerdict(r)!==null);
    const agreed=eligible.filter(r=>expertVerdict(r)===aiVerdict(r)).length;
    return {eligible:eligible.length,agreed,changes:eligible.length-agreed,percent:eligible.length?Math.round(agreed/eligible.length*1000)/10:null};
  }
  function counts(reports,now=new Date()) {
    return {total:reports.length,unassigned:reports.filter(unassigned).length,investigating:reports.filter(investigating).length,
      resolved:reports.filter(resolved).length,highToday:reports.filter(r=>high(r)&&today(r,now)).length};
  }
  function filter(reports,key,now=new Date()) {
    return reports.filter(r=>key==='unassigned'?unassigned(r):key==='investigating'?investigating(r):key==='resolved'?resolved(r):key==='high-today'?high(r)&&today(r,now):true);
  }
  function platforms(reports,now=Date.now()) {
    const result={};
    for(const r of reports) {
      const created=time(r.created_at); if(created===null||created<now-30*86400000||created>now)continue;
      let host='Unknown platform';
      try { host=new URL(r.url).hostname.replace(/^www\./,''); if(/(^|\.)(facebook\.com|messenger\.com)$/.test(host))host='Facebook'; } catch {}
      result[host]=(result[host]||0)+1;
    }
    return Object.entries(result).sort((a,b)=>b[1]-a[1]);
  }
  window.SuriinAdminMetrics={time,score,unassigned,investigating,resolved,high,today,expertVerdict,aiVerdict,sec,agreement,counts,filter,platforms};
})();
