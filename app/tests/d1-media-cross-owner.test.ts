// Cross-owner media reads on real local D1 (reviewer can-wait #3): a signed-in owner A can read
// owner B's PUBLISHED image (it is public anyway), but never B's unpublished (draft) upload.
// Fictional users and bytes only; R2 is an in-memory stub.
import test from 'node:test';
import assert from 'node:assert/strict';
import { handle, type Env } from '../worker/index.ts';
import { publicSnapshot } from '../src/lib/profile.ts';
import type { ProviderProfile } from '../src/lib/types.ts';
import { localD1, seedUser } from './d1-helper.ts';
import { makeupProfile } from './fixtures/profiles.ts';

const ORIGIN = 'https://sl.example.invalid';
const noFetch = async (): Promise<Response> => {
  throw new Error('Unexpected upstream request');
};

test("owner A's session reads owner B's published image (200) but not B's draft image (404)", async () => {
  const { db, dispose } = await localD1();
  try {
    const objects = new Map<string, Uint8Array>();
    const env = {
      SL_ENVIRONMENT: 'staging',
      SL_APP_ORIGIN: ORIGIN,
      SL_BACKEND: 'd1',
      DB: db,
      SL_TOKEN_SECRET: 'test-only-'.repeat(8),
      SL_RATE_SECRET: 'rate-test-'.repeat(8),
      SL_BOOKINGS_ENABLED: 'true',
      SL_MEDIA_ENABLED: 'true',
      MEDIA: {
        get: async (key: string) =>
          objects.has(key) ? { body: new Response(objects.get(key)).body } : null,
      },
      ASSETS: { fetch: async () => new Response('fixture') },
    } as unknown as Env;
    const call = (path: string, init: RequestInit = {}) =>
      handle(
        new Request(ORIGIN + path, {
          ...init,
          headers: {
            Origin: ORIGIN,
            'CF-Connecting-IP': '198.51.100.31',
            ...(init.headers as Record<string, string>),
          },
        }),
        env,
        noFetch,
      );
    const login = async (email: string, password: string) => {
      const r = await call('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      assert.equal(r.status, 200, `login ${email}`);
      return ((await r.json()) as { token: string }).token;
    };

    await seedUser(db, 'owner-a@example.invalid', 'owner-a-pass');
    const ownerB = await seedUser(db, 'owner-b@example.invalid', 'owner-b-pass');
    const tokenA = await login('owner-a@example.invalid', 'owner-a-pass');
    const tokenB = await login('owner-b@example.invalid', 'owner-b-pass');

    // Two ready uploads by B: one on B's published profile, one only in B's draft.
    const published = crypto.randomUUID(),
      draft = crypto.randomUUID();
    for (const [id, kind] of [
      [published, 'banner'],
      [draft, 'gallery'],
    ]) {
      const key = `test/${ownerB}/${id}.webp`;
      objects.set(key, new Uint8Array([1, 2, 3]));
      await db
        .prepare(
          "INSERT INTO sl_media_assets(id, owner_id, kind, object_key, bytes, state, created_at) VALUES (?1, ?2, ?3, ?4, 3, 'ready', ?5)",
        )
        .bind(id, ownerB, kind, key, Date.now())
        .run();
    }
    const profile = { ...makeupProfile('cross-owner-b'), banner: `/api/media/${published}.webp` };
    await db
      .prepare(
        'INSERT INTO sl_public_profiles(user_id, slug, profile, published_at) VALUES (?1, ?2, ?3, ?4)',
      )
      .bind(
        ownerB,
        profile.slug,
        JSON.stringify(publicSnapshot(profile as ProviderProfile)),
        Date.now(),
      )
      .run();

    const read = (id: string, token: string) =>
      call(`/api/media/${id}.webp`, { headers: { Authorization: `Bearer ${token}` } });

    const pub = await read(published, tokenA);
    assert.equal(pub.status, 200, "A reads B's published image");
    assert.deepEqual([...new Uint8Array(await pub.arrayBuffer())], [1, 2, 3]);

    const hidden = await read(draft, tokenA);
    assert.equal(hidden.status, 404, "A never reads B's draft image");
    assert.equal(JSON.stringify(await hidden.json()).includes(ownerB), false, 'no owner id leaks');

    // Control: the owner still reads their own draft upload.
    const own = await read(draft, tokenB);
    assert.equal(own.status, 200, 'B reads their own draft image');
    await own.arrayBuffer();
  } finally {
    await dispose();
  }
});
