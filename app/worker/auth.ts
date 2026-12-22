// D1 provider sign-in routes (/api/auth/*). Supabase builds never reach this file.
// Signup and forgot-password always give the same reply, whether or not the email has
// an account, and email links are built only from SL_APP_ORIGIN.
import { ApiError, hmac } from './booking.ts';
import { readJson, reply, type Env, type Fetcher, type Rpc } from './index.ts';
import {
  changePassword,
  cleanup,
  login,
  logout,
  normalizeEmail,
  PasswordChangeError,
  recover,
  sessionUser,
  signup,
  startReset,
  verifyEmail,
} from './d1/auth.ts';
import { authEmail, emailLanguage, type EmailLanguage } from './authEmail.ts';
import { brevoConfigured, brevoMailer, MailerError, type Mailer } from './email.ts';
import { passwordProblem } from './password.ts';

export interface AuthDeps {
  mailer?: Mailer;
  clock: () => number;
}
const MINUTE = 60;
const HOUR = 3600;
const sent = () => reply({ ok: true });
const tooMany = () => new ApiError(429, 'Too many requests. Please wait and try again.');

export function bearer(request: Request) {
  const value = request.headers.get('authorization');
  return value?.startsWith('Bearer ') && value.length <= 10000 ? value.slice(7) : null;
}

export async function authRoutes(request: Request, env: Env, rpc: Rpc, fetcher: Fetcher, deps: AuthDeps): Promise<Response> {
  const db = env.DB!;
  const path = new URL(request.url).pathname;
  const now = deps.clock();
  const ip = request.headers.get('CF-Connecting-IP') ?? 'local';
  const allowed = async (key: string, count: number, seconds: number) =>
    (await rpc('sl_api_limit', {
      p_key: await hmac(env.SL_RATE_SECRET, key),
      p_limit: count,
      p_seconds: seconds,
    })) as boolean;
  const limit = async (key: string, count: number, seconds: number) => {
    if (!(await allowed(key, count, seconds))) throw tooMany();
  };
  const mailer = () => {
    const m = deps.mailer ?? (brevoConfigured(env) ? brevoMailer(env, fetcher) : null);
    if (!m) throw new ApiError(503, 'Service Link is temporarily unavailable.');
    return m;
  };
  /** Send one sign-in email. Failures keep the generic reply; logs carry no address or key. */
  const send = async (m: Mailer, to: string, kind: 'confirm' | 'reset', language: EmailLanguage, link: string) => {
    if (!(await allowed('email-global', 250, 24 * HOUR))) {
      console.warn('Sign-in email skipped: daily email cap reached.');
      return;
    }
    try {
      await m({ to, ...authEmail(kind, language, link) });
    } catch (error) {
      console.warn(`Sign-in email failed (status ${error instanceof MailerError ? error.status : 'unknown'}).`);
    }
  };
  const origin = new URL(env.SL_APP_ORIGIN).origin;
  const session = async () => {
    const me = await sessionUser(db, bearer(request), now);
    if (!me) throw new ApiError(401, 'Sign in again to continue.');
    return me;
  };

  if (path === '/api/auth/session' && request.method === 'GET') {
    const me = await session();
    return reply({ user: { id: me.id, email: me.email }, expiresAt: new Date(me.expiresAt).toISOString() });
  }
  if (request.method !== 'POST') throw new ApiError(405, 'This endpoint requires POST.');

  if (path === '/api/auth/logout') {
    await logout(db, bearer(request));
    return reply({ ok: true });
  }
  if (path === '/api/auth/password') {
    const body = await readJson(request, 4096);
    const me = await session();
    await limit(`password:${me.id}`, 5, HOUR);
    const problem = passwordProblem(body.password);
    if (problem) throw new ApiError(400, problem);
    try {
      await changePassword(db, me, body.password, now);
    } catch (error) {
      if (error instanceof PasswordChangeError) throw new ApiError(403, error.message);
      throw error;
    }
    return reply({ ok: true });
  }

  const body = await readJson(request, 4096);
  await cleanup(db, now);
  if (path === '/api/auth/signup') {
    const m = mailer();
    await limit(`signup:${ip}`, 5, HOUR);
    const email = normalizeEmail(body.email);
    if (!email) throw new ApiError(400, 'Enter a valid email.');
    // Signup takes no password (it is set after the email is confirmed). One sent by an
    // older client is ignored: never checked, never stored.
    // Counted for every address alike, so the reply never depends on whether it has an account.
    if (!(await allowed(`email:${email}`, 3, HOUR))) return sent();
    const token = await signup(db, email, now);
    if (token)
      await send(m, email, 'confirm', emailLanguage(body.language), `${origin}/auth/callback?type=signup&token_hash=${token}`);
    return sent();
  }
  if (path === '/api/auth/forgot') {
    const m = mailer();
    await limit(`forgot:${ip}`, 5, HOUR);
    const email = normalizeEmail(body.email);
    if (!email || !(await allowed(`email:${email}`, 3, HOUR))) return sent();
    const token = await startReset(db, email, now);
    if (token) await send(m, email, 'reset', emailLanguage(body.language), `${origin}/auth/recovery?code=${token}`);
    return sent();
  }
  if (path === '/api/auth/login') {
    await limit(`login:${ip}`, 10, 5 * MINUTE);
    const email = normalizeEmail(body.email);
    const grant =
      email && typeof body.password === 'string' && body.password.length <= 1024 ? await login(db, email, body.password, now) : null;
    if (grant) return reply(grant);
    // The per-email limit counts failed attempts only, so someone who knows only the
    // address cannot lock its owner out. login() has already derived one hash whether or
    // not the account exists, and unknown and wrong-password attempts both count here.
    if (email) await limit(`login-email:${email}`, 20, HOUR);
    return reply({ error: 'Email or password is incorrect. Please try again.', code: 'invalid_credentials' }, 401);
  }
  if (path === '/api/auth/verify' || path === '/api/auth/recover') {
    await limit(`link:${ip}`, 20, 10 * MINUTE);
    if (path === '/api/auth/verify') {
      const grant = await verifyEmail(db, body.token, now);
      if (!grant) throw new ApiError(400, 'This sign-in link is invalid or has expired.');
      return reply(grant);
    }
    const grant = await recover(db, body.token, now);
    if (!grant) throw new ApiError(400, 'This password reset link is invalid or has expired. Request a new one.');
    return reply(grant);
  }
  throw new ApiError(404, 'Endpoint unavailable.');
}
