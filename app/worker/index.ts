import {
  ApiError,
  bookingInput,
  hmac,
  requestSecrets,
  sha256,
  tokenPattern,
  uuid,
} from './booking.ts';
import { d1Rpc, RpcError } from './d1/rpc.ts';
import type { Mailer } from './email.ts';
export interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  SL_ENVIRONMENT: string;
  SL_APP_ORIGIN: string;
  /** 'd1' selects Cloudflare D1 (binding DB). Anything else keeps the Supabase path. */
  SL_BACKEND?: string;
  DB?: D1Database;
  SL_PROJECT_REF: string;
  SUPABASE_URL: string;
  SUPABASE_PUBLISHABLE_KEY: string;
  SUPABASE_SECRET_KEY: string;
  SL_TOKEN_SECRET: string;
  SL_RATE_SECRET: string;
  SL_BOOKINGS_ENABLED: string;
  SL_MEDIA_ENABLED?: string;
  MEDIA?: R2Bucket;
  IMAGES?: ImagesBinding;
  /** Brevo transactional email for D1 sign-in. Without all three, only email-sending routes return 503. */
  BREVO_API_KEY?: string;
  BREVO_SENDER_EMAIL?: string;
  BREVO_SENDER_NAME?: string;
  /** Mamu's membership payment details (Worker secrets/vars, never committed). Unset fields read as null. */
  SL_MEMBERSHIP_BANK_NAME?: string;
  SL_MEMBERSHIP_ACCOUNT_NAME?: string;
  SL_MEMBERSHIP_ACCOUNT_NUMBER?: string;
  SL_MEMBERSHIP_WHATSAPP?: string;
}
export type Fetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
export interface User {
  id: string;
  token: string;
}
export type Rpc = (name: string, args: Record<string, unknown>, user?: User) => Promise<any>;
/** Test seams: an injected mailer (instead of Brevo) and clock. */
export interface Deps {
  mailer?: Mailer;
  clock?: () => number;
}
export const usingD1 = (env: Env) => env.SL_BACKEND === 'd1';
const security = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
};
export function reply(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...security, 'Content-Type': 'application/json' },
  });
}
export async function readJson(request: Request, limit = 220000) {
  if (!request.headers.get('content-type')?.startsWith('application/json'))
    throw new ApiError(415, 'Use JSON for this request.');
  const reader = request.body?.getReader();
  if (!reader) throw new ApiError(400, 'A request body is required.');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const r = await reader.read();
      if (r.done) break;
      size += r.value.length;
      if (size > limit) {
        await reader.cancel();
        throw new ApiError(413, 'Request is too large.');
      }
      chunks.push(r.value);
    }
  } finally {
    reader.releaseLock();
  }
  const all = new Uint8Array(size);
  let offset = 0;
  for (const c of chunks) {
    all.set(c, offset);
    offset += c.length;
  }
  try {
    const p = JSON.parse(new TextDecoder().decode(all));
    if (!p || typeof p !== 'object' || Array.isArray(p)) throw new Error();
    return p as Record<string, any>;
  } catch {
    throw new ApiError(400, 'Invalid JSON object.');
  }
}
export function configured(env: Env) {
  const shared =
    (env.SL_ENVIRONMENT === 'staging' || env.SL_ENVIRONMENT === 'production') &&
    !!env.SL_APP_ORIGIN &&
    !!env.SL_TOKEN_SECRET &&
    env.SL_TOKEN_SECRET.length >= 32 &&
    !!env.SL_RATE_SECRET &&
    env.SL_RATE_SECRET.length >= 32;
  const backend = usingD1(env)
    ? !!env.DB
    : !!env.SL_PROJECT_REF &&
      /^[a-z0-9]{20}$/.test(env.SL_PROJECT_REF) &&
      env.SUPABASE_URL === `https://${env.SL_PROJECT_REF}.supabase.co` &&
      !!env.SUPABASE_PUBLISHABLE_KEY?.startsWith('sb_publishable_') &&
      !!env.SUPABASE_SECRET_KEY;
  if (!shared || !backend) throw new ApiError(503, 'Service Link staging is not configured.');
}
const safeMessages = [
  'Outside working hours or notice.',
  'Outside service coverage.',
  'Booking mode changed.',
  'Session duration changed.',
  'Invalid availability or payment settings.',
  'Media quota reached.',
  'Invalid acceptance or payment deadline.',
  'The deposit must be between RM0 and the total price.',
  'Enter the agreed scope (up to 600 characters).',
  'Set the final event times on the requested date, for up to 24 hours.',
  'Choose an event date that fits the provider’s minimum notice.',
  'Enter a venue and a valid preferred time, if known.',
  'Payment instructions are required.',
  'Booking is not in an active payment window.',
  'Reservation is no longer active.',
  'No active payment window. Contact the provider if already paid.',
  'Contact the provider to cancel this booking.',
  'Only pending requests can be declined.',
  'Booking is already closed.',
  'Complete a confirmed booking after it ends.',
  'Booking requests are not enabled.',
  'Sign in before editing a profile.',
  'Invalid workspace action.',
  'A profile draft is required.',
  'Complete the required public profile fields.',
  'Publication must match your draft.',
  'Use your own uploaded Service Link images.',
  'Use your own uploaded gallery pictures.',
  'Use up to 6 projects and 24 portfolio pictures.',
  'This provider isn\'t accepting new bookings right now. Please check back later.',
];
/** Approved wording (14 Dec 2026) for a provider whose membership is past its grace period. */
const membershipMessages = [
  'Your Service Link membership has expired. Renew to accept new bookings or publish your profile.',
];
/**
 * Stable error codes and their HTTP status. MEMBERSHIP_LAPSED reaches providers, so it is
 * sent with its approved message (the code goes alongside). The admin-only codes are sent
 * as the message itself; the admin page reacts to the status.
 */
const errorCodes: Record<string, number> = {
  MEMBERSHIP_LAPSED: 403,
  ADMIN_REQUIRED: 403,
  MEMBERSHIP_CHANGED: 409,
  MEMBERSHIP_INVALID: 400,
  MEMBERSHIP_NOT_FOUND: 404,
};
/** Profile conflicts keep their own wording; the bookings conflict text below would mislead. */
const profileConflicts = [
  'This profile changed in another tab. Reload before saving.',
  'That profile link is already taken. Choose another.',
];
/** Map a database failure to a user-safe API error (shared by Supabase and D1). */
export function databaseError(message: string, code = '', status = 400): ApiError {
  if (message === 'MEMBERSHIP_LAPSED') return new ApiError(403, membershipMessages[0], message);
  if (Object.hasOwn(errorCodes, message)) return new ApiError(errorCodes[message], message);
  if (profileConflicts.includes(message)) return new ApiError(409, message);
  if (/changed in another tab|Request key already used/.test(message))
    return new ApiError(409, 'Bookings changed or this request was already used. Refresh before trying again.');
  if (code === '23P01' || /Time unavailable|conflicting key/.test(message))
    return new ApiError(409, 'This time is already reserved. Choose another time.');
  if (safeMessages.includes(message)) return new ApiError(400, message);
  return new ApiError(status >= 500 ? 503 : 400, 'Unable to complete this request. Refresh and try again.');
}
export function database(env: Env, fetcher: Fetcher, clock: () => number = Date.now): Rpc {
  if (usingD1(env)) {
    const rpc = d1Rpc(env.DB!, clock);
    return async (name, args, user) => {
      try {
        return await rpc(name, args, user && { id: user.id });
      } catch (error) {
        if (error instanceof ApiError) throw error;
        if (error instanceof RpcError) throw databaseError(error.message);
        throw databaseError('', '', 500);
      }
    };
  }
  return async (name, args, user) => {
    const token = user?.token;
    const result = await fetcher(`${env.SUPABASE_URL}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers: {
        apikey: token ? env.SUPABASE_PUBLISHABLE_KEY : env.SUPABASE_SECRET_KEY,
        Authorization: `Bearer ${token ?? env.SUPABASE_SECRET_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(15000),
    });
    if (!result.ok) {
      const error = (await result.json().catch(() => ({}))) as { message?: string; code?: string };
      throw databaseError(error.message ?? '', error.code, result.status);
    }
    return result.status === 204 ? null : result.json();
  };
}
export async function authenticate(
  request: Request,
  env: Env,
  fetcher: Fetcher,
  clock: () => number = Date.now,
): Promise<User> {
  const value = request.headers.get('authorization');
  if (!value?.startsWith('Bearer ') || value.length > 10000)
    throw new ApiError(401, 'Sign in required.');
  const token = value.slice(7);
  if (usingD1(env)) {
    // D1 sign-in: a confirmed account's unexpired session (only its SHA-256 is stored).
    const { sessionUser } = await import('./d1/auth.ts');
    const session = await sessionUser(env.DB!, token, clock());
    if (!session) throw new ApiError(401, 'Sign in again to continue.');
    return { id: session.id, token };
  }
  const result = await fetcher(`${env.SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(10000),
  });
  if (!result.ok) throw new ApiError(401, 'Sign in again to continue.');
  const user = (await result.json()) as { id?: string; is_anonymous?: boolean };
  if (!user.id || !uuid.test(user.id) || user.is_anonymous)
    throw new ApiError(401, 'A provider account is required.');
  return { id: user.id, token };
}
async function limitKey(request: Request, env: Env, bucket: string) {
  // Cloudflare overwrites this header at the edge; never accept a body-supplied IP/hash.
  const ip = request.headers.get('CF-Connecting-IP') ?? 'local';
  return hmac(env.SL_RATE_SECRET, `${bucket}:${ip}`);
}
const tooMany = () => new ApiError(429, 'Too many requests. Please wait and try again.');
async function limit(
  request: Request,
  env: Env,
  rpc: Rpc,
  bucket: string,
  count: number,
  seconds: number,
) {
  const allowed = await rpc('sl_api_limit', {
    p_key: await limitKey(request, env, bucket),
    p_limit: count,
    p_seconds: seconds,
  });
  if (!allowed) throw tooMany();
}
/** D1 public profile reads: the rate-limit hit and the read run in one D1 batch. */
async function limitedRead(
  request: Request,
  env: Env,
  rpc: Rpc,
  bucket: string,
  count: number,
  seconds: number,
  name: string,
  args: Record<string, unknown> = {},
) {
  const result = await rpc(name, {
    ...args,
    p_key: await limitKey(request, env, bucket),
    p_limit: count,
    p_seconds: seconds,
  });
  if (!result.allowed) throw tooMany();
  return result.data;
}
export async function handle(
  request: Request,
  env: Env,
  fetcher: Fetcher = fetch,
  deps: Deps = {},
): Promise<Response> {
  const url = new URL(request.url);
  if (!url.pathname.startsWith('/api/')) {
    const response = await env.ASSETS.fetch(request);
    const headers = new Headers(response.headers);
    headers.set('Referrer-Policy', 'no-referrer');
    if (url.pathname.startsWith('/booking/')) {
      headers.set('Cache-Control', 'no-store');
      headers.set('X-Robots-Tag', 'noindex, nofollow');
    }
    return new Response(response.body, { status: response.status, headers });
  }
  try {
    if (url.search || url.hash)
      throw new ApiError(400, 'API credentials belong in the request body, not the URL.');
    if (url.pathname === '/api/health' && request.method === 'GET')
      return reply({
        environment: env.SL_ENVIRONMENT ?? 'unconfigured',
        bookings: env.SL_BOOKINGS_ENABLED === 'true',
        media: env.SL_MEDIA_ENABLED === 'true',
      });
    configured(env);
    if (
      new URL(env.SL_APP_ORIGIN).origin !== url.origin ||
      (request.headers.get('origin') && request.headers.get('origin') !== env.SL_APP_ORIGIN)
    )
      throw new ApiError(403, 'This origin is not allowed.');
    const clock = deps.clock ?? Date.now;
    const rpc = database(env, fetcher, clock);
    const owner = () => authenticate(request, env, fetcher, clock);
    if (url.pathname.startsWith('/api/auth/')) {
      // D1 sign-in only; Supabase builds sign in with Supabase Auth directly.
      if (!usingD1(env)) throw new ApiError(404, 'Endpoint unavailable.');
      const { authRoutes } = await import('./auth.ts');
      return await authRoutes(request, env, rpc, fetcher, { mailer: deps.mailer, clock });
    }
    if (url.pathname.startsWith('/api/media/')) {
      const { media } = await import('./media.ts');
      return await media(request, env, rpc, owner);
    }
    if (url.pathname.startsWith('/api/profile/')) {
      // Profiles go through the Worker only on D1; the Supabase build reads PostgREST directly.
      if (!usingD1(env)) throw new ApiError(404, 'Endpoint unavailable.');
      if (url.pathname === '/api/profile/workspace' && request.method === 'GET') {
        const user = await owner();
        return reply(await rpc('sl_profile_workspace', {}, user));
      }
      if (url.pathname === '/api/profile/list' && request.method === 'GET') {
        return reply(
          await limitedRead(request, env, rpc, 'profiles', 60, 60, 'sl_public_profiles_limited'),
        );
      }
      if (request.method !== 'POST') throw new ApiError(405, 'This endpoint requires POST.');
      if (url.pathname === '/api/profile/write') {
        const body = await readJson(request, 140000);
        const user = await owner();
        return reply(
          await rpc(
            'sl_write_workspace',
            {
              p_draft: body.draft ?? null,
              p_snapshot: body.snapshot ?? null,
              p_revision: body.revision,
              p_action: body.action,
            },
            user,
          ),
        );
      }
      if (url.pathname === '/api/profile/public') {
        const body = await readJson(request, 10000);
        if (typeof body.slug !== 'string' || !/^[a-z0-9-]{3,60}$/.test(body.slug)) {
          // An invalid link still counts against the limit, as before.
          await limit(request, env, rpc, 'profile', 120, 60);
          return reply(null);
        }
        return reply(
          await limitedRead(request, env, rpc, 'profile', 120, 60, 'sl_public_profile_limited', {
            p_slug: body.slug,
          }),
        );
      }
      throw new ApiError(404, 'Endpoint unavailable.');
    }
    if (url.pathname === '/api/membership' || url.pathname.startsWith('/api/membership/')) {
      // Membership lives on D1 only; the Supabase build has no membership.
      if (!usingD1(env)) throw new ApiError(404, 'Endpoint unavailable.');
      if (request.method !== 'GET') throw new ApiError(405, 'This endpoint requires GET.');
      const { membershipRoute } = await import('./membership.ts');
      return await membershipRoute(url.pathname, env, rpc, await owner());
    }
    if (url.pathname.startsWith('/api/admin/')) {
      if (!usingD1(env)) throw new ApiError(404, 'Endpoint unavailable.');
      const { adminRoute } = await import('./membership.ts');
      return await adminRoute(request, rpc, owner);
    }
    if (env.SL_BOOKINGS_ENABLED !== 'true')
      throw new ApiError(503, 'Booking requests are not enabled yet.');
    if (url.pathname === '/api/booking/workspace' && request.method === 'GET') {
      const user = await owner();
      return reply(await rpc('sl_booking_workspace', {}, user));
    }
    if (request.method !== 'POST') throw new ApiError(405, 'This endpoint requires POST.');
    const body = await readJson(request, url.pathname === '/api/booking/owner' ? 24000 : 10000);
    if (url.pathname === '/api/booking/owner') {
      const user = await owner();
      if (
        !['settings', 'block', 'removeBlock', 'manual', 'action'].includes(body.action) ||
        !Number.isInteger(body.revision) ||
        body.revision < 0 ||
        !body.payload ||
        typeof body.payload !== 'object' ||
        Array.isArray(body.payload)
      )
        throw new ApiError(400, 'Invalid owner update.');
      let payload = body.payload;
      if (body.action === 'manual') {
        const input = bookingInput(payload.input);
        const secrets = await requestSecrets(input, payload.proof, env.SL_TOKEN_SECRET);
        payload = {
          input,
          tokenHash: secrets.tokenHash,
          fingerprint: secrets.fingerprint,
          accept: payload.accept,
        };
      }
      if (
        body.action === 'action' &&
        (!uuid.test(payload.id) ||
          !['accept', 'decline', 'verify', 'cancel', 'complete'].includes(payload.action))
      )
        throw new ApiError(400, 'Invalid booking action.');
      return reply(
        await rpc(
          'sl_booking_write',
          { p_action: body.action, p_payload: payload, p_revision: body.revision },
          user,
        ),
      );
    }
    if (url.pathname === '/api/booking/availability') {
      await limit(request, env, rpc, 'availability', 120, 60);
      if (typeof body.slug !== 'string' || !/^[a-z0-9-]{3,60}$/.test(body.slug))
        throw new ApiError(400, 'Invalid provider link.');
      const data = await rpc('sl_booking_availability', { p_slug: body.slug });
      if (!data) throw new ApiError(404, 'Provider unavailable.');
      return reply(data);
    }
    if (url.pathname === '/api/booking/request') {
      await limit(request, env, rpc, 'request', 20, 3600);
      const input = bookingInput(body.input);
      const secrets = await requestSecrets(input, body.proof, env.SL_TOKEN_SECRET);
      const id = await rpc('sl_booking_create_request', {
        p_input: input,
        p_token_hash: secrets.tokenHash,
        p_fingerprint: secrets.fingerprint,
      });
      const record = await rpc('sl_booking_customer_read', {
        p_id: id,
        p_token_hash: secrets.tokenHash,
      });
      return reply({ ...record, accessToken: secrets.accessToken }, 201);
    }
    if (url.pathname === '/api/booking/read' || url.pathname === '/api/booking/customer') {
      await limit(request, env, rpc, 'customer', 100, 60);
      if (
        typeof body.id !== 'string' ||
        !uuid.test(body.id) ||
        typeof body.token !== 'string' ||
        !tokenPattern.test(body.token)
      )
        throw new ApiError(404, 'Booking unavailable.');
      const args = { p_id: body.id, p_token_hash: await sha256(body.token) };
      if (url.pathname.endsWith('/customer')) {
        if (!['claim', 'cancel'].includes(body.action))
          throw new ApiError(400, 'Invalid customer action.');
        await rpc('sl_booking_customer_action', { ...args, p_action: body.action });
      }
      const record = await rpc('sl_booking_customer_read', args);
      if (!record) throw new ApiError(404, 'Booking unavailable.');
      return reply({ ...record, accessToken: body.token });
    }
    throw new ApiError(404, 'Endpoint unavailable.');
  } catch (e) {
    return reply(
      e instanceof ApiError
        ? { error: e.message, ...(e.code ? { code: e.code } : {}) }
        : { error: 'Service Link is temporarily unavailable.' },
      e instanceof ApiError ? e.status : 503,
    );
  }
}
// The runtime passes ExecutionContext as argument three, not the test fetch transport.
export default {
  fetch(request: Request, env: Env, _context: ExecutionContext) {
    return handle(request, env);
  },
};
