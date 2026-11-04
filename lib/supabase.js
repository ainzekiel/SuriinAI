import { createClient } from '@supabase/supabase-js';
const env = typeof process !== 'undefined' ? process.env : {};
const config = globalThis.SURIIN_SUPABASE || {};
const url = config.url || env.NEXT_PUBLIC_SUPABASE_URL || env.SUPABASE_URL;
const anonKey = config.anonKey || env.NEXT_PUBLIC_SUPABASE_ANON_KEY || env.SUPABASE_ANON_KEY;
if (!url || !anonKey) throw new Error('Configure the Supabase URL and public anon/publishable key');
export const supabase = createClient(url, anonKey, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
});
