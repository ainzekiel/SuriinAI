import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const context=vm.createContext({window:{}});
vm.runInContext(readFileSync(new URL('../web-application/static/js/expert-analytics-metrics.js',import.meta.url),'utf8'),context);
const {summarize,modelDecision}=context.window.ExpertAnalyticsMetrics;
const now=Date.parse('2026-10-28T12:00:00Z');
const report=(id,extra={})=>({id,status:'Resolved',reviewedBy:'me',assigned_to:'me',claimedAt:'2026-10-26T10:00:00Z',resolvedAt:'2026-10-26T12:00:00Z',expert_verdict:'Verified Safe',scan_snapshot:{version:1,risk_level:'HIGH',scam_category:'Prize scam',checks:{message:{status:'completed'},links:{status:'no_links'},business:{status:'completed'}},nlp_analysis:{is_scam:true},techniques:[{name:'urgency'}]},...extra});
test('current safe labels, recorded model decision and risk bands replace legacy cutoffs',()=>{
 const m=summarize([report('one',{risk_score:.01}),report('two',{expert_verdict:'Confirmed Threat',risk_score:.99})],'me',{now});
 assert.equal(m.safe,1);assert.equal(m.threat,1);assert.equal(m.agreement,50);assert.equal(m.compared,2);assert.equal(m.warningToSafe,1);assert.equal(m.risks.HIGH,2);assert.equal(m.averageMs,7200000);assert.equal(m.tactics.urgency,2);
});
test('release changes current workload, final reviewer gets credit, and reclosed cases count',()=>{
 const rows=[report('active',{status:'Under Investigation',reviewedBy:null}),report('released',{status:'Unassigned',assigned_to:null,reviewedBy:null}),report('other',{reviewedBy:'other'}),report('reclosed',{resolutionHistory:[{status:'Reopened'}]})];
 const m=summarize(rows,'me',{now});assert.equal(m.active,1);assert.equal(m.total,1);
});
test('legacy demo records stay excluded and ordinary records are deduplicated',()=>{
 const r=report('demo',{is_demo:true});const m=summarize([r,r],'me',{now});assert.equal(m.total,0);assert.equal(m.agreement,null);
 assert.equal(summarize([report('real'),report('real')],'me',{now}).total,1);
});
test('missing, future, negative and out-of-period timestamps never imply zero review time',()=>{
 const rows=[report('missing',{resolvedAt:null}),report('future',{resolvedAt:'2027-01-01'}),report('old',{resolvedAt:'2025-01-01'}),report('invalid',{claimedAt:'2026-10-27'}),report('noclaim',{claimedAt:null})];
 const m=summarize(rows,'me',{now,days:7});assert.equal(m.total,2);assert.equal(m.missingDates,1);assert.equal(m.timed,0);assert.equal(m.averageMs,null);
});
test('legacy and skipped NLP checks are excluded, never inferred from overall risk',()=>{
 const legacy=report('old',{scan_snapshot:null,risk_score:1,ai_verdict:'CRITICAL'});
 assert.equal(modelDecision(legacy),null);
 const skip=report('skip');skip.scan_snapshot.checks.message.status='not_checked';
 const m=summarize([legacy,skip],'me',{now});assert.equal(m.compared,0);assert.equal(m.risks['Not recorded'],1);assert.equal(m.checks.message.not_checked,1);assert.equal(m.checks.message.unknown,1);
});
test('multi-assessment checks, registry matches and tactics count cases rather than findings',()=>{
 const part=()=>({checks:{message:{status:'completed'},links:{status:'completed'},business:{status:'completed'}},nlp_analysis:{is_scam:false},techniques:[{name:'urgency'}],registry_matches:[{source:'DTI',type:'WHITELIST'}]});
 const r=report('multi');r.scan_snapshot.assessments=[part(),part()];r.scan_snapshot.assessments[1].checks.links.status='unavailable';
 assert.equal(modelDecision(r),false);const m=summarize([r],'me',{now});assert.equal(m.registry['DTI registration'],1);assert.equal(m.tactics.urgency,1);assert.equal(m.checks.links.unavailable,1);assert.equal(m.agreement,100);
 r.scan_snapshot.assessments[1].checks.message.status='not_checked';assert.equal(modelDecision(r),null);
});
test('expert-confirmed categories do not substitute model predictions',()=>{
 const m=summarize([report('a',{expert_verdict:'Confirmed Threat'}),report('b',{expert_verdict:'Confirmed Threat',expert_category:'Impersonation'})],'me',{now});
 assert.equal(m.suspected['Prize scam'],2);assert.equal(m.confirmed['Not recorded'],1);assert.equal(m.confirmed.Impersonation,1);
});

test('analytics page removes demo control, shows empty charts, and distinguishes retrieval failure',async()=>{
 class Element {
  constructor(){this.value='';this.textContent='';this.children=[];this.style={};this.events={};this.checked=false;}
  insertRow(){const row=new Element();this.append(row);return row;}
  insertCell(){const cell=new Element();this.append(cell);return cell;}
  append(n){this.children.push(n);} replaceChildren(){this.children=[];} setAttribute(){}
  addEventListener(type,fn){this.events[type]=fn;}
 }
 const html=readFileSync(new URL('../web-application/templates/expert-analytics.html',import.meta.url),'utf8');
 const elements=Object.fromEntries([...html.matchAll(/id="([^"]+)"/g)].map(m=>[m[1],new Element()]));
 elements['analytics-period'].value='all';elements['analytics-category-source'].value='suspected';
 let ready,fail=false;const fields=[];
 const demo=report('demo',{is_demo:true});
 const ctx=vm.createContext({window:{suriinSession:{currentUser:async()=>({id:'me'})},__suriinRecords:{table:()=>({filter:field=>{fields.push(field);return {all:async()=>{if(fail)throw Error('offline');return {docs:[{id:demo.id,data:()=>demo}]};}};}})}},document:{getElementById:id=>{assert.ok(elements[id],`Missing template ID ${id}`);return elements[id];},createElement:()=>new Element(),addEventListener:(event,fn)=>{ready=fn;},documentElement:{}},getComputedStyle:()=>({getPropertyValue:()=>''}),Chart:class{destroy(){}},ExpertAnalyticsMetrics:context.window.ExpertAnalyticsMetrics});
 vm.runInContext(readFileSync(new URL('../web-application/static/js/expert-analytics.js',import.meta.url),'utf8'),ctx);
 await ready();assert.equal(elements['ea-total'].textContent,0);assert.match(elements['analytics-feedback'].textContent,/recorded assignments/);assert.equal(fields.length,4);
 assert.equal(elements['analytics-demo'],undefined);assert.equal(elements['ea-counts-categories'].children[0].textContent,'No recorded cases: 0');
 fail=true;await elements['analytics-refresh'].events.click();assert.equal(elements['ea-total'].textContent,'—');assert.match(elements['analytics-feedback'].textContent,/Couldn’t load/);assert.equal(elements['analytics-content'].hidden,false);assert.equal(elements['analytics-refresh'].disabled,false);
});
