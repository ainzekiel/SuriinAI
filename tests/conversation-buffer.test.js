import test from 'node:test';
import assert from 'node:assert/strict';
import '../chrome-extension/conversation-buffer.js';
import '../chrome-extension/conversation-collector.js';
const { Buffer } = globalThis.SuriinConversation;
const msg = (id, order, text = 'Hello', direction = 'incoming', sender_id = 'alice') =>
  ({ message_id: id, order, text, direction, sender_id });
test('scanExisting covers initial and late-loaded older incoming messages exactly once', () => {
  const b = new Buffer({ scanExisting: true });
  assert.equal(b.reconcile('a', [msg('2', 2)]).length, 1);
  const rows = [msg('1', 1), msg('2', 2), msg('self', 3, 'Hello', 'outgoing', 'self')];
  assert.equal(b.reconcile('a', rows).length, 1);
  assert.equal(b.reconcile('a', rows).length, 0);
});
test('seed, outgoing context, bursts, rerenders and distinct identical texts', () => {
  const b = new Buffer({ experimental: true });
  const initial = [msg('1', 1)];
  assert.equal(b.reconcile('a', initial).length, 0);
  const own = msg('2', 2, 'my.url', 'outgoing', 'self');
  assert.equal(b.reconcile('a', [...initial, own]).length, 0);
  const rows = [...initial, own, msg('3', 3), msg('4', 4)];
  const scans = b.reconcile('a', rows);
  assert.equal(scans.length, 2);
  assert.deepEqual(scans[0].context.map(r => r.message_id), ['1', '2']);
  assert.deepEqual(scans[1].context.map(r => r.message_id), ['1', '2', '3']);
  assert.equal(b.reconcile('a', rows).length, 0);
  assert.equal(b.reconcile('a', [msg('0', 0), ...rows]).length, 0);
});
test('target-only wire payload excludes context and unknown never triggers', () => {
  const b = new Buffer({ senderContext: false }); b.reconcile('a', [msg('1', 1)]);
  const scans = b.reconcile('a', [msg('1', 1), msg('2', 2), msg('3', 3, 'url', 'unknown')]);
  assert.equal(scans.length, 1); assert.deepEqual(scans[0].context, []);
});
test('default context retains only earlier incoming messages from the target sender', () => {
  const b = new Buffer();
  const rows = [msg('1', 1), msg('2', 2, 'Other speaker', 'incoming', 'bob'), msg('3', 3, 'Reply', 'outgoing', 'self')];
  b.reconcile('a', rows);
  const [scan] = b.reconcile('a', [...rows, msg('4', 4)]);
  assert.equal(scan.inference_mode, 'sender_context');
  assert.deepEqual(scan.context.map(r => r.message_id), ['1']);
});
test('edits, deleted context, stale response and stop guards', () => {
  const b = new Buffer({ experimental: true }); const one = msg('1', 1);
  b.reconcile('a', [one]);
  const [old] = b.reconcile('a', [one, msg('2', 2)]);
  const [edited] = b.reconcile('a', [one, msg('2', 2, 'Edited')]);
  assert.equal(b.accept(old, old), false);
  assert.equal(b.accept(edited, { ...edited, conversation_id: 'b' }), false);
  assert.equal(b.accept(edited, edited), true);
  assert.equal(old.target.text, 'Hello');
  b.reconcile('a', [msg('2', 2, 'Edited')]);
  assert.equal(b.valid(edited), false);
  b.clear(); assert.equal(b.chats.size, 0); assert.equal(b.reconcile('a', [one]).length, 0);
});
test('conversation isolation, individual group senders and configured bounds', () => {
  const b = new Buffer({ messages: 2, conversations: 2, ttl: 10, experimental: true });
  b.reconcile('a', [msg('1', 1)], 1); b.reconcile('b', [msg('1', 1)], 1);
  const [scan] = b.reconcile('a', [msg('1', 1), msg('2', 2, 'Hi', 'incoming', 'bob')], 2);
  assert.equal(scan.target.sender_id, 'bob'); assert.equal(scan.context[0].sender_id, 'alice');
  b.reconcile('a', [msg('1', 1), msg('2', 2), msg('3', 3)], 3);
  assert.equal(b.chats.get('a').records.size, 2);
  b.reconcile('c', [], 4); assert.equal(b.chats.has('b'), false);
  b.expire(20); assert.equal(b.chats.size, 0);
});

// Small semantic DOM fixtures implementing only the adapter's DOM contract.
function row(attrs, text, { draft = false, quote = null } = {}) {
  const zone = { textContent: text, contains: () => false };
  const node = {
    getAttribute: key => attrs[key] ?? null,
    closest: selector => selector.startsWith('[data-sender-id]') ? node : draft ? {} : null,
    contains: () => false,
    querySelector: () => null,
    querySelectorAll: selector => selector.startsWith('[data-testid*="quoted"]') ? (quote ? [{ textContent: quote, getAttribute: () => 'self' }] : []) : [],
    cloneNode: () => ({ querySelectorAll: selector => selector.startsWith('[data-testid="message-text"]') ? [zone] : [] })
  };
  return node;
}
const collect = nodes => SuriinMessageCollector.collect({ querySelectorAll: () => nodes }, 'a');
test('collector excludes composer and preserves unknown, outgoing and separate quotes', () => {
  const records = collect([
    row({ 'data-message-id': 'draft' }, 'typing evil.url', { draft: true }),
    row({ 'data-message-id': 'own', 'data-direction': 'outgoing' }, 'own.url'),
    row({ 'data-message-id': 'other', 'data-sender-id': 'bob', 'data-direction': 'incoming' }, 'Thanks', { quote: 'own.url' }),
    row({ 'data-message-id': 'unknown' }, 'Unknown words')
  ]);
  assert.equal(records.length, 3);
  assert.equal(records[0].direction, 'outgoing');
  assert.equal(records[1].text, 'Thanks'); assert.equal(records[1].quoted[0].text, 'own.url');
  assert.equal(records[2].direction, 'unknown');
});
test('fallback rerender stable; identical text occurrences remain distinct', () => {
  const build = () => [row({ 'data-sender-id': 'bob' }, 'Hello'), row({ 'data-sender-id': 'bob' }, 'Hello')];
  const first = collect(build()), second = collect(build());
  assert.notEqual(first[0].message_id, first[1].message_id);
  assert.deepEqual(first.map(r => r.message_id), second.map(r => r.message_id));
});
test('collector recognizes attribution on a nested Messenger label', () => {
  const message = row({ 'data-message-id': 'nested' }, 'Please verify your account');
  const original = message.querySelectorAll;
  message.querySelectorAll = selector => selector === '[aria-label]'
    ? [{ getAttribute: () => 'Alice sent: Please verify your account' }] : original(selector);
  const [record] = collect([message]);
  assert.equal(record.direction, 'incoming');
  assert.equal(record.sender_id, 'sender:Alice');
});
test('Messenger timestamp labels identify sender and avoid nested presentation duplicates', () => {
  const records = collect([
    row({ 'data-message-id': 'incoming', 'aria-label': 'At 6:50 PM, Alexander: Send your OTP here now so we can keep your account active.' }, 'Send your OTP Send your OTP'),
    row({ 'data-message-id': 'outgoing', 'aria-label': 'At 6:51 PM, You: No thanks.' }, 'No thanks.')
  ]);
  assert.equal(records[0].direction, 'incoming');
  assert.equal(records[0].sender_id, 'sender:Alexander');
  assert.equal(records[0].text, 'Send your OTP here now so we can keep your account active.');
  assert.equal(records[1].direction, 'outgoing');
});


test('collector recognizes explicit sent-by attribution without assuming unknown senders',()=>{
 const records=collect([
  row({'data-message-id':'a','aria-label':'Message sent by Alice: Kailangan ko ang OTP ng bank account mo.'},'Kailangan ko ang OTP ng bank account mo.'),
  row({'data-message-id':'b','aria-label':'Sent by You: No thanks.'},'No thanks.')
 ]);
 assert.equal(records[0].direction,'incoming');assert.equal(records[1].direction,'outgoing');
});
