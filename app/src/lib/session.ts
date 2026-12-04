import { usingD1, usingLocal } from './config';
import { readD1Session } from './d1Auth';
import { getSupabaseClient } from './supabase';
/**
 * The one place the app reads the signed-in provider's access token for Worker APIs.
 * Local demo mode has no real sign-in. D1 builds use the stored, unexpired D1 session
 * (null when signed out, or when browser storage is unavailable).
 */
export async function getAccessToken(): Promise<string | null> {
  if (usingLocal) return null;
  if (usingD1) return readD1Session()?.token ?? null;
  const { data } = await getSupabaseClient().auth.getSession();
  return data.session?.access_token ?? null;
}
