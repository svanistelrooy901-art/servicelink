// Tester gap tests for UAT item 2 (batched D1 public reads). Covers what d1-public-batch.test.ts
// leaves open: an over-limit batch returns no profile data, list and single reads keep separate
// buckets for the same visitor, and the RPC still rejects a bad rate window or a non-string slug.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { handle, type Env } from '../worker/index.ts';
import { d1Rpc } from '../worker/d1/rpc.ts';
import { publicSnapshot } from '../src/lib/profile.ts';
import type { ProviderProfile } from '../src/lib/types.ts';
import { localD1 } from './d1-helper.ts';
import { makeupProfile } from './fixtures/profiles.ts';

const ORIGIN = 'https://sl.example.invalid';
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const noFetch = async (): Promise<Response> => {
  throw new Error('Unexpected upstream request');
};

test('D1 batched public reads: no data over the limit, separate buckets, RPC input guards', async () => {
  const { db, dispose } = await localD1();
  try {
    const profile = makeupProfile('batch-gaps');
    await db
      .prepare(
        'INSERT INTO sl_public_profiles(user_id, slug, profile, published_at) VALUES (?1, ?2, ?3, ?4)',
      )
      .bind(
        '33333333-3333-4333-8333-333333333333',
        profile.slug,
        JSON.stringify(publicSnapshot(profile as ProviderProfile)),
        Date.UTC(2026, 11, 1),
      )
      .run();
    const frozen = Date.now();
    const rpc = d1Rpc(db, () => frozen);

    // Over the limit the RPC says "not allowed" and carries no profile data at all.
    const key = sha('gap-over-limit');
    const args = { p_key: key, p_limit: 1, p_seconds: 60 };
    const first = await rpc('sl_public_profiles_limited', args);
    assert.equal(first.allowed, true);
    assert.equal(first.data.length, 1);
    assert.deepEqual(await rpc('sl_public_profiles_limited', args), { allowed: false });
    const oneKey = sha('gap-over-limit-one');
    const oneArgs = { p_key: oneKey, p_limit: 1, p_seconds: 60, p_slug: profile.slug };
    assert.equal((await rpc('sl_public_profile_limited', oneArgs)).data.profile.slug, profile.slug);
    assert.deepEqual(await rpc('sl_public_profile_limited', oneArgs), { allowed: false });

    // Input guards on the batched RPCs (and the shared rate-window check).
    await assert.rejects(
      rpc('sl_public_profiles_limited', { p_key: 'not-hex', p_limit: 1, p_seconds: 60 }),
      {
        message: 'Invalid rate window.',
      },
    );
    await assert.rejects(
      rpc('sl_public_profiles_limited', { p_key: key, p_limit: 0, p_seconds: 60 }),
      {
        message: 'Invalid rate window.',
      },
    );
    await assert.rejects(
      rpc('sl_public_profiles_limited', { p_key: key, p_limit: 1, p_seconds: 0 }),
      {
        message: 'Invalid rate window.',
      },
    );
    await assert.rejects(rpc('sl_api_limit', { p_key: key, p_limit: 1001, p_seconds: 60 }), {
      message: 'Invalid rate window.',
    });
    await assert.rejects(
      rpc('sl_public_profile_limited', {
        p_key: sha('gap-slug'),
        p_limit: 5,
        p_seconds: 60,
        p_slug: 42,
      }),
      { message: 'Invalid profile link.' },
    );

    // Same visitor: using up the single-profile limit (120/min) must not block the list
    // (60/min), and the other way round. Each route keeps its own bucket.
    const env = {
      SL_ENVIRONMENT: 'staging',
      SL_APP_ORIGIN: ORIGIN,
      SL_BACKEND: 'd1',
      DB: db,
      SL_TOKEN_SECRET: 'test-only-'.repeat(8),
      SL_RATE_SECRET: 'rate-test-'.repeat(8),
      SL_BOOKINGS_ENABLED: 'false',
      ASSETS: { fetch: async () => new Response('fixture') },
    } as unknown as Env;
    const ip = { 'CF-Connecting-IP': '203.0.113.77' };
    const list = () =>
      handle(
        new Request(ORIGIN + '/api/profile/list', { headers: { Origin: ORIGIN, ...ip } }),
        env,
        noFetch,
      );
    const single = () =>
      handle(
        new Request(ORIGIN + '/api/profile/public', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: ORIGIN, ...ip },
          body: JSON.stringify({ slug: profile.slug }),
        }),
        env,
        noFetch,
      );
    const realNow = Date.now;
    Date.now = () => frozen;
    try {
      for (let i = 0; i < 120; i++) assert.equal((await single()).status, 200);
      assert.equal((await single()).status, 429);
      const afterSingles = await list();
      assert.equal(afterSingles.status, 200, 'the list has its own 60/min bucket');
      assert.equal((await afterSingles.json()).length, 1);
      for (let i = 0; i < 59; i++) assert.equal((await list()).status, 200);
      assert.equal((await list()).status, 429);
    } finally {
      Date.now = realNow;
    }
  } finally {
    await dispose();
  }
});
