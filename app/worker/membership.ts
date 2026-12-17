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
const SNIFF_BYTES = 16;

/** The Content-Type of these first bytes, if they are a PNG, JPEG or WebP file; else null. */
function sniffImageType(bytes: Uint8Array): string | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

/** The QR's real Content-Type: its stored metadata if recognized, else sniffed from its first bytes
 *  (R2 stores a hand-uploaded file with no recognized extension as application/octet-stream). */
async function qrType(media: R2Bucket): Promise<string | null> {
  const head = await media.head(MEMBERSHIP_QR_KEY).catch(() => null);
  if (!head) return null;
  const stored = head.httpMetadata?.contentType ?? '';
  if (qrTypes.includes(stored)) return stored;
  const probe = await media
    .get(MEMBERSHIP_QR_KEY, { range: { length: SNIFF_BYTES } })
    .catch(() => null);
  if (!probe) return null;
  return sniffImageType(new Uint8Array(await probe.arrayBuffer()));
}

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
    const qr = media ? await qrType(media).catch(() => null) : null;
    return reply({
      ...m,
      options: paymentOptions(m.hasPaidBefore),
      payment: {
        ...membershipPayment(env),
        qr: qr !== null,
      },
    });
  }
  if (path === '/api/membership/qr') {
    const media = env.MEDIA;
    const type = media ? await qrType(media).catch(() => null) : null;
    if (!media || !type) throw new ApiError(404, 'Image unavailable.');
    const object = await media.get(MEMBERSHIP_QR_KEY);
    if (!object) throw new ApiError(404, 'Image unavailable.');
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
