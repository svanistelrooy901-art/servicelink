// One sign-in facade for the pages. In Supabase builds every function makes exactly the
// Supabase Auth call the pages made before (same arguments); in D1 builds it uses /api/auth/*.
import { getLanguage, t } from '../i18n';
import type { CallbackAuth } from './authCallback';
import { usingD1 } from './config';
import { d1Auth, readD1Session } from './d1Auth';
import { getSupabaseClient } from './supabase';

/** D1 signup takes only the email (the password is set after confirming); Supabase needs one. */
export async function signUp(email: string, password = '') {
  if (usingD1) {
    await d1Auth.signUp(email, getLanguage());
    return;
  }
  const { error } = await getSupabaseClient().auth.signUp({
    email,
    password,
    options: { emailRedirectTo: new URL('/auth/callback', window.location.origin).href },
  });
  if (error) throw error;
}

export async function resetPasswordForEmail(email: string) {
  if (usingD1) {
    await d1Auth.forgot(email, getLanguage());
    return;
  }
  const redirectTo = new URL(
    'auth/recovery',
    `${window.location.origin}${import.meta.env.BASE_URL}`,
  ).toString();
  const { error } = await getSupabaseClient().auth.resetPasswordForEmail(email, { redirectTo });
  if (error) throw error;
}

/** Exchange a recovery link code for a session; resolves to the signed-in user id. */
export async function exchangeRecoveryCode(code: string): Promise<string> {
  if (usingD1) return (await d1Auth.recover(code)).user.id;
  const { data, error } = await getSupabaseClient().auth.exchangeCodeForSession(code);
  if (error || !data.user) throw error ?? new Error(t('Invalid recovery session'));
  return data.user.id;
}

export async function updatePassword(password: string) {
  if (usingD1) {
    await d1Auth.changePassword(password);
    return;
  }
  const { error } = await getSupabaseClient().auth.updateUser({ password });
  if (error) throw error;
}

/** The account the server currently recognises for this browser, or null. */
export async function currentUserId(): Promise<string | null> {
  if (usingD1) return (await d1Auth.check())?.user.id ?? null;
  const { data, error } = await getSupabaseClient().auth.getUser();
  if (error) throw error;
  return data.user?.id ?? null;
}

type SessionResult = {
  data: { session: { user: { id: string } } | null };
  error: { message: string } | null;
};
export type AuthCallbackClient = CallbackAuth & { getSession(): Promise<SessionResult> };

const unsupported = async () => ({
  data: { user: null },
  error: { message: 'This sign-in link is invalid or has expired.' },
});

/**
 * Auth used by the email callback page. D1 supports only signup confirmation
 * (`type=signup&token_hash=…`); invitations and code links are Supabase-only.
 */
export function callbackAuth(): AuthCallbackClient {
  if (!usingD1) return getSupabaseClient().auth as unknown as AuthCallbackClient;
  return {
    getUser: unsupported,
    setSession: unsupported,
    exchangeCodeForSession: unsupported,
    async verifyOtp({ token_hash, type }) {
      if (type !== 'email') return unsupported();
      try {
        const session = await d1Auth.verify(token_hash);
        return { data: { user: session.user }, error: null };
      } catch (error) {
        return {
          data: { user: null },
          error: { message: error instanceof Error ? error.message : 'Verification failed.' },
        };
      }
    },
    async getSession() {
      const session = readD1Session();
      return { data: { session: session ? { user: session.user } : null }, error: null };
    },
  };
}
