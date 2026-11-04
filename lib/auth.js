import { supabase } from './supabase.js';
export { supabase };

// Set this public configuration before importing this module in a browser.
// For a bundler, inject the URL and publishable/anon key into this object.
const config = globalThis.SURIIN_SUPABASE;
export function getSupabaseClient() {
  return supabase;
}

// Google Cloud Console > OAuth Web client > Authorized redirect URIs:
// https://<project-id>.supabase.co/auth/v1/callback
// Enable Google in Supabase Auth and allow the application's redirectTo URL.
export async function signInWithGoogle() {
  const { data, error } = await getSupabaseClient().auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: config?.redirectTo || `${window.location.origin}/` }
  });
  if (error) throw error;
  return data;
}

export async function signOut() {
  const { error } = await getSupabaseClient().auth.signOut();
  if (error) throw error;
}

export async function getCurrentUser() {
  const supabase = getSupabaseClient();
  await supabase.auth.initialize();
  const { data: session, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;
  if (!session.session) return null;
  const { data, error } = await supabase.auth.getUser();
  if (error) throw error;
  return data.user;
}
