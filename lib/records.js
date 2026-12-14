// Map legacy presentation fields to authoritative PostgreSQL columns.
export const TABLES = ['users', 'scam_reports', 'blacklist', 'whitelist', 'audit_logs',
  'user_notifications', 'staff_notifications', 'system_config', 'system_logs'];
const columns = {
  users: ['email', 'name', 'role'],
  scam_reports: ['user_id', 'assigned_to', 'url', 'risk_score', 'status', 'created_at'],
  blacklist: ['domain', 'entity_name', 'source', 'reason', 'advisory_url', 'risk_score', 'created_at', 'updated_at'],
  whitelist: ['domain', 'entity_name', 'source', 'registration_number', 'category', 'created_at', 'updated_at'], audit_logs: ['timestamp', 'action', 'details'],
  user_notifications: ['user_id', 'type', 'message', 'created_at'],
  staff_notifications: ['type', 'message', 'created_at']
};
const aliases = {
  users: { displayName: 'name' },
  blacklist: { company_name: 'entity_name', source_url: 'advisory_url', date_cached: 'updated_at', category: 'reason' },
  whitelist: { official_domain: 'domain', sec_registration_number: 'registration_number' },
  audit_logs: { actorId: 'actor_id', actorEmail: 'actor_email', actorRole: 'actor_role', targetId: 'target_id', targetType: 'target_type' },
  user_notifications: { isRead: 'is_read' }, staff_notifications: { targetRole: 'target_role', isRead: 'is_read' }
};
export function assertTable(table) {
  if (!TABLES.includes(table)) throw new Error(`Unsupported application table: ${table}`);
}
export function field(table, key) {
  assertTable(table);
  if (key === '__name__' || key === 'id') return 'id';
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(key)) throw new Error('Invalid field name');
  return aliases[table]?.[key] || (columns[table]?.includes(key) ? key : `data->>${key}`);
}
function unpack(v) {
  if (v && typeof v === 'object' && v._type === 'timestamp') return v.iso;
  if (Array.isArray(v)) return v.map(unpack);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, unpack(x)]));
  return v;
}
export function decode(table, row) {
  const output = { ...unpack(row.data || {}), ...row };
  delete output.data;
  for (const [legacy, column] of Object.entries(aliases[table] || {})) output[legacy] = row[column];
  return output;
}
export function encode(table, data, id) {
  assertTable(table);
  const row = { ...(id ? { id } : {}), data: { ...data } };
  for (const key of columns[table] || []) if (key in data) row[key] = data[key];
  for (const [legacy, column] of Object.entries(aliases[table] || {})) if (legacy in data) row[column] = data[legacy];
  if (table === 'users') delete row.data.role;
  if (table === 'whitelist') row.domain = data.domain || data.official_domain || null;
  return row;
}
export function rowView(table, row, id) {
  return { id: row?.id || id, exists: !!row, data: () => row ? decode(table, row) : undefined };
}
export function resultView(table, rows) {
  const docs = rows.map(r => rowView(table, r));
  return { docs, size: docs.length, empty: !docs.length, forEach: cb => docs.forEach(cb) };
}
export async function selectPage(client, spec) {
  assertTable(spec.table);
  let q = client.from(spec.table).select('*');
  for (const [key, op, value] of spec.filters || []) {
    const col = field(spec.table, key);
    const method = { '==': 'eq', '!=': 'neq', '>': 'gt', '>=': 'gte', '<': 'lt', '<=': 'lte', in: 'in', 'array-contains': 'contains' }[op];
    if (!method) throw new Error(`Unsupported filter: ${op}`);
    q = q[method](col, value);
  }
  const order = spec.order || ['id', 'asc'];
  const col = field(spec.table, order[0]);
  const ascending = !['desc', 'DESCENDING'].includes(order[1]);
  q = q.order(col, { ascending, nullsFirst: false });
  if (col !== 'id') q = q.order('id', { ascending });
  if (spec.cursor) {
    const op = ascending ? 'gt' : 'lt';
    const escaped = v => `"${String(v).replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
    if (col === 'id') q = q[op]('id', spec.cursor.id);
    else if (spec.cursor.value == null) q = q.is(col, null)[op]('id', spec.cursor.id);
    else q = q.or(`${col}.${op}.${escaped(spec.cursor.value)},and(${col}.eq.${escaped(spec.cursor.value)},id.${op}.${escaped(spec.cursor.id)}),${col}.is.null`);
  }
  const { data, error } = await q.limit(Math.min(20, Math.max(1, spec.limit || 20)));
  if (error) throw error;
  return spec.table === 'scam_reports' ? withInternalNotes(client,data) : data;
}

export async function withInternalNotes(client,rows) {
  if(!rows.length)return rows;
  const {data,error}=await client.rpc('get_case_internal_notes',{p_ids:rows.map(r=>r.id)});
  if(error)throw error;
  return rows.map(r=>Object.hasOwn(data||{},r.id)?{...r,data:{...r.data,expert_notes:data[r.id]}}:r);
}
