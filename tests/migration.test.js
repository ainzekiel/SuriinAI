import test from 'node:test';
import assert from 'node:assert/strict';
import { serialize, mapDocument } from '../scripts/migrate-firebase-to-supabase.js';

const map = new Map([['firebase-owner', '00000000-0000-4000-8000-000000000001'], ['firebase-expert', '00000000-0000-4000-8000-000000000002']]);
test('reviewers and history entries retain usable Supabase references', () => {
  const original = { user_id: 'firebase-owner', reviewedBy: 'firebase-expert',
    resolutionHistory: [{ expertId: 'firebase-expert', assigned_to: 'firebase-expert' }] };
  const row = mapDocument('scam_reports', 'report', original, map);
  assert.equal(row.data.reviewedBy, map.get('firebase-expert'));
  assert.equal(row.data.resolutionHistory[0].expertId, map.get('firebase-expert'));
  assert.equal(original.reviewedBy, 'firebase-expert');
});
test('report IDs remain stable and owner/assignee references become UUIDs', () => {
  const d = { user_id: 'firebase-owner', assigned_to: 'firebase-expert', risk_score: 0.8, status: 'pending', created_at: '2026-01-01', custom: { nested: true } };
  const row = mapDocument('scam_reports', 'original-document', d, map);
  assert.equal(row.id, 'original-document');
  assert.equal(row.user_id, map.get(d.user_id));
  assert.equal(row.assigned_to, map.get(d.assigned_to));
  assert.deepEqual(row.data, d);
});
test('missing users fail instead of silently dropping ownership', () => {
  assert.throws(() => mapDocument('scam_reports', 'x', { user_id: 'missing' }, map), /Unmapped/);
});
test('profiles retain Firebase and document IDs and trusted role', () => {
  const row = mapDocument('users', 'firebase-owner', { displayName: 'Owner', role: 'expert' }, map);
  assert.equal(row.firebase_uid, 'firebase-owner');
  assert.equal(row.firestore_id, 'firebase-owner');
  assert.equal(row.id, map.get('firebase-owner'));
  assert.equal(row.role, 'expert');
});
test('profiles default missing and unknown roles to user', () => {
  assert.equal(mapDocument('users', 'firebase-owner', {}, map).role, 'user');
  assert.equal(mapDocument('users', 'firebase-owner', { role: 'moderator' }, map).role, 'user');
});
test('Firestore types preserve timestamp precision and reference paths', () => {
  const serialized = serialize({
    time: { toDate: () => new Date('2026-01-01T00:00:00Z'), seconds: 1767225600, nanoseconds: 123 },
    reference: { path: 'Users/firebase-owner', get() {} }, bytes: Buffer.from([1, 2]),
    point: { latitude: 1, longitude: 2 }, infinite: Infinity
  });
  assert.equal(serialized.time.nanoseconds, 123);
  assert.equal(serialized.reference.path, 'Users/firebase-owner');
  assert.equal(serialized.bytes.base64, 'AQI=');
  assert.equal(serialized.point.longitude, 2);
  assert.equal(serialized.infinite.value, 'Infinity');
});
test('audit and settings references map while legacy JSON remains intact', () => {
  assert.equal(mapDocument('settings', 'firebase-owner', {}, map).user_id, map.get('firebase-owner'));
  const row = mapDocument('audit_logs', 'log', { actorId: 'firebase-owner', targetId: 'report-id' }, map);
  assert.equal(row.actor_id, map.get('firebase-owner'));
  assert.equal(row.target_id, 'report-id');
  assert.equal(row.data.actorId, 'firebase-owner');
});
