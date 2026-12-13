// UAT item 2: on D1 the public profile reads and their rate-limit hit run in ONE db.batch
// (one round trip), return the same data as before, and still answer 429 over the limit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle, type Env } from '../worker/index.ts';
import { publicSnapshot } from '../src/lib/profile.ts';
import type { ProviderProfile } from '../src/lib/types.ts';
import { localD1 } from './d1-helper.ts';
import { makeupProfile } from './fixtures/profiles.ts';

const ORIGIN = 'https://sl.example.invalid';
const noFetch = async (): Promise<Response> => {
  throw new Error('Unexpected upstream request');
};

/** Wrap a D1 binding and count each call that reaches the database. */
function counting(db: D1Database) {
  const calls: string[] = [];
  const wrapStatement = (s: D1PreparedStatement): D1PreparedStatement =>
    new Proxy(s, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target);
        if (prop === 'bind')
          return (...args: unknown[]) => wrapStatement(value.apply(target, args));
        if (['first', 'all', 'run', 'raw'].includes(prop as string))
          return (...args: unknown[]) => {
            calls.push(String(prop));
            return value.apply(target, args);
          };
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
  const wrapped = new Proxy(db, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target);
      if (prop === 'prepare') return (sql: string) => wrapStatement(value.call(target, sql));
      if (prop === 'batch')
        return (statements: D1PreparedStatement[]) => {
          calls.push(`batch:${statements.length}`);
          return value.call(target, statements);
        };
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  return { db: wrapped, calls };
}

test('D1 public profile reads: limit and read in one batch, same data, 429 over the limit', async () => {
  const { db: raw, dispose } = await localD1();
  try {
    const { db, calls } = counting(raw);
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
    const profile = makeupProfile('batch-test');
    const stored = publicSnapshot(profile as ProviderProfile);
    const publishedAt = Date.UTC(2026, 11, 1);
    await raw
      .prepare(
        'INSERT INTO sl_public_profiles(user_id, slug, profile, published_at) VALUES (?1, ?2, ?3, ?4)',
      )
      .bind(
        '22222222-2222-4222-8222-222222222222',
        profile.slug,
        JSON.stringify(stored),
        publishedAt,
      )
      .run();
    const ip = (n: number) => ({ 'CF-Connecting-IP': `203.0.113.${n}` });
    const get = (path: string, headers: Record<string, string>) =>
      handle(new Request(ORIGIN + path, { headers: { Origin: ORIGIN, ...headers } }), env, noFetch);
    const post = (path: string, body: unknown, headers: Record<string, string>) =>
      handle(
        new Request(ORIGIN + path, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: ORIGIN, ...headers },
          body: JSON.stringify(body),
        }),
        env,
        noFetch,
      );

    calls.length = 0;
    const list = await get('/api/profile/list', ip(1));
    assert.equal(list.status, 200);
    assert.deepEqual(calls, ['batch:3'], 'list: one batch (prune, count, select)');
    assert.deepEqual(await list.json(), [
      { profile: stored, publishedAt: new Date(publishedAt).toISOString() },
    ]);

    calls.length = 0;
    const one = await post('/api/profile/public', { slug: profile.slug }, ip(1));
    assert.equal(one.status, 200);
    assert.deepEqual(calls, ['batch:3'], 'public: one batch (prune, count, select)');
    assert.deepEqual(await one.json(), {
      profile: stored,
      publishedAt: new Date(publishedAt).toISOString(),
    });

    calls.length = 0;
    assert.equal(
      await (await post('/api/profile/public', { slug: 'missing-slug' }, ip(1))).json(),
      null,
    );
    assert.deepEqual(calls, ['batch:3']);
    calls.length = 0;
    assert.equal(
      await (await post('/api/profile/public', { slug: 'Bad Slug' }, ip(1))).json(),
      null,
    );
    assert.deepEqual(calls, ['batch:2'], 'an invalid link still counts against the limit');

    const realNow = Date.now;
    const frozen = realNow();
    Date.now = () => frozen;
    try {
      for (let i = 0; i < 60; i++)
        assert.equal((await get('/api/profile/list', ip(2))).status, 200);
      const limited = await get('/api/profile/list', ip(2));
      assert.equal(limited.status, 429);
      assert.deepEqual(await limited.json(), {
        error: 'Too many requests. Please wait and try again.',
      });
      assert.equal(
        (await get('/api/profile/list', ip(2))).status,
        429,
        'still 429 after the limit',
      );
      for (let i = 0; i < 119; i++)
        assert.equal(
          (await post('/api/profile/public', { slug: profile.slug }, ip(3))).status,
          200,
        );
      // Invalid links share the same 120-per-minute window.
      assert.equal((await post('/api/profile/public', { slug: 'x' }, ip(3))).status, 200);
      assert.equal((await post('/api/profile/public', { slug: profile.slug }, ip(3))).status, 429);
      assert.equal((await post('/api/profile/public', { slug: 'x' }, ip(3))).status, 429);
    } finally {
      Date.now = realNow;
    }
  } finally {
    await dispose();
  }
});
