import { usingD1, usingLocal } from './config';
import { getSupabaseClient } from './supabase';
/**
 * The one place the app reads the signed-in provider's access token for Worker APIs.
 * Local demo mode has no real sign-in. D1 sign-in is not built yet, so D1 returns null
 * and owner requests stop with their "Sign in" message instead of calling the Worker.
 */
export async function getAccessToken(): Promise<string | null> {
  if (usingLocal || usingD1) return null;
  const { data } = await getSupabaseClient().auth.getSession();
  return data.session?.access_token ?? null;
}
