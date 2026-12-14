import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../chrome-extension/popup.js', import.meta.url), 'utf8');
function harness() {
  const elements = new Map();
  const element = () => ({ textContent: '', hidden: false, dataset: {}, children: [],
    style: { setProperty(key, value) { this[key] = value; } },
    replaceChildren() { this.children = []; }, appendChild(child) { this.children.push(child); },
    querySelector(selector) { return this.parts[selector]; }, parts: {} });
  for (const id of ['layer1-card', 'layer2-card', 'layer3-card']) {
    const card = element();
    card.parts['.layer-badge'] = element(); card.parts['.layer-detail'] = element();
    elements.set(id, card);
  }
  for (const id of ['threat-flags', 'threat-flags-list', 'scan-reason', 'result-title', 'result-message', 'result-advice', 'warning-signs', 'warning-signs-list', 'more-warning-signs', 'more-warning-signs-list', 'technical-predictions', 'technical-predictions-list', 'scan-details']) elements.set(id, element());
  const context = vm.createContext({URL, document: {getElementById: id => elements.get(id), createElement: element},
    viewResult: element(), resultLabel: element(), confidenceBar: element(), confidenceValue: element(), resultIcon: element()});
  vm.runInContext(fs.readFileSync(new URL('../chrome-extension/risk-contract.js', import.meta.url), 'utf8'), context);
  vm.runInContext(fs.readFileSync(new URL('../chrome-extension/conversation-privacy.js', import.meta.url), 'utf8'), context);
  const start = source.indexOf('function getRiskScore(');
  const end = source.indexOf('function renderSecurityScanResults(', start);
  vm.runInContext(source.slice(start, end), context);
  return {context, elements};
}

test('displays the backend level and a risk score out of 100', () => {
  const {context} = harness();
  for (const [score, level, label, color] of [[20,'SAFE','Minimal risk','#10B981'],[45,'LOW','Low risk','#3B82F6'],
    [61,'MEDIUM','Medium risk','#F59E0B'],[80,'HIGH','High risk','#F97316'],[100,'CRITICAL','Critical risk','#EF4444']]) {
    context.renderScanResults({final_risk_score: score, risk_level:level});
    assert.equal(context.resultLabel.textContent, label);
    assert.equal(context.viewResult.style['--risk-color'], color);
    assert.equal(context.confidenceValue.textContent, `${score}/100`);
  }
  // A supplied level is never recomputed from numerical client thresholds.
  context.renderScanResults({final_risk_score:35,risk_level:'MEDIUM'});
  assert.equal(context.resultLabel.textContent,'Medium risk');
  context.renderScanResults({final_risk_score:80});
  assert.equal(context.resultLabel.textContent,'Not available');
});

test('trusted names are not authenticated, flags use text only, stale flags clear', () => {
  const {context, elements} = harness();
  context.renderScanResults({final_risk_score:80,risk_level:'HIGH', input_type:'TEXT_WITH_URL', breakdown:{
    layer_1_list:{matched:true,type:'WHITELIST',source:'BSP',entity_name:'GCash',match_kind:'entity'}, layer_2_url_score:20, layer_3_nlp_score:60},
    flags:['<img src=x onerror=alert(1)>'],reason:'Suspicious copy'});
  assert.equal(elements.get('layer1-card').parts['.layer-badge'].textContent, 'Entity-name match');
  assert.match(elements.get('layer1-card').parts['.layer-detail'].textContent,/unverified/);
  assert.equal(elements.get('threat-flags-list').children.length,0);
  context.renderScanResults({final_risk_score:0,risk_level:'SAFE',flags:null});

  assert.equal(elements.get('threat-flags-list').children.length,0);
  assert.equal(elements.get('layer1-card').dataset.state,'neutral');
});

test('a LOW overall level still shows the independent NLP warning', () => {
  const {context,elements} = harness();
  const data = {final_risk_score:41,risk_level:'LOW',display_status:'warning',model_warning:true,
    nlp_analysis:{model_score:.41,is_scam:true,scam_category:'Prize advance fee',techniques:[]}, evidence:[]};
  context.renderScanResults(data);
  assert.equal(context.resultLabel.textContent,'Low risk');
  assert.equal(elements.get('layer3-card').parts['.layer-badge'].textContent,'Scam warning signs found');
  assert.match(elements.get('result-advice').textContent,/verify/i);
  assert.doesNotMatch(elements.get('layer3-card').parts['.layer-detail'].textContent,/%|probability/);
  assert.equal(elements.get('warning-signs-list').children.length,0);
  context.renderScanResults({...data,model_warning:false,nlp_analysis:{...data.nlp_analysis,is_scam:false}});
  assert.equal(elements.get('threat-flags-list').children.length,0);
});

test('registry overrides and supporting excerpts are represented truthfully', () => {
  const {context,elements} = harness();
  context.renderScanResults({final_risk_score:100,risk_level:'CRITICAL',nlp_skipped:true,url_skipped:true,
    breakdown:{layer_1_list:{matched:true,type:'BLACKLIST',source:'SEC'},layer_2_url_score:0,layer_3_nlp_score:0}});
  assert.match(elements.get('layer1-card').parts['.layer-badge'].textContent,/Registry advisory/);
  assert.equal(elements.get('layer2-card').dataset.state,'neutral');
  assert.equal(elements.get('layer3-card').parts['.layer-badge'].textContent,'Check unavailable');
  context.renderScanResults({final_risk_score:73,risk_level:'HIGH',evidence:[{text:'Pay the fee now',technique:'urgency'}]});
  assert.equal(elements.get('warning-signs-list').children.length,0);
});

test('chat aggregation retains real scores and levels instead of fixed 75 or 100', () => {
  const {context} = harness();
  const items = [{final_risk_score:41,risk_level:'LOW',display_status:'warning',model_warning:true},
    {final_risk_score:61,risk_level:'MEDIUM',display_status:'warning',model_warning:false}];
  const result = context.SuriinRisk.aggregate(items);
  assert.equal(result.final_risk_score,61);
  assert.equal(result.risk_level,'MEDIUM');
  assert.equal(result.model_warning,true);
  assert.equal(result.status,'warning');
  const low = context.SuriinRisk.aggregate([items[0]]);
  assert.equal(low.final_risk_score,41);
  assert.equal(low.risk_level,'LOW');
  assert.equal(context.SuriinRisk.aggregate([]),null);
  assert.throws(() => context.SuriinRisk.normalize({score:75,status:'warning'}));
  const combined = context.SuriinRisk.aggregate([
    {...items[0],nlp_analysis:{is_scam:true,model_score:.41,scam_category:'Other scam',techniques:[]}},
    {final_risk_score:48,risk_level:'MEDIUM',display_status:'warning',model_warning:false,
      nlp_analysis:{is_scam:false,model_score:.28,scam_category:'Non scam',techniques:[]}}]);
  context.renderScanResults(combined);
  assert.equal(combined.model_warning_scope,'other_chat_message');
  assert.equal(context.document.getElementById('layer3-card').parts['.layer-badge'].textContent,'No strong warning signs found');
  assert.match(context.document.getElementById('result-message').textContent,/Another scanned message/);
});

test('background calls the backend even with a locally cached entity match', async () => {
  const {context} = harness();
  const background = fs.readFileSync(new URL('../chrome-extension/background.js', import.meta.url), 'utf8');
  const start = background.indexOf('async function callScanAPI(');
  const end = background.indexOf('// ── RESULT HANDLING', start);
  let fetchCalls = 0;
  Object.assign(context, {API_ENDPOINT:'http://localhost/api/scan-text', sanitizeScanText: text => text,
    getWatchlist: async () => {throw new Error('Local bypass invoked');},
    chrome:{storage:{local:{get:async () => ({})}}}, AbortSignal, console,
    fetch:async () => {fetchCalls++; return {ok:true,json:async () => ({final_risk_score:3,risk_level:'SAFE',display_status:'warning',status:'INFORMATIONAL_WARNING'})};}});
  vm.runInContext(background.slice(start,end),context);
  const result = await context.callScanAPI('Avoid Bad Corp');
  assert.equal(fetchCalls,1);
  assert.equal(result.final_risk_score,3);
  assert.equal(result.risk_level,'SAFE');
  assert.equal(result.status,'warning');
});

test('inline popup normalization preserves all three backend layers', () => {
  const {context} = harness();
  const content = fs.readFileSync(new URL('../chrome-extension/content.js', import.meta.url), 'utf8');
  const start = content.indexOf('function normalizeAutoScanResultForPopup(');
  const end = content.indexOf('function createSuriinPopupIframeModal(', start);
  Object.assign(context, {window:{location:{href:'https://ordinary.example'}}, _suriinBubbleUi:new Map(), console});
  vm.runInContext(content.slice(start,end),context);
  const result = context.normalizeAutoScanResultForPopup({final_risk_score:61,risk_level:'MEDIUM',display_status:'warning',
    breakdown:{layer_1_list:{matched:false},layer_2_url_score:0,layer_3_nlp_score:61},
    ai_scan:{status:'SUSPICIOUS'},model_warning:true}, 'Example');
  assert.equal(result.final_risk_score,61);
  assert.equal(result.risk_level,'MEDIUM');
  assert.equal(result.breakdown.layer_3_nlp_score,61);
  assert.equal(result.breakdown.layer_2_url_score,0);
  assert.equal(result.status,'warning');
});

test('content chat session passes actual backend scores into its final result', () => {
  const {context} = harness();
  const content = fs.readFileSync(new URL('../chrome-extension/content.js', import.meta.url), 'utf8');
  const start = content.indexOf('function _finishSessionIfDone(');
  const end = content.indexOf('function _buildThreadBreakdown(', start);
  const sessions = new Map();
  Object.assign(context, {_suriinChatSessions:sessions,_buildThreadBreakdown:() => []});
  vm.runInContext(content.slice(start,end),context);
  let finished;
  const session = {pending:0,results:[],flaggedResults:[],flaggedTexts:[],marks:[],
    threatCount:0,warningCount:0,criticalCount:0,totalBubblesScanned:2,resolve:result => {finished=result;}};
  sessions.set('test',session);
  context._recordSessionScanResult(session,{success:true,final_risk_score:41,risk_level:'LOW',display_status:'warning',model_warning:true},'One','1','a');
  context._recordSessionScanResult(session,{success:true,final_risk_score:61,risk_level:'MEDIUM',display_status:'warning'},'Two','2','b');
  context._finishSessionIfDone('test');
  assert.equal(finished.overallScore,61);
  assert.equal(finished.overallStatus,'MEDIUM');
  assert.equal(finished.worstResult.model_warning,true);
  assert.equal(finished.threatCount,2);
  assert.equal(sessions.size,0);
});


test('compact summary shows only grounded indicators, with technical details closed', () => {
  const {context,elements} = harness();
  const data = {final_risk_score:92,risk_level:'CRITICAL',model_warning:true,scam_type:'prize_advance_fee',
    nlp_analysis:{model_score:.92,is_scam:true,scam_category:'Prize advance fee',techniques:[{name:'social_proof',label:'Social proof'},{name:'emotional_pressure',label:'Emotional pressure'},{name:'secrecy',label:'Secrecy'}]},
    indicators:[{name:'advance_fee',text:'Pay a processing fee to claim your prize'},
      {name:'scarcity',text:'Only two slots remain'}, {name:'secrecy',text:'Do not tell anyone'}]};
  context.renderScanResults(data);
  assert.equal(elements.get('result-title').textContent,'Possible prize scam');
  assert.equal(context.resultLabel.textContent,'Critical risk');
  assert.match(elements.get('result-message').textContent,/pay before receiving a prize/);
  assert.equal(elements.get('warning-signs-list').children.length,2);
  assert.equal(elements.get('more-warning-signs-list').children.length,0);
  assert.doesNotMatch(fs.readFileSync(new URL('../chrome-extension/popup.html',import.meta.url),'utf8'), /id="scan-details"/);
  const visible = elements.get('warning-signs-list').children.map(item => item.children[0].textContent).join(' ');
  assert.doesNotMatch(visible,/other people|emotional|NLP|score/);
  assert.equal(elements.get('technical-predictions-list').children.length,0);
});

test('secrecy excerpt cannot support emotional pressure or social proof from a legacy model label', () => {
  const {context,elements} = harness();
  context.renderScanResults({final_risk_score:80,risk_level:'HIGH',model_warning:true,
    nlp_analysis:{is_scam:true,model_score:.8,scam_type:'other_scam',techniques:[]},
    evidence:[{technique:'emotional_pressure',text:'Do not tell anyone.'},{technique:'social_proof',text:'Only two slots remain.'}]});
  assert.equal(elements.get('warning-signs-list').children.length,0);
});

test('compact checks distinguish no URLs, checked URLs and unavailable checks', () => {
  const {context,elements}=harness();
  const badge=id=>elements.get(id).parts['.layer-badge'].textContent;
  context.renderScanResults({input_type:'TEXT_ONLY',breakdown:{layer_1_list:{matched:false},layer_2_url_score:0}});
  assert.equal(badge('layer2-card'),'No links to check');
  context.renderScanResults({input_type:'TEXT_WITH_URL',breakdown:{layer_2_url_score:0}});
  assert.equal(badge('layer2-card'),'No suspicious URL patterns found—safety not guaranteed.');
  context.renderScanResults({});
  for(const id of ['layer1-card','layer2-card','layer3-card']) assert.equal(badge(id),'Check unavailable');
});

test('auto target wording stays singular even with supporting context',()=>{
  const {context}=harness();
  const result=context.getResultSummary({final_risk_score:90,risk_level:'HIGH',model_warning:true,
    indicators:[{name:'advance_fee',text:'Pay before receiving a prize'}],
    conversation:{target_message_id:'m4',coverage:{analyzed:1,history_used:true,context_count:3}}});
  assert.match(result.reason,/Asks you to pay before receiving a prize/);
  assert.doesNotMatch(result.reason,/Messages in this chat/);
});

test('expanded link and message checks explain findings without separate scores',()=>{
  const {context,elements}=harness();
  context.renderScanResults({final_risk_score:92,risk_level:'CRITICAL',input_type:'TEXT_WITH_URL',
    flags:['Possible lookalike or impersonation of Example Bank outside its official domains.'],
    breakdown:{layer_2_url_score:30,layer_3_nlp_score:92},
    nlp_analysis:{is_scam:true,scam_probability:.92,indicators:[{name:'advance_fee',text:'pay a processing fee'}]}});
  const link=elements.get('layer2-card').parts, message=elements.get('layer3-card').parts;
  assert.equal(link['.layer-badge'].textContent,'Suspicious URL patterns found');
  assert.equal(link['.layer-detail'].textContent,'The address resembles Example Bank but uses a different domain.');
  assert.equal(message['.layer-badge'].textContent,'Scam warning signs found');
  assert.equal(message['.layer-detail'].textContent,'Asks for payment before releasing a prize.');
  assert.doesNotMatch(link['.layer-detail'].textContent+message['.layer-detail'].textContent,/points|score|\/100|\/40/i);
  assert.equal(context.confidenceValue.textContent,'92/100');
  context.renderScanResults({final_risk_score:0,risk_level:'SAFE',input_type:'TEXT_WITH_URL',
    breakdown:{layer_2_url_score:0},nlp_analysis:{is_scam:false,scam_probability:0}});
  assert.equal(link['.layer-badge'].textContent,'No suspicious URL patterns found—safety not guaranteed.');
  assert.equal(message['.layer-badge'].textContent,'No strong warning signs found');
  context.renderScanResults({url_skipped:true,nlp_skipped:true});
  assert.equal(link['.layer-badge'].textContent,'Check unavailable');
  assert.equal(message['.layer-badge'].textContent,'Check unavailable');
});


test('malformed URLs show unavailable and weak signals remain explanations',()=>{
 const {context,elements}=harness();
 context.renderScanResults({input_type:'TEXT_WITH_URL',breakdown:{layer_2_url_score:0},
  flags:['Link could not be parsed as a valid URL.']});
 assert.equal(elements.get('layer2-card').parts['.layer-badge'].textContent,'Link check unavailable');
 context.renderScanResults({final_risk_score:10,risk_level:'SAFE',input_type:'TEXT_WITH_URL',
  breakdown:{layer_2_url_score:10},flags:['Link uses unencrypted HTTP; this alone does not establish a scam.']});
 assert.equal(elements.get('layer2-card').parts['.layer-badge'].textContent,'Suspicious URL patterns found');
 assert.match(elements.get('layer2-card').parts['.layer-detail'].textContent,/alone does not establish a scam/);
 assert.equal(context.resultLabel.textContent,'Minimal risk');
});

test('expanded checks pair each address with its assessment and list both companies',()=>{
 const {context,elements}=harness();
 context.renderScanResults({input_type:'TEXT_WITH_URL',breakdown:{layer_2_url_score:10},
  registry_matches:[{entity_name:'Company A',type:'BLACKLIST',context:'mention'},{entity_name:'Company B',type:'WHITELIST'}],
  url_assessments:[{url:'http://first.example',score:10,flags:['Link uses unencrypted HTTP.']},{url:'https://second.example',score:0,flags:[]}],
  url_findings:[{url:'https://third.example'}]});
 const detail=id=>elements.get(id).parts['.layer-detail'].textContent;
 assert.match(detail('layer1-card'),/Company A · Advisory match · mention/);
 assert.match(detail('layer1-card'),/Company B · Trusted-list match/);
 assert.match(detail('layer2-card'),/first\.example · Link uses unencrypted HTTP/);
 assert.match(detail('layer2-card'),/second\.example · No suspicious URL patterns/);
 assert.match(detail('layer2-card'),/third\.example · Pattern check not recorded/);
});

test('OTP evidence survives a conflicting prize prediction and unsupported warnings stay explicit', () => {
  const {context}=harness();
  const data={risk_level:'CRITICAL',model_warning:true,scam_type:'prize_advance_fee',nlp_analysis:{is_scam:true}};
  const summary=context.getResultSummary({...data,indicators:[{name:'credential_request',text:'Kailangan ko ang OTP'}]});
  assert.match(summary.title,/sign-in detail/);
  assert.match(summary.reason,/sender requests/);
  assert.match(summary.advice,/passwords or codes/);
  assert.match(context.getResultSummary(data).reason,/could not identify a specific phrase/);
  assert.match(context.getResultSummary({...data,indicators:[{name:'authority_claim',text:'I am from the bank'}]}).reason,/authority|official/i);
});


test('unavailable and zero-message scans cannot be treated as reportable warnings',()=>{
 const {context}=harness();const valid={risk_level:'CRITICAL',final_risk_score:100};
 for(const result of [{},{...valid,success:false},{...valid,conversation:{coverage:{analyzed:0}}}]){
  assert.equal(context.SuriinRisk.usable(result),false);assert.equal(context.SuriinRisk.status(result),'unavailable');
 }
 assert.equal(context.SuriinRisk.usable({...valid,conversation:{coverage:{analyzed:1}}}),true);
 const source=fs.readFileSync(new URL('../chrome-extension/popup.js',import.meta.url),'utf8');
 const start=source.indexOf('function openReportForm(type) {'),end=source.indexOf('\nasync function handleReportSubmit',start);
 context.lastScanData={};let feedback='';context.showExtensionFeedback=message=>feedback=message;
 vm.runInContext(source.slice(start,end),context);context.openReportForm('critical');
 assert.match(feedback,/No completed scan/);
});
