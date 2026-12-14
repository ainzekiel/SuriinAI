import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function harness(withOverlay = false) {
  const feedback = [];
  const pending = [], sent = [], timers = new Map(); let serial = 0, callback, disconnected = false;
  const node = () => ({ isConnected: true, querySelector: () => null, children: [], append(n) { this.children.push(n); } });
  const a = { closest: () => ({ getAttribute: () => 'a' }), querySelector: () => null };
  const b = { closest: () => ({ getAttribute: () => 'b' }), querySelector: () => null };
  const state = { roots: [a], records: new Map([[a, []], [b, []]]) };
  const context = vm.createContext({ console, crypto, TextEncoder, location: { pathname: '/t/a' }, URL,
    setTimeout: (fn, delay) => { timers.set(++serial, { fn, delay }); return serial; },
    clearTimeout: id => timers.delete(id), setInterval: () => 1, clearInterval() {},
    MutationObserver: class { constructor(fn) { callback = fn; } observe() {} disconnect() { disconnected = true; } },
    document: { body: {}, querySelectorAll: () => [], createElement: () => ({ dataset: {}, style: {}, append() {} }) },
    getActiveChatThreads: () => state.roots,
    SuriinMessageCollector: { collect: root => state.records.get(root) },
    chrome: { storage: {local: {set: async value => feedback.push(value)}}, runtime: { sendMessage: ({ snapshot }) => { sent.push(snapshot); return new Promise(resolve => pending.push((extra = {}) => resolve({ ...snapshot, success: true, risk_level: 'HIGH', display_status: 'warning', final_risk_score: 75, ...extra }))); } } }
  });
  const overlays = [];
  if (withOverlay) {
    vm.runInContext(fs.readFileSync(new URL('../chrome-extension/risk-contract.js', import.meta.url), 'utf8'), context);
    context.applyBubbleRiskUI = (node, result, text) => overlays.push({ node, result, text });
  }
  for (const name of ['conversation-buffer', 'conversation-privacy', 'conversation-review', 'conversation-auto']) vm.runInContext(fs.readFileSync(new URL(`../chrome-extension/${name}.js`, import.meta.url), 'utf8'), context);
  const message = (id, order, text = 'Hi') => ({ message_id: id, sender_id: 'alice', direction: 'incoming', text, order, node: node() });
  return { feedback, state, a, b, message, sent, pending, timers, overlays, api: context.SuriinAutoConversation,
    mutate: () => callback([{ target: {}, type: 'characterData' }]), disconnected: () => disconnected };
}
const settle = () => new Promise(resolve => setTimeout(resolve, 15));
test('enabling auto mode scans visible incoming messages without waiting for a new arrival', async () => {
  const h = harness(true);
  h.state.records.set(h.a, [h.message('existing', 1, 'Existing incoming sample')]);
  h.api.start();
  assert.equal(h.sent.length, 1);
  h.pending.shift()(); await settle();
  assert.equal(h.overlays.length, 1);
  h.api.stop();
});
test('flagged automatic results use the existing bubble icon/modal renderer', async () => {
  const h = harness(true); h.api.start();
  const target = h.message('1', 1, 'Test incoming message');
  h.state.records.set(h.a, [target]); h.api.process();
  h.pending.shift()(); await settle();
  assert.equal(h.overlays.length, 1);
  assert.equal(h.overlays[0].node, target.node);
  assert.equal(h.overlays[0].result.status, 'warning');
  assert.equal(h.overlays[0].text, target.text);
  assert.equal(target.node.children.length, 0);
  h.api.stop();
});
test('debounce has a maximum wait and preserves every target in a burst', async () => {
  const h = harness(true); h.api.start();
  h.state.records.set(h.a, [h.message('1', 1), h.message('2', 2)]);
  h.mutate(); h.mutate();
  assert.equal(h.timers.size, 2);
  assert.deepEqual([...h.timers.values()].map(t => t.delay).sort((a, b) => a - b), [150, 500]);
  h.api.process(); assert.equal(h.sent.length, 1);
  h.pending.shift()(); await settle(); assert.equal(h.sent.length, 2);
  h.pending.shift()(); await settle();
  assert.equal(h.overlays.length, 2);
  assert.notEqual(h.overlays[0].node, h.overlays[1].node);
  h.api.process(); assert.equal(h.sent.length, 2);
  h.api.stop();
});
test('late response cannot attach to another chat; disable clears processing', async () => {
  const h = harness(); h.api.start();
  const old = h.message('1', 1); h.state.records.set(h.a, [old]); h.api.process();
  h.state.roots = [h.b]; h.state.records.set(h.b, [h.message('1', 1)]);
  h.pending.shift()(); await settle(); assert.equal(old.node.children.length, 0);
  h.state.records.set(h.b, [h.message('1', 1), h.message('2', 2)]); h.api.process();
  h.api.stop(); h.pending.shift()(); await settle();
  assert.equal(h.disconnected(), true);
  assert.equal(h.state.records.get(h.b)[1].node.children.length, 0);
  const count = h.sent.length; h.api.process(); h.mutate(); assert.equal(h.sent.length, count);
});


test('auto requests are anonymous and only explicit supporting IDs enter the inline report', async () => {
  const h=harness(true); h.api.start();
  const first=h.message('mid.123456789012345',1,'You won a prize'); first.sender_name='Alice';
  const payment=h.message('mid.234567890123456',2,'Alice says pay a fee'); payment.sender_name='Alice';
  h.state.records.set(h.a,[first,payment]); h.api.process();
  const wire=h.sent[0];
  assert.equal(wire.target.message_id,'m2');
  assert.doesNotMatch(JSON.stringify(wire),/mid\.|Alice|alice|thread:|local_ref/);
  h.pending.shift()({supporting_message_ids:['m1','m2','unknown']}); await settle();
  assert.equal(h.overlays[0].node,payment.node);
  assert.deepEqual(Array.from(h.overlays[0].result.conversation.evidence_items,r=>r.message_id),['m1','m2']);
  h.pending.shift()({display_status:'safe',risk_level:'SAFE',final_risk_score:0}); await settle();
  const thanks=h.message('later',3,'Thanks'); h.state.records.set(h.a,[first,payment,thanks]); h.api.process();
  h.pending.shift()({display_status:'safe',risk_level:'SAFE',final_risk_score:0}); await settle();
  assert.equal(h.overlays.some(r=>r.node===thanks.node),false);
  h.api.stop();
});

test('failed auto scan produces actionable popup feedback without a page diagnostic', async()=>{
 const h=harness(true);h.state.records.set(h.a,[h.message('failed',1)]);h.api.start();h.pending.shift()({success:false});await settle();
 assert.match(h.feedback.at(-1).suriin_auto_scan_error.message,/restart Auto Scan/);
 assert.equal(h.overlays.length,0);h.api.stop();assert.equal(h.feedback.at(-1).suriin_auto_scan_error,null);
});


test('transient scan failure retries once and then renders the received OTP warning',async()=>{
 const h=harness(true);h.state.records.set(h.a,[h.message('otp',1,'Kailangan ko ang OTP ng bank account mo.')]);h.api.start();
 h.pending.shift()({success:false,error:'Temporary failure'});await settle();assert.equal(h.sent.length,2);
 h.pending.shift()({risk_level:'CRITICAL',final_risk_score:100,display_status:'critical'});await settle();
 assert.equal(h.overlays.length,1);assert.equal(h.overlays[0].result.final_risk_score,100);h.api.stop();
});
test('outgoing text is not auto-scanned and the reason is exposed to the popup',()=>{
 const h=harness(true);const own=h.message('own',1);own.direction='outgoing';own.sender_id='self';h.state.records.set(h.a,[own]);h.api.start();
 assert.equal(h.sent.length,0);assert.match(h.feedback.at(-1).suriin_auto_scan_error.message,/outgoing/);h.api.stop();
});
