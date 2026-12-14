import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
function fixture(){
  class Node { constructor(tag){this.tag=tag;this.children=[];this.textContent='';} append(...nodes){this.children.push(...nodes);} addEventListener(){} get firstElementChild(){return this.children[0];} replaceChildren(){this.children=[];} }
  const host=new Node('main'),ref=new Node('div');
  const ctx=vm.createContext({window:{},URL,document:{createElement:t=>new Node(t),getElementById:id=>id==='expert-assessment'?host:ref}});
  vm.runInContext(read('web-application/static/js/expert-assessment.js'),ctx);
  const text=n=>[n.textContent,...n.children.map(text)].join(' ');
  return {api:ctx.window.ExpertAssessment,host,text:()=>text(host)};
}
test('snapshot preserves scores, model details and anonymous references without DOM identities',()=>{
  const ctx=vm.createContext({});vm.runInContext(read('chrome-extension/conversation-privacy.js'),ctx);
  const s=ctx.SuriinPrivacy.scanSnapshot({final_risk_score:92,risk_level:'CRITICAL',sender_name:'Private Person',local_ref:'bubble-id',nlp_analysis:{scam_threshold:.75,model_version:'v2',category_probabilities:{prize_scam:.9}},conversation:{assessments:[{message_ids:['m1','m2'],final_risk_score:92}]}});
  assert.equal(s.final_risk_score,92);assert.equal(s.nlp_analysis.scam_threshold,.75);assert.equal(s.assessments[0].message_ids[1],'m2');assert.equal(s.sender_name,undefined);assert.equal(s.local_ref,undefined);
});
test('message previews retain full text and only the supported message opens initially',()=>{
 const {api,host,text}=fixture();const long='Original incoming text. '.repeat(60);
 api.render({id:'abcdef123456',evidence_items:[{message_number:1,order:1,direction:'outgoing',text:'Did you contact me?'},{message_number:2,order:2,direction:'incoming',text:long,support:[{name:'credential_request'}]}]});
 assert.equal(api.shortRef('abcdef123456'),'#123456');assert.ok(text().includes(long));assert.match(text(),/Message 1 · Outgoing/);assert.match(text(),/Message 2 · Incoming/);
 const cards=host.children[1].children.filter(n=>n.tag==='article');assert.equal(cards[0].children[2].open,false);assert.equal(cards[1].children[2].open,true);assert.equal(cards[0].children[1].hidden,false);assert.equal(cards[1].children[1].hidden,true);
});
test('recorded overall score wins over legacy confidence and legacy data is explicit',()=>{
  const {api,text}=fixture();const r={id:'case',risk_score:.4,ai_confidence:.99,scan_snapshot:{version:1,final_risk_score:92,risk_level:'CRITICAL'}};
  assert.equal(api.score(r),92);assert.equal(api.label(r),'Critical risk · 92/100');
  api.render({id:'old',risk_score:.4});assert.match(text(),/Legacy risk score · 40\/100/);assert.match(text(),/not recorded for this older report/);assert.doesNotMatch(text(),/No links to check/);
});
test('empty, failed and completed checks remain distinct in active and resolved rendering',()=>{
  for(const status of ['Under Investigation','Resolved']){
    const {api,text}=fixture();const r={id:'case',status,scan_snapshot:{version:1,final_risk_score:35,risk_level:'LOW',checks:{business:{status:'completed'},links:{status:'no_links'},message:{status:'failed'}}}};
    api.render(r);assert.match(text(),/No links to check/);assert.match(text(),/Message checks · Check unavailable/);assert.doesNotMatch(text(),/Scan details|Warning threshold:|Pipeline:/);
    r.scan_snapshot.checks.links.status='completed';r.scan_snapshot.url_assessments=[{url:'https://example.test',score:0,flags:[]}];
    api.render(r);assert.match(text(),/No suspicious link patterns found/);assert.doesNotMatch(text(),/No links to check/);
  }
});

test('pending release and unverified model predictions are explained in the case assessment',()=>{
 const {api,text}=fixture();api.render({id:'case',release_request:'request',scan_snapshot:{version:1,final_risk_score:95,risk_level:'CRITICAL',scam_type:'prize_advance_fee',checks:{message:{status:'completed'}},model_warning:true,nlp_analysis:{explanation:'The available wording does not confirm a specific scam category or tactic.'},techniques:[{name:'urgency'}]}});
 assert.match(text(),/Release request pending/);assert.match(text(),/waiting for administrator approval/);assert.match(text(),/unverified model suggestions/);assert.match(text(),/Model-suggested category \(unverified\)/);
});
