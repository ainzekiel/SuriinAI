import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const read=path=>fs.readFileSync(new URL('../'+path,import.meta.url),'utf8');
function metrics(){const h=vm.createContext({window:{},URL,Date});vm.runInContext(read('web-application/static/js/admin-metrics.js'),h);return h.window.SuriinAdminMetrics;}
test('agreement excludes unknown verdicts and counts scam and safe agreements',()=>{
 const m=metrics();assert.equal(m.agreement([{status:'Pending',ai_verdict:'CRITICAL'}]).percent,null);
 const a=m.agreement([
  {status:'Reviewed',ai_verdict:'WARNING',expert_verdict:'Confirmed Threat'},
  {status:'Resolved',ai_verdict:'SAFE',expert_verdict:'Verified Safe'},
  {status:'Dismissed',ai_verdict:'CRITICAL',expert_verdict:'Verified Safe'},
  {status:'Resolved',ai_verdict:'CRITICAL',expert_verdict:'Verified Safe'},
  {status:'Resolved',risk_score:1,expert_verdict:'Confirmed Threat'},
  {status:'Resolved',ai_verdict:'SAFE',expert_verdict:'Awaiting review'}
 ]);assert.equal(a.eligible,3);assert.equal(a.agreed,2);assert.equal(a.changes,1);assert.equal(a.percent,66.7);
});
test('counts distinguish scores, current assignment and UTC dates',()=>{
 const m=metrics(),now=new Date('2026-10-23T02:00:00Z');
 const reports=[{status:'Pending',risk_score:70,created_at:'2026-10-23T01:00:00Z'},
 {status:'Pending',assigned_to:'expert',risk_score:.4,created_at:'2026-10-23T01:00:00Z'},
 {status:'Under Investigation',risk_score:.9,created_at:'2026-10-23T01:00:00+08:00'},
 {status:'Resolved',risk_score:50,created_at:'2026-10-23T01:00:00Z'}];
 const c=m.counts(reports,now);assert.equal(c.unassigned,1);assert.equal(c.investigating,1);assert.equal(c.highToday,1);assert.equal(c.resolved,1);
 assert.equal(m.filter(reports,'high-today',now).length,c.highToday);
 assert.equal(m.sec({matched_company:'An organization'}),false);
 assert.equal(m.sec({registry_matches:[{source:'SEC',type:'BLACKLIST'}]}),true);
});
test('platform summary counts recent reports without inventing categories',()=>{
 const m=metrics(),now=Date.parse('2026-10-23T00:00:00Z');
 const groups=m.platforms([{url:'https://messenger.com',created_at:'2026-10-22T00:00:00Z'},{url:'https://facebook.com',created_at:'2026-08-01T00:00:00Z'}],now);
 assert.equal(groups.length,1);assert.equal(groups[0][0],'Facebook');assert.equal(groups[0][1],1);
});
test('extension zero, unavailable and authenticated refresh are distinct',async()=>{
 const el=()=>({textContent:'',className:'',classList:{add(){},remove(){}}}),elements={};
 const h=vm.createContext({metricUnassignedValue:el(),metricInvestigationValue:el(),metricCriticalValue:el(),metricUnassignedDot:el(),metricInvestigationDot:el(),metricCriticalDot:el(),
 document:{getElementById:id=>elements[id]||(elements[id]=el())},WEB_APP_URL:'http://local',AbortSignal,Date,
 chrome:{storage:{local:{get:async()=>({suriin_id_token:'test-token'})}}},
 fetch:async(url,options)=>{assert.equal(options.headers.Authorization,'Bearer test-token');return {ok:true,json:async()=>({success:true,metrics:{unassigned_queue:0,under_investigation:2,high_risk_reports_today:1},updated_at:'2026-10-23T00:00:00Z'})};}});
 const source=read('chrome-extension/popup.js'),start=source.indexOf('function setMetricLoadingState(');
 vm.runInContext(source.slice(start,source.indexOf('async function handleAdminOpenAnalytics',start)),h);
 await h.fetchOperationalMetrics();assert.equal(h.metricUnassignedValue.textContent,'0');assert.equal(h.metricCriticalValue.textContent,'1');
 h.fetch=async()=>({ok:true,json:async()=>({success:false})});await h.fetchOperationalMetrics();assert.equal(h.metricUnassignedValue.textContent,'Unavailable');
 assert.equal(elements['btn-admin-refresh'].disabled,false);
});
test('admin scanner starts and relay paths have role guards',()=>{
 const background=read('chrome-extension/background.js'),content=read('chrome-extension/content.js');
 assert.match(background,/case 'START_AUTO_SCAN':[\s\S]{0,180}suriin_user_role === 'admin'/);
 assert.match(background,/case 'SCAN_CONVERSATION_TARGET':[\s\S]{0,250}suriin_user_role === 'admin'/);
 assert.match(content,/async function startAutoScanObserver\(\)[\s\S]{0,220}suriin_user_role === 'admin'/);
});

test('overview renders paged counts and cases before registry status and handles failed reports',async()=>{
 const elements={},el=()=>({append(){},replaceChildren(){}}),get=id=>elements[id]??=el();
 let finish,fail=false,cases;
 const pending=new Promise(resolve=>{finish=resolve});
 const reports=[{id:'1',status:'Pending'},{id:'2',status:'Resolved'}];
 const window={addEventListener(){},SuriinAdminMetrics:metrics(),CaseReview:{auditEvents:()=>[]},
   SuriinOversight:{update(rows){cases=rows}},
   __suriinRecords:{table(){return {sort(){return this},limit(){return this},get:async()=>({docs:[]})}}},
   __suriinSupabase:{auth:{getSession:async()=>({data:{session:{access_token:'mock'}}})},
     from(table){return {select(fields){assert.ok(!fields.includes('*'));return this},order(){return this},limit(){return this},
       gt(key,id){this.cursor=id;return this},then(resolve){
         if(table==='users')return resolve({data:[],count:0});
         if(fail)return resolve({error:{code:'offline'}});
         resolve({data:reports.filter(r=>r.id>(this.cursor||'')).slice(0,1),count:2});
       }}}}};
 const ctx=vm.createContext({window,document:{getElementById:get,createElement:el,querySelectorAll:()=>[]},AbortSignal,fetch:()=>pending});
 vm.runInContext(read('web-application/static/js/admin-dashboard.js'),ctx);
 const loading=ctx.loadAdminOverview();
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(get('stat-total-reports').textContent,2);
 assert.equal(get('stat-unassigned-reports').textContent,1);
 assert.equal(cases.length,2);
 finish({ok:true,json:async()=>({job:null})});
 await loading;
 assert.equal(get('admin-overview-refresh').disabled,false);
 assert.doesNotMatch(get('admin-overview-updated').textContent,/unavailable/);
 fail=true;
 await ctx.loadAdminOverview();
 assert.equal(get('stat-total-reports').textContent,'Unavailable');
 assert.equal(cases,null);
});
