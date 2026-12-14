// Provider membership routes (D1 only; worker/index.ts returns 404 on Supabase builds).
//   GET  /api/membership               the signed-in provider's membership + payment details
//   GET  /api/membership/qr            Mamu's shared payment QR from R2 (fixed key)
//   GET  /api/admin/memberships        admin list
//   POST /api/admin/memberships/grant  admin grants 3 or 12 months
// Admin rights are read fresh from D1 inside each admin operation (worker/d1/membership.ts).
import { normalizeMalaysiaWhatsapp } from '../src/lib/whatsappNumber.ts';
import { paymentOptions } from '../src/lib/membershipRules.ts';
import { ApiError } from './booking.ts';
import { readJson, reply, type Env, type Rpc, type User } from './index.ts';

/** R2 key of the shared membership payment QR. Uploaded by hand in Cloudflare, not via /api/media. */
export const MEMBERSHIP_QR_KEY = 'sl-membership/payment-qr';
const qrTypes = ['image/png', 'image/jpeg', 'image/webp'];

const setting = (value: string | undefined) => (value?.trim() ? value.trim() : null);

/** Payment details from Worker configuration; any unset field is null (not yet configured). */
export function membershipPayment(env: Env) {
  const whatsapp = setting(env.SL_MEMBERSHIP_WHATSAPP);
  return {
    bankName: setting(env.SL_MEMBERSHIP_BANK_NAME),
    accountName: setting(env.SL_MEMBERSHIP_ACCOUNT_NAME),
    accountNumber: setting(env.SL_MEMBERSHIP_ACCOUNT_NUMBER),
    whatsapp: whatsapp ? normalizeMalaysiaWhatsapp(whatsapp) : null,
  };
}

export async function membershipRoute(
  path: string,
  env: Env,
  rpc: Rpc,
  user: User,
): Promise<Response> {
  if (path === '/api/membership') {
    const m = await rpc('sl_membership', {}, user);
    // Say whether the shared QR exists, so the browser only asks for it when it does.
    // A storage hiccup only hides the QR; it never blocks the membership read.
    const media = env.MEDIA;
    const qr = media
      ? await Promise.resolve()
          .then(() => media.head(MEMBERSHIP_QR_KEY))
          .catch(() => null)
      : null;
    return reply({
      ...m,
      options: paymentOptions(m.hasPaidBefore),
      payment: {
        ...membershipPayment(env),
        qr: qrTypes.includes(qr?.httpMetadata?.contentType ?? ''),
      },
    });
  }
  if (path === '/api/membership/qr') {
    const object = env.MEDIA ? await env.MEDIA.get(MEMBERSHIP_QR_KEY) : null;
    const type = object?.httpMetadata?.contentType ?? '';
    if (!object || !qrTypes.includes(type)) {
      await object?.body.cancel();
      throw new ApiError(404, 'Image unavailable.');
    }
    return new Response(object.body, {
      headers: {
        'Content-Type': type,
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }
  throw new ApiError(404, 'Endpoint unavailable.');
}

/** 401 without a session; 403 (ADMIN_REQUIRED, from D1) when the account is not an admin. */
export async function adminRoute(
  request: Request,
  rpc: Rpc,
  owner: () => Promise<User>,
): Promise<Response> {
  const path = new URL(request.url).pathname;
  if (path === '/api/admin/memberships' && request.method === 'GET') {
    const user = await owner();
    return reply(await rpc('sl_admin_memberships', {}, user));
  }
  if (path === '/api/admin/memberships/grant' && request.method === 'POST') {
    const user = await owner();
    const body = await readJson(request, 2048);
    // Absent is not "never paid" (null): the caller must say which paid-until it saw.
    if (!('expectedPaidUntil' in body)) throw new ApiError(400, 'MEMBERSHIP_INVALID');
    return reply(
      await rpc(
        'sl_admin_membership_grant',
        {
          p_user_id: body.userId,
          p_months: body.months,
          p_expected_paid_until: body.expectedPaidUntil,
        },
        user,
      ),
    );
  }
  if (path === '/api/admin/memberships') throw new ApiError(405, 'This endpoint requires GET.');
  if (path === '/api/admin/memberships/grant')
    throw new ApiError(405, 'This endpoint requires POST.');
  throw new ApiError(404, 'Endpoint unavailable.');
}
