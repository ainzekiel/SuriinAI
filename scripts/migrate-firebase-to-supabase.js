import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../.env') });

import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export const COLLECTIONS = {
  Users: 'users', users: 'users', Reports: 'scam_reports', scam_reports: 'scam_reports',
  sec_whitelist: 'whitelist', whitelist: 'whitelist', dti_whitelist: 'whitelist',
  blacklist: 'blacklist', blacklists: 'blacklist', sec_blacklist: 'blacklist', dti_blacklist: 'blacklist', audit_logs: 'audit_logs', sec_watchlist: 'blacklist',
  user_notifications: 'user_notifications', staff_notifications: 'staff_notifications',
  system_config: 'system_config', system_logs: 'system_logs'
};

// Tagged Firestore types preserve reference paths and timestamp precision in JSON.
export function serialize(value) {
  if (value == null) return value;
  if (value instanceof Date) return value.toISOString();
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) return { _type: 'bytes', base64: Buffer.from(value).toString('base64') };
  if (typeof value.toDate === 'function') return { _type: 'timestamp', iso: value.toDate().toISOString(), seconds: value.seconds, nanoseconds: value.nanoseconds };
  if (typeof value.path === 'string' && typeof value.get === 'function') return { _type: 'reference', path: value.path };
  if (typeof value.latitude === 'number' && typeof value.longitude === 'number') return { _type: 'geopoint', latitude: value.latitude, longitude: value.longitude };
  if (typeof value === 'number' && !Number.isFinite(value)) return { _type: 'number', value: String(value) };
  if (Array.isArray(value)) return value.map(serialize);
  if (typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, serialize(v)]));
  return value;
}

function date(value) {
  if (value == null) return null;
  const parsed = value.toDate ? value.toDate() : new Date(value);
  if (Number.isNaN(parsed.getTime())) throw new Error('Invalid timestamp');
  return parsed.toISOString();
}

export function mapDocument(table, id, d, uidMap) {
  const uid = value => {
    if (value == null || value === '') return null;
    const mapped = uidMap.get(value);
    if (!mapped) throw new Error(`Unmapped Firebase user reference: ${value}`);
    return mapped;
  };
  const row = { id, data: serialize(d) };
  if (['whitelist', 'blacklist'].includes(table)) {
    const allowed = table === 'whitelist' ? ['SEC', 'DTI', 'BSP', 'GOV'] : ['SEC', 'DTI', 'COMMUNITY', 'REPORTS'];
    const supplied = String(d.source || '').toUpperCase();
    const domainUrl = d.domain || d.official_domain;
    let domain = null;
    if (domainUrl) {
      const parsed = new URL(String(domainUrl).includes('://') ? domainUrl : `https://${domainUrl}`);
      domain = parsed.hostname.toLowerCase().replace(/^www\./, '');
    }
    const common = { entity_name: d.entity_name || d.company_name || id, domain,
      source: allowed.includes(supplied) ? supplied : table === 'whitelist' ? 'SEC' : 'COMMUNITY',
      data: { ...row.data, legacy_id: id } };
    return table === 'whitelist' ? { ...common, registration_number: d.registration_number || d.sec_registration_number || null, category: d.category || null } :
      { ...common, reason: d.reason || d.category || null, advisory_url: d.advisory_url || d.source_url || null, risk_score: d.risk_score ?? 100 };
  }
  for (const key of ['reviewedBy', 'updated_by', 'updatedBy', 'sentBy']) {
    if (d[key]) row.data[key] = uid(d[key]);
  }
  if (Array.isArray(d.resolutionHistory)) row.data.resolutionHistory = d.resolutionHistory.map(entry => {
    const mapped = serialize(entry);
    for (const key of ['expertId', 'assigned_to']) if (entry[key]) mapped[key] = uid(entry[key]);
    return mapped;
  });
  if (table === 'users') {
    const normalized = String(d.role || 'user').toLowerCase();
    const role = ['user', 'expert', 'admin'].includes(normalized) ? normalized : 'user';
    return { ...row, id: uid(id), firebase_uid: id, firestore_id: id,
      email: d.email || null, name: d.name || d.displayName || null, role, data: { ...row.data, role } };
  }
  if (table === 'scam_reports') return { ...row, user_id: uid(d.user_id), assigned_to: uid(d.assigned_to),
    url: d.url || null, risk_score: d.risk_score ?? null, status: d.status ?? null, created_at: date(d.created_at) };
  if (table === 'settings') return { ...row, user_id: uid(id) };
  if (table === 'audit_logs') return { ...row, actor_id: uid(d.actorId ?? d.actor_id),
    actor_email: d.actorEmail ?? d.actor_email ?? null, actor_role: d.actorRole ?? d.actor_role ?? null,
    action: d.action ?? null, target_id: d.targetId ?? d.target_id ?? null,
    target_type: d.targetType ?? d.target_type ?? null, timestamp: date(d.timestamp), details: serialize(d.details ?? null) };
  if (table === 'user_notifications' || table === 'staff_notifications') return { ...row,
    ...(table === 'user_notifications' ? { user_id: uid(d.user_id) } : { target_role: d.targetRole ?? d.target_role }),
    type: d.type, message: d.message, created_at: date(d.created_at), is_read: d.isRead ?? d.is_read ?? false };
  return row;
}

export async function migrate() {
  const dryRun = process.argv.includes('--dry-run');
  const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    throw new Error('Set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and GOOGLE_APPLICATION_CREDENTIALS');
  }
  const [{ default: admin }, { createClient }] = await Promise.all([
    import('firebase-admin'), import('@supabase/supabase-js')
  ]);
  const app = admin.initializeApp({ credential: admin.credential.applicationDefault() });
  const db = admin.firestore(app);
  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const uidMap = new Map();
  const existingByUid = new Map();
  const existingEmails = new Set();
  const summary = { dryRun, authUsers: 0, documents: {}, archivedDocuments: 0 };
  async function upsert(table, rows, onConflict = 'id') {
    if (!rows.length || dryRun) return;
    const { error } = await supabase.from(table).upsert(rows, { onConflict });
    if (error) throw new Error(`${table}: ${error.message}`);
  }
  try {
    // Recover mappings from trusted Auth app_metadata, including interrupted runs.
    for (let page = 1; ; page++) {
      const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 1000 });
      if (error) throw error;
      for (const user of data.users) {
        if (user.app_metadata?.firebase_uid) existingByUid.set(user.app_metadata.firebase_uid, user);
        if (user.email) existingEmails.add(user.email.toLowerCase());
      }
      if (data.users.length < 1000) break;
    }
    let token;
    do {
      const page = await admin.auth(app).listUsers(1000, token);
      for (const user of page.users) {
        let target = existingByUid.get(user.uid);
        if (!target) {
          if (!user.email && !user.phoneNumber) throw new Error(`User ${user.uid} has neither email nor phone; resolve anonymous accounts before migration`);
          if (user.email && existingEmails.has(user.email.toLowerCase())) throw new Error(`Email collision for Firebase UID ${user.uid}; reconcile existing Auth account explicitly`);
          if (dryRun) target = { id: randomUUID() };
          else {
            const { data, error } = await supabase.auth.admin.createUser({
              ...(user.email ? { email: user.email, email_confirm: user.emailVerified } : {}),
              ...(user.phoneNumber ? { phone: user.phoneNumber, phone_confirm: true } : {}),
              ...(user.disabled ? { ban_duration: '876000h' } : {}),
              user_metadata: { name: user.displayName || null, avatar_url: user.photoURL || null },
              app_metadata: { firebase_uid: user.uid, firebase_providers: user.providerData.map(p => p.providerId) }
            });
            if (error) throw new Error(`Auth UID ${user.uid}: ${error.message}`);
            target = data.user;
          }
          if (user.email) existingEmails.add(user.email.toLowerCase());
        }
        uidMap.set(user.uid, target.id);
        await upsert('firebase_uid_map', [{ firebase_uid: user.uid, supabase_uid: target.id }], 'firebase_uid');
        // Auth trigger creates this profile; only fill missing profiles on resumed runs.
        if (!dryRun) {
          const { error } = await supabase.from('users').upsert({ id: target.id, firebase_uid: user.uid,
            email: user.email || null, name: user.displayName || null }, { onConflict: 'id', ignoreDuplicates: true });
          if (error) throw error;
          const { error: mappingError } = await supabase.from('users').update({ firebase_uid: user.uid }).eq('id', target.id);
          if (mappingError) throw mappingError;
        }
        summary.authUsers++;
      }
      token = page.pageToken;
    } while (token);
    console.log(`Auth phase: ${summary.authUsers} users${dryRun ? ' (preview)' : ''}`);

    // listDocuments also discovers missing parent documents that have subcollections.
    async function transfer(collection, table) {
      let rows = [], archive = [];
      const flush = async () => {
        await upsert('firestore_documents', archive, 'path');
        if (['whitelist', 'blacklist'].includes(table)) {
          for (const row of rows) {
            row.data.source_collection = collection.id;
            if (!row.data.source && collection.id.startsWith('sec_')) row.source = 'SEC';
            if (!row.data.source && collection.id.startsWith('dti_')) row.source = 'DTI';
            if (!dryRun) {
              const { error } = await supabase.rpc('upsert_intelligence', { p_table: table, p_record: row });
              if (error) throw error;
            }
          }
        } else if (table) await upsert(table, rows);
        archive = []; rows = [];
      };
      for (const ref of await collection.listDocuments()) {
        const doc = await ref.get();
        if (doc.exists) {
          const d = doc.data();
          archive.push({ path: ref.path, collection_path: collection.path, firestore_id: ref.id, data: serialize(d) });
          summary.archivedDocuments++;
          if (table) {
            try { rows.push(mapDocument(table, ref.id, d, uidMap)); }
            catch (error) { throw new Error(`${ref.path}: ${error.message}`); }
            summary.documents[table] = (summary.documents[table] || 0) + 1;
          }
          if (archive.length === 50) await flush();
        }
        for (const child of await ref.listCollections()) await transfer(child, null);
      }
      await flush();
      console.log(`Processed ${collection.path}${table ? ` -> ${table}` : ' -> protected archive'}`);
    }
    const roots = await db.listCollections();
    // Profiles first: all foreign keys depend on them.
    roots.sort((a, b) => Number(COLLECTIONS[b.id] === 'users') - Number(COLLECTIONS[a.id] === 'users'));
    const claimed = new Set();
    for (const collection of roots) {
      const table = COLLECTIONS[collection.id];
      if (table && !['blacklist', 'whitelist'].includes(table) && claimed.has(table)) throw new Error(`Multiple source collections map to ${table}; reconcile aliases before running`);
      if (table) claimed.add(table);
      await transfer(collection, table);
    }
    await writeFile('migration-summary.json', JSON.stringify(summary, null, 2));
    console.log('Migration complete; counts saved to migration-summary.json');
  } finally {
    await app.delete();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  migrate().catch(error => { console.error(`Migration stopped: ${error.message}`); process.exitCode = 1; });
}
