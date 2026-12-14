import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {webcrypto} from 'node:crypto';
const read = name => fs.readFileSync(new URL(`../chrome-extension/${name}.js`, import.meta.url), 'utf8');
function harness() {
  const context = vm.createContext({URL,crypto:webcrypto});
  vm.runInContext(read('conversation-privacy'), context);
  vm.runInContext(read('conversation-review'), context);
  vm.runInContext(read('risk-contract'), context);
  return context;
}
const message = (id, text, direction='incoming', sender='alice') => ({conversation_id:'chat', message_id:id, text, direction, sender_id:sender, order:Number(id), node:{}});
test('retains identity, repeated messages and order while excluding own/unknown URLs from model inputs', () => {
  const h = harness();
  const r = h.SuriinConversationReview.prepare([message('1','https://bad.xyz','outgoing','self'),message('2','hello'),message('3','hello'),message('4','https://other.xyz','unknown')]);
  assert.equal(r.messages.length,4);
  assert.equal(r.groups.flat().length,2);
  assert.equal(r.groups.flat().map(m => m.text).join(' '),'hello hello');
  assert.equal(r.messages[0].message_id,'1');
  assert.equal('node' in r.messages[0],false);
  assert.equal(r.coverage.outgoing,1); assert.equal(r.coverage.unknown,1);
});
test('limits are explicit and never split an original evidence message', () => {
  const {SuriinConversationReview: api} = harness();
  const r=api.prepare([message('1','old'),message('2','new'),message('3','last')],2,9);
  assert.equal(r.coverage.omitted,1); assert.equal(r.coverage.submitted,2);
  assert.match(r.coverage.truncation,/limit/);
  assert.equal(r.groups[0][1].text,'last');
});
test('evidence is exact and ambiguous text never highlights all messages from a sender', () => {
  const {SuriinConversationReview: api}=harness();
  const messages=[message('1','hello'),message('2','send your OTP now'),message('3','hello')];
  const items=api.evidence(messages,{indicators:[{name:'credential_request',text:'send your OTP'},{name:'test',text:'hello'}]});
  assert.equal(items.length,1); assert.equal(items[0].message_id,'2');
  assert.equal(items[0].text,'send your OTP now');
});
test('manual scan returns one conversation and no per-message marks or overlays, even across senders', async () => {
  const h=harness(); const sent=[];
  Object.assign(h,{location:{href:'https://chat/t/1'}, _manualScanActive:false,
    SuriinAutoConversation:{stop(){}, identity:()=>"chat", reportKey:async()=>"a".repeat(64)},getActiveChatThreads:()=>[{}],resetSuriinScanState(){},_makeChatThreadKey:()=> 'chat',
    SuriinMessageCollector:{collect:()=>[message('1','hello'),message('2','send your OTP', 'incoming','bob'),message('3','https://bad.xyz','outgoing','self')]},
    SuriinConversation:{defaults:{pipeline:'test'}}, chrome:{runtime:{sendMessage:async ({action,snapshot})=> {assert.equal(action,'SCAN_MANUAL_TARGET'); sent.push(snapshot);return {success:true,final_risk_score:75,risk_level:'HIGH',indicators:[{text:'send your OTP',name:'credential_request'}]};}}}
  });
  const source=read('content'); const start=source.indexOf('const _manualEvidenceNodes'); const end=source.indexOf('\n// ',start);
  vm.runInContext(source.slice(start,end),h);
  const r=await h.scanCurrentChatAndHighlight();
  assert.equal(r.conversation.evidence_items.length,1); assert.equal(r.marks.length,0); assert.equal(r.flaggedResults.length,0);
  assert.equal(r.conversation.coverage.analyzed,2); assert.equal(sent.length,2); assert.ok(sent.every(s=>s.target.direction==='incoming' && s.context.every(r=>r.sender_id===s.target.sender_id && r.order<s.target.order))); assert.ok(!JSON.stringify(sent).includes('https://bad.xyz'));
});
test('all report actions retain a single summary and original evidence items', () => {
  const h=harness(); const source=read('popup'); const start=source.indexOf('function withConversationReport('); const end=source.indexOf('function renderConversationReview(',start);
  h.lastScanData={conversation:{privacy_version:2,evidence_items:[message('1','Original text')],coverage:{analyzed:1}},scam_type:'credential_phishing'};
  h.getResultSummary=()=>({reason:'Conversation summary'});
  vm.runInContext(source.slice(start,end),h);
  for(const action of ['SUBMIT_REPORT','EXPERT_CONFIRM_SCAM','EXPERT_VERIFY_SAFE','EXPERT_INVESTIGATE']) {
    const p=h.withConversationReport({action,data:{safetyNotes:'Keep verdict notes'}});
    assert.equal(p.action,action);assert.equal(p.data.evidence,'Conversation summary');
    assert.equal(p.data.conversation.evidence_items[0].text,'Original text');assert.equal(p.data.safetyNotes,'Keep verdict notes');
  }
});
test('expert verdict handlers send exactly one report even if legacy flagged messages are present', async () => {
  const source=read('popup');
  for (const [name, action] of [['handleExpertConfirmSubmit','EXPERT_CONFIRM_SCAM'],['handleExpertSafeSubmit','EXPERT_VERIFY_SAFE'],['handleInvestigateSubmit','EXPERT_INVESTIGATE']]) {
    const sent=[];
    const element={value:'Notes', textContent:'Submit', style:{}, classList:{add(){},remove(){}}, querySelectorAll:()=>[]};
    const h=vm.createContext({console, SuriinPrivacy:harness().SuriinPrivacy, document:{getElementById:()=>element},
      btnSubmitExpertConfirm:element,btnSubmitExpertSafe:element,btnSubmitExpertInvestigate:element,
      viewExpertConfirm:element,viewExpertSafe:element,viewExpertInvestigate:element,
      expertConfirmSuccess:element,expertSafeSuccess:element,investigateSuccess:element,
      _forceSuccessResize(){},showView(){},isInlineEmbed:false,alert:message=>assert.fail(message),
      chrome:{tabs:{query:async()=>[{id:1}],sendMessage:async (id,p)=>({success:true,payload:p.payload})},storage:{local:{get:async()=>({suriin_user_email:'expert@example.com'})}},runtime:{sendMessage:async p=>{sent.push(p);return {success:true};}}},
      getResultSummary:()=>({reason:'Conversation summary'}),
      lastScanData:{text:'summary',url:'https://chat',conversation:{privacy_version:2,evidence_items:[message('1','Original'),message('2','Original')]},flaggedResults:[{text:'one'},{text:'two'}]}
    });
    const start=source.indexOf(`async function ${name}(`);
    // Functions end at a top-level closing brace, with no indentation.
    const end=source.indexOf('\n}',start)+2;
    vm.runInContext(source.slice(start,end),h);
    const helper=source.indexOf('function withConversationReport(');
    vm.runInContext(source.slice(helper,source.indexOf('function renderConversationReview(',helper)),h);
    await h[name]();
    assert.equal(sent.length,1);assert.equal(sent[0].action,action);
    assert.equal(sent[0].data.conversation.evidence_items.length,2);
  }
});
test('temporary highlighting refuses changed text, detached nodes and another conversation', () => {
  const h=harness(); let animations=0;
  const root={isConnected:true};
  const record=message('1','original evidence');
  const node={isConnected:true,querySelectorAll:()=>[],animate(){animations++;},scrollIntoView(){}};
  record.node=node;
  Object.assign(h,{getActiveChatThreads:()=>[root],location:{href:'https://chat'},SuriinMessageCollector:{collect:()=>[record]}});
  const source=read('content');const start=source.indexOf('const _manualEvidenceNodes');
  vm.runInContext(source.slice(start,source.indexOf('async function scanCurrentChatAndHighlight',start)),h);
  h.showTemporaryEvidenceOverlay=()=>{animations++;};
  h.record=record;h.root=root;h.node=node;
  vm.runInContext("_manualEvidenceLocation = location.href; _manualConversationToken='chat'; _manualRoot=root; _manualEvidenceNodes.set('1',{record:{...record},node,root});",h);
  assert.equal(h.highlightConversationEvidence('1','chat'),true);
  assert.equal(animations,1);
  assert.equal(h.highlightConversationEvidence('stale-ref','chat'),false);
  assert.equal(h.highlightConversationEvidence('1','other'),false);
  record.text='edited in DOM';
  assert.equal(h.highlightConversationEvidence('1','chat'),false);
  assert.equal(animations,1);
});
test('backend code-point offsets distinguish repeated messages and support spans across turns', () => {
  const {SuriinConversationReview:api}=harness();
  const records=[message('1','😀 hello'),message('2','hello'),message('3','send OTP')];
  const items=api.evidence(records,{evidence:[{text:'hello\nsend OTP',start:8,end:22}]});
  assert.deepEqual(Array.from(items,r=>r.message_id),['2','3']);
  assert.equal(items[0].text,'hello');assert.equal(items[1].text,'send OTP');
});
test('anonymization removes participant metadata, embedded names and platform links before requests and storage', () => {
  const h=harness(), originals=new Map();
  const records=[{...message('mid.123456789012345','Hello Maria Cruz, I am John Smith. Send your OTP. https://messenger.com/t/123456789012345','incoming','sender:888888888888888'),sender_name:'John Smith',sent_at:'secret timestamp',quoted:[{sender_id:'Maria Cruz',text:'private quote'}]},
    {...message('mid.222222222222222','Pay Maria Cruz the fee','incoming','sender:777777777777777'),sender_name:'Maria Cruz'}];
  records.forEach((r,i)=>r.order=i+1);
  const anon=h.SuriinConversationReview.anonymize(records,'token',originals);
  const json=JSON.stringify(anon.messages);
  for (const secret of ['John','Smith','Maria','Cruz','888888888888888','123456789012345','secret timestamp','private quote','messenger.com/t']) assert.equal(json.includes(secret),false,secret);
  assert.equal(anon.messages[0].sender_id,'participant_1');
  assert.equal(anon.messages[1].sender_id,'participant_2');
  assert.equal(anon.is_group,true);assert.equal(originals.size,2);
  assert.match(anon.messages[0].text,/Send your OTP/);
  const report=h.SuriinPrivacy.reportConversation({privacy_version:2,messages:anon.messages,scan_token:'private-token',evidence_items:anon.messages});
  assert.equal(JSON.stringify(report).includes('local_ref'),false);
  assert.equal(JSON.stringify(report).includes('private-token'),false);
  assert.equal('messages' in report,false);
});
test('coverage stays short, failure and context notices only appear when applicable', () => {
  const h=harness(),source=read('popup'),start=source.indexOf('function conversationCoverage(');
  vm.runInContext(source.slice(start,source.indexOf('function renderConversationReview(',start)),h);
  assert.equal(h.conversationCoverage({analyzed:4,submitted:4}), 'Checked 4 received messages. Older messages weren’t included.');
  assert.equal(h.conversationCoverage({analyzed:3,submitted:4,failed:1}), 'Checked 3 of 4 messages. Try again for the rest. Older messages weren’t included.');
  assert.equal(h.conversationCoverage({analyzed:1,history_used:true,context_count:3}), 'Checked this message with 3 earlier messages for context.');
  assert.doesNotMatch(h.conversationCoverage({analyzed:1,history_used:false,context_count:3}), /for context/);
  assert.match(h.conversationCoverage({analyzed:4,text_omitted:true}),/Some text couldn’t be checked/);
  assert.match(h.conversationCoverage({analyzed:4,context_used:true}),/Your replies were used for context/);
  assert.doesNotMatch(h.conversationCoverage({analyzed:4,outgoing:8}),/context/);
  const findings=h.conversationFindings({support:[{name:'urgency',text:'act now'},{technique:'urgency',text:'Repeated full message '.repeat(10)},{name:'credential_request',text:'send your OTP'}]});
  assert.equal(findings.length,2);assert.equal(findings[0].quote,'act now');
  assert.equal(findings[1].reason,'Requests a private sign-in detail.');
});
test('anonymous scan API request has redacted text only and no user identity or conversation identifiers', async () => {
  const h=harness(), sent=[];
  Object.assign(h,{console,API_ENDPOINT:'https://scan.invalid',AbortSignal, sanitizeScanText:s=>s,
    chrome:{storage:{local:{get:()=>assert.fail('Anonymous scan must not read auth identity')}}},
    fetch:async(url,opts)=>{sent.push(JSON.parse(opts.body));return {ok:true,json:async()=>({final_risk_score:75,risk_level:'HIGH'})};}});
  const source=read('background'),start=source.indexOf('async function callScanAPI('),end=source.indexOf('// ── RESULT HANDLING',start);
  vm.runInContext(source.slice(start,end),h);
  await h.callScanAPI('Send your OTP, [name]',true);
  assert.deepEqual(Object.keys(sent[0]),['text']);
});
test('complete manual result and persisted snapshot contain no original platform references or names', async () => {
  const h=harness();const sent=[],saved=[];
  const root={isConnected:true};
  const records=[{...message('mid.123456789012345','Hi Jane, send your OTP','incoming','sender:123456789012345'),sender_name:'Robert Smith',order:1},
    {...message('mid.222222222222222','My name is Jane Doe','outgoing','self'),sender_name:'Jane Doe',order:2}];
  Object.assign(h,{location:{href:'https://messenger.com/t/999999999999999'},_manualScanActive:false,
    SuriinAutoConversation:{stop(){}, identity:()=>"chat", reportKey:async()=>"a".repeat(64)},getActiveChatThreads:()=>[root],resetSuriinScanState(){},_makeChatThreadKey:()=> 'thread:999999999999999',
    SuriinMessageCollector:{collect:()=>records},SuriinConversation:{defaults:{pipeline:'test'}},
    chrome:{runtime:{sendMessage:async data=>{if(data.action === 'SCAN_MANUAL_TARGET'){sent.push(data.snapshot);return {success:true,final_risk_score:75,risk_level:'HIGH',indicators:[{name:'credential_request',text:'send your OTP'}]};} if(data.action === 'STORE_ANONYMOUS_SCAN_RESULT') saved.push({['suriin_scan_result_'+data.scanId]:data.result});}}}});
  const source=read('content'),start=source.indexOf('const _manualEvidenceNodes');
  vm.runInContext(source.slice(start,source.indexOf('\n// ',start)),h);
  const runner=source.indexOf('async function _runChatScanAsync(');
  vm.runInContext(source.slice(runner,source.indexOf('\n}',runner)+2),h);
  await h._runChatScanAsync('test-scan',{});
  const serialized=JSON.stringify({sent,saved});
  for(const secret of ['Jane','Robert','Smith','Doe','mid.','123456789012345','222222222222222','999999999999999']) assert.equal(serialized.includes(secret),false,secret);
  assert.equal(saved[0]['suriin_scan_result_test-scan'].conversation.evidence_items[0].message_number,1);
});
test('auth forwarding tolerates invalidated contexts and consumes delivery errors', () => {
  const source=read('content'); const start=source.indexOf('function sendAuthCredentialsSafely(');
  const run=runtime=>{
    const h=vm.createContext({chrome:{runtime}});
    vm.runInContext(source.slice(start,source.indexOf("window.addEventListener('suriin:signed-out'",start)),h);
    assert.doesNotThrow(()=>h.sendAuthCredentialsSafely({uid:'test',idToken:'test'}));
  };
  run(undefined);
  run({id:undefined,sendMessage(){assert.fail('Must not send from stale context');}});
  run({id:'extension',sendMessage(){throw new Error('Extension context invalidated');}});
  let readError=false;
  run({id:'extension',sendMessage(data,callback){callback();},get lastError(){readError=true;return {message:'Reloaded'};}});
  assert.equal(readError,true);
});
test('temporary evidence overlay tracks the target and cleans up on expiry', () => {
  const source=read('content'),start=source.indexOf('let _clearEvidenceOverlay');
  let attached=false,removed=false,expire,frame; const styles={};
  const overlay={setAttribute(){},style:{setProperty:(k,v)=>styles[k]=v},remove(){removed=true;}};
  const h=vm.createContext({document:{createElement:()=>overlay,documentElement:{appendChild(){attached=true;}}},
    window:{innerWidth:1000,innerHeight:800},isCurrentAnonymousChat:()=>true,
    requestAnimationFrame:fn=>{frame=fn;return 1;},cancelAnimationFrame(){},setTimeout:fn=>{expire=fn;return 1;},clearTimeout(){}});
  vm.runInContext(source.slice(start,source.indexOf('function highlightConversationEvidence',start)),h);
  let top=200;
  h.showTemporaryEvidenceOverlay({isConnected:true,getBoundingClientRect:()=>({left:100,top,right:400,bottom:top+60})},'token');
  assert.equal(attached,true);assert.equal(styles.top,'196px');assert.equal(styles.display,'block');
  top=300;frame();assert.equal(styles.top,'296px');
  expire();assert.equal(styles.opacity,'0');assert.equal(removed,false);expire();assert.equal(removed,true);
});


test('report serialization preserves direction instead of attributing own replies to a participant',()=>{
 const h=harness();
 const anon=h.SuriinConversationReview.anonymize([message('1','My context','outgoing','self'),message('2','Pay the fee')],'token',new Map());
 const report=h.SuriinPrivacy.reportConversation({privacy_version:2,evidence_items:anon.messages});
 assert.equal(report.evidence_items[0].direction,'outgoing');
 assert.equal(report.evidence_items[0].sender_id,'outgoing');
 assert.equal(report.evidence_items[1].direction,'incoming');
 assert.equal(report.evidence_items[1].sender_id,'participant_1');
});


test('manual chat reports no received targets explicitly and restores enabled auto monitoring',async()=>{
 const h=harness();let resumed=0;
 Object.assign(h,{location:{href:'https://chat/t/1'},_autoScanObserverActive:true,startAutoScanObserver:()=>{resumed++;},
 SuriinAutoConversation:{stop(){},identity:()=>"chat"},getActiveChatThreads:()=>[{}],resetSuriinScanState(){},
 SuriinMessageCollector:{collect:()=>[message('1','My own message','outgoing','self')]}});
 const source=read('content'),start=source.indexOf('const _manualEvidenceNodes');vm.runInContext(source.slice(start,source.indexOf('\n// ',start)),h);
 await assert.rejects(h.scanCurrentChatAndHighlight(),/No received messages/);assert.equal(resumed,1);
});
test('manual chat bounds recent incoming targets and retains omitted coverage',async()=>{
 const h=harness();let count=0;
 Object.assign(h,{location:{href:'https://chat/t/1'},SuriinAutoConversation:{stop(){},identity:()=>"chat",reportKey:async()=>"a".repeat(64)},getActiveChatThreads:()=>[{}],resetSuriinScanState(){},
 SuriinMessageCollector:{collect:()=>Array.from({length:20},(_,i)=>message(String(i+1),'Incoming '+i))},SuriinConversation:{defaults:{pipeline:'test'}},
 chrome:{runtime:{sendMessage:async()=>{count++;return {success:true,risk_level:'SAFE',final_risk_score:0};}}}});
 const source=read('content'),start=source.indexOf('const _manualEvidenceNodes');vm.runInContext(source.slice(start,source.indexOf('\n// ',start)),h);
 const result=await h.scanCurrentChatAndHighlight();assert.equal(count,12);assert.equal(result.conversation.coverage.omitted,8);assert.equal(result.conversation.coverage.analyzed,12);
});
