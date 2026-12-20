import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker, { databaseError, handle, type Env } from '../worker/index.ts';
import { media } from '../worker/media.ts';
import { bookingInput, requestSecrets } from '../worker/booking.ts';
import { createHttpBookingRepository } from '../src/lib/httpBookingRepository.ts';
import { createHttpProfileRepository } from '../src/lib/httpProfileRepository.ts';
import { publicSnapshot } from '../src/lib/profile.ts';
import type { ProviderProfile } from '../src/lib/types.ts';
import { localD1 } from './d1-helper.ts';
import { makeupProfile } from './fixtures/profiles.ts';
const owner = '11111111-1111-4111-8111-111111111111';
const env = {
  SL_ENVIRONMENT: 'staging',
  SL_APP_ORIGIN: 'https://sl.example.invalid',
  SL_PROJECT_REF: 'slfixtureabcdefghijk',
  SUPABASE_URL: 'https://slfixtureabcdefghijk.supabase.co',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
  SUPABASE_SECRET_KEY: 'sb_secret_fixture',
  SL_TOKEN_SECRET: 'test-only-'.repeat(8),
  SL_RATE_SECRET: 'rate-test-'.repeat(8),
  SL_BOOKINGS_ENABLED: 'true',
  SL_MEDIA_ENABLED: 'true',
  ASSETS: { fetch: async () => new Response('fixture') },
} as Env;
const req = (path: string, body: unknown) =>
  new Request(env.SL_APP_ORIGIN + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: env.SL_APP_ORIGIN },
    body: JSON.stringify(body),
  });
const access = async () => ({ id: owner, token: 'owner-test' });
test('HTTP guards reject foreign origins, oversized JSON, wrong methods and missing configuration', async () => {
  const noFetch = async () => {
    throw new Error('Unexpected upstream request');
  };
  assert.equal(
    (
      await handle(
        new Request(env.SL_APP_ORIGIN + '/api/booking/workspace'),
        { ...env, SL_PROJECT_REF: 'wrong' },
        noFetch,
      )
    ).status,
    503,
  );
  assert.equal(
    (
      await handle(
        new Request(env.SL_APP_ORIGIN + '/api/booking/workspace', {
          headers: { Origin: 'https://foreign.invalid' },
        }),
        env,
        noFetch,
      )
    ).status,
    403,
  );
  assert.equal(
    (await handle(req('/api/booking/request', { extra: 'x'.repeat(12000) }), env, noFetch)).status,
    413,
  );
  assert.equal(
    (await handle(new Request(env.SL_APP_ORIGIN + '/api/booking/request'), env, noFetch)).status,
    405,
  );
  const auth = await handle(
    new Request(env.SL_APP_ORIGIN + '/api/booking/workspace', {
      headers: { Authorization: 'Bearer invalid' },
    }),
    env,
    async () => new Response('{}', { status: 401 }),
  );
  assert.equal(auth.status, 401);
  assert.equal((await auth.text()).includes('sb_secret_fixture'), false);
  const privatePage = await handle(
    new Request(env.SL_APP_ORIGIN + '/booking/fixture'),
    env,
    noFetch,
  );
  assert.equal(privatePage.headers.get('Referrer-Policy'), 'no-referrer');
  assert.equal(privatePage.headers.get('Cache-Control'), 'no-store');
  assert.equal(
    (
      await handle(
        req('/api/booking/request', {}),
        { ...env, SL_TOKEN_SECRET: undefined } as unknown as Env,
        noFetch,
      )
    ).status,
    503,
  );
  assert.equal(
    (await handle(req('/api/media/upload', {}), { ...env, SL_MEDIA_ENABLED: 'false' }, noFetch))
      .status,
    503,
  );
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url) =>
      String(url).endsWith('/auth/v1/user')
        ? Response.json({ id: owner })
        : Response.json({ revision: 1 });
    const runtimeResponse = await worker.fetch(
      new Request(env.SL_APP_ORIGIN + '/api/booking/workspace', {
        headers: { Authorization: 'Bearer owner-test' },
      }),
      env,
      {} as ExecutionContext,
    );
    assert.equal(
      runtimeResponse.status,
      200,
      'runtime ExecutionContext cannot replace upstream fetch',
    );
    assert.deepEqual(await runtimeResponse.json(), { revision: 1 });
  } finally {
    globalThis.fetch = originalFetch;
  }
});
test('request issuance binds canonical input to an unguessable retry proof without trusting client hashes', async () => {
  const input = bookingInput({
    slug: 'fixture',
    serviceId: 'svc',
    mode: 'appointment',
    start: '2030-01-01T01:00:00.000Z',
    end: '2030-01-01T03:00:00.000Z',
    stateId: 'my-07',
    subdivisionId: 'my-07-04',
    customerName: ' Demo ',
    customerPhone: '0120000000',
    customerEmail: '',
    note: '',
    consent: true,
    requestId: crypto.randomUUID(),
  });
  assert.equal(input.customerName, 'Demo');
  assert.equal(input.customerPhone, '60120000000');
  const a = await requestSecrets(input, 'a'.repeat(64), env.SL_TOKEN_SECRET),
    b = await requestSecrets(input, 'a'.repeat(64), env.SL_TOKEN_SECRET),
    c = await requestSecrets(input, 'b'.repeat(64), env.SL_TOKEN_SECRET);
  assert.deepEqual(a, b);
  assert.notEqual(a.tokenHash, c.tokenHash);
  assert.notEqual(a.accessToken, a.tokenHash);
  await assert.rejects(requestSecrets(input, input.requestId, env.SL_TOKEN_SECRET));
  assert.throws(() => bookingInput({ ...input, customer_token_hash: 'injected' }));
  assert.throws(() => bookingInput({ ...input, consent: false }));
});
test('cloud client does not fall back to browser storage on missing identity or network failure', async () => {
  const denied = createHttpBookingRepository(
    async () => null,
    async () => {
      throw new Error('Unexpected call');
    },
  );
  await assert.rejects(denied.load(), /Sign in/);
  const down = createHttpBookingRepository(
    async () => 'fixture',
    async () => {
      throw new Error('offline');
    },
  );
  await assert.rejects(down.load(), /offline/);
  const missing = createHttpBookingRepository(
    async () => null,
    async () => Response.json({ error: 'Booking unavailable.' }, { status: 404 }),
  );
  assert.equal(await missing.customerRead(crypto.randomUUID(), 'a'.repeat(64)), null);
});
test('media transport validates content, re-encodes, stores R2 objects and cleans failed uploads', async () => {
  const bytes = Uint8Array.from(
    Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA', 'base64'),
  );
  const calls: { name: string; args: any }[] = [];
  const objects = new Map<string, Uint8Array>();
  let fail = false;
  const rpc = async (name: string, args: any) => {
    calls.push({ name, args });
    if (name === 'sl_api_limit') return true;
    if (name === 'sl_media_reserve') return `${owner}/${args.p_id}.webp`;
    return null;
  };
  const bindings = {
    ...env,
    MEDIA: {
      put: async (key: string, value: Uint8Array) => {
        if (fail) throw new Error('R2 down');
        objects.set(key, value);
      },
      delete: async (key: string) => {
        objects.delete(key);
      },
    },
    IMAGES: {
      info: async () => ({ width: 1, height: 1 }),
      input: () => ({
        transform: () => ({ output: async () => ({ response: () => new Response(bytes) }) }),
      }),
    },
  } as unknown as Env;
  const upload = (value: BodyInit, type = 'image/webp', kind = 'gallery') =>
    new Request(env.SL_APP_ORIGIN + '/api/media/upload', {
      method: 'POST',
      headers: { 'Content-Type': type, 'X-SL-Media-Kind': kind },
      body: value,
    });
  await assert.rejects(media(upload('<svg/>', 'image/svg+xml'), bindings, rpc, access), /WebP/);
  // Inherited property names are not media kinds (they would skip the byte cap).
  for (const kind of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'not-a-kind'])
    await assert.rejects(media(upload(new Uint8Array(200000), 'image/webp', kind), bindings, rpc, access), {
      status: 415,
      message: 'Upload a compressed WebP image.',
    });
  await assert.rejects(media(upload(new Uint8Array(90001)), bindings, rpc, access), /too large/);
  const saved = await media(upload(bytes), bindings, rpc, access);
  assert.equal(saved.status, 201);
  const result = (await saved.json()) as { ref: string };
  assert.match(result.ref, /^\/api\/media\/[a-f0-9-]+\.webp$/);
  assert.equal(result.ref.includes(owner), false);
  assert.equal(objects.size, 1);
  assert.ok(calls.some((c) => c.name === 'sl_media_finish' && c.args.p_state === 'ready'));
  fail = true;
  await assert.rejects(media(upload(bytes), bindings, rpc, access), /could not be saved/);
  assert.ok(calls.some((c) => c.name === 'sl_media_finish' && c.args.p_state === 'failed'));
});
test('media reads pass only verified owner identity or hashed booking proof to the database', async () => {
  const id = crypto.randomUUID(),
    ref = `/api/media/${id}.webp`;
  let last: any;
  const rpc = async (_name: string, args: any) => {
    last = args;
    return 'private/key.webp';
  };
  const bindings = {
    ...env,
    MEDIA: { get: async () => ({ body: new Response('fixture-image').body }) },
  } as unknown as Env;
  const guest = await media(
    req('/api/media/read', {
      ref,
      bookingId: crypto.randomUUID(),
      token: 'a'.repeat(64),
      owner_id: owner,
    }),
    bindings,
    rpc,
    access,
  );
  assert.equal(guest.headers.get('Cache-Control'), 'no-store');
  assert.equal(last.p_owner, null);
  assert.match(last.p_token_hash, /^[a-f0-9]{64}$/);
  assert.notEqual(last.p_token_hash, 'a'.repeat(64));
  await media(
    new Request(env.SL_APP_ORIGIN + ref, { headers: { Authorization: 'Bearer fixture' } }),
    bindings,
    rpc,
    access,
  );
  assert.equal(last.p_owner, owner);
  await assert.rejects(
    media(new Request(env.SL_APP_ORIGIN + '/api/media/not-a-file'), bindings, rpc, access),
    /unavailable/,
  );
});
test('D1 profile routes: public read and list without user ids, HTTP guards, owner routes need a D1 session, rate limit', async () => {
  const { db, dispose } = await localD1();
  try {
    const d1 = {
      ...env,
      SL_BACKEND: 'd1',
      DB: db,
      SL_PROJECT_REF: '',
      SUPABASE_URL: '',
      SUPABASE_SECRET_KEY: '',
    } as Env;
    const noFetch = async () => {
      throw new Error('Unexpected upstream request');
    };
    const profile = makeupProfile('route-test');
    await db
      .prepare(
        'INSERT INTO sl_public_profiles(user_id, slug, profile, published_at) VALUES (?1, ?2, ?3, ?4)',
      )
      .bind(
        owner,
        profile.slug,
        JSON.stringify(publicSnapshot(profile as ProviderProfile)),
        Date.now(),
      )
      .run();
    const ip = (n: number) => ({ 'CF-Connecting-IP': `198.51.100.${n}` });
    const get = (path: string, headers: Record<string, string> = {}, target = d1) =>
      handle(
        new Request(env.SL_APP_ORIGIN + path, {
          headers: { Origin: env.SL_APP_ORIGIN, ...headers },
        }),
        target,
        noFetch,
      );
    const post = (path: string, body: unknown, headers: Record<string, string> = {}, target = d1) =>
      handle(
        new Request(env.SL_APP_ORIGIN + path, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: env.SL_APP_ORIGIN, ...headers },
          body: typeof body === 'string' ? body : JSON.stringify(body),
        }),
        target,
        noFetch,
      );

    const one = await post('/api/profile/public', { slug: 'route-test' }, ip(1));
    assert.equal(one.status, 200);
    const oneText = await one.text();
    assert.equal(JSON.parse(oneText).profile.slug, 'route-test');
    assert.equal(oneText.includes(owner) || oneText.includes('user_id'), false);
    const list = await get('/api/profile/list', ip(1));
    assert.equal(list.status, 200);
    const listText = await list.text();
    assert.equal(JSON.parse(listText)[0].profile.slug, 'route-test');
    assert.equal(listText.includes(owner) || listText.includes('user_id'), false);
    for (const slug of ['Bad Slug', 'ab', 7, '../x'])
      assert.equal(await (await post('/api/profile/public', { slug }, ip(1))).json(), null);
    assert.equal(
      await (await post('/api/profile/public', { slug: 'missing-slug' }, ip(1))).json(),
      null,
    );

    assert.equal(
      (await get('/api/profile/list', { Origin: 'https://foreign.invalid' })).status,
      403,
    );
    assert.equal((await get('/api/profile/list?x=1')).status, 400);
    assert.equal((await post('/api/profile/write', { draft: 'x'.repeat(140001) })).status, 413);
    assert.equal((await get('/api/profile/write')).status, 405);
    assert.equal((await post('/api/profile/list', {})).status, 404);
    const closed = await get('/api/profile/workspace', { Authorization: 'Bearer x' });
    assert.equal(closed.status, 401);
    const closedWrite = await post(
      '/api/profile/write',
      { action: 'save', revision: 0, draft: profile },
      { Authorization: 'Bearer x' },
    );
    assert.equal(closedWrite.status, 401);
    assert.equal(await db.prepare('SELECT count(*) AS n FROM sl_workspaces').first<number>('n'), 0);

    assert.equal((await get('/api/profile/list', {}, env)).status, 404);
    assert.equal((await post('/api/profile/public', { slug: 'route-test' }, {}, env)).status, 404);

    // Freeze the clock so every request lands in one fixed rate window;
    // otherwise the loop can cross a window boundary and request 61 passes.
    const realNow = Date.now;
    const frozen = realNow();
    Date.now = () => frozen;
    try {
      for (let i = 0; i < 60; i++)
        assert.equal((await get('/api/profile/list', ip(2))).status, 200);
      assert.equal((await get('/api/profile/list', ip(2))).status, 429);
      for (let i = 0; i < 120; i++)
        assert.equal((await post('/api/profile/public', { slug: 'route-test' }, ip(3))).status, 200);
      assert.equal((await post('/api/profile/public', { slug: 'route-test' }, ip(3))).status, 429);
    } finally {
      Date.now = realNow;
    }
  } finally {
    await dispose();
  }
});
test('profile conflicts keep their own 409 text; booking conflicts are unchanged', () => {
  for (const message of [
    'This profile changed in another tab. Reload before saving.',
    'That profile link is already taken. Choose another.',
  ]) {
    const e = databaseError(message);
    assert.equal(e.status, 409);
    assert.equal(e.message, message);
  }
  assert.equal(
    databaseError('Bookings changed in another tab. Refresh before trying again.').message,
    'Bookings changed or this request was already used. Refresh before trying again.',
  );
  assert.equal(databaseError('Publication must match your draft.').status, 400);
});
test('HTTP profile repository: sign-in required before any request, server errors pass through, no browser storage', async () => {
  const touched: string[] = [];
  const storage = new Proxy(
    {},
    {
      get(_t, key) {
        touched.push(String(key));
        return undefined;
      },
    },
  );
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
  try {
    const unexpected = async (): Promise<Response> => {
      throw new Error('Unexpected call');
    };
    const signedOut = createHttpProfileRepository(async () => null, unexpected);
    await assert.rejects(signedOut.load(), { message: 'Sign in to load your profile.' });
    const draft = makeupProfile('repo-test') as ProviderProfile;
    await assert.rejects(signedOut.save(draft, 0), {
      message: 'Sign in before editing a profile.',
    });
    await assert.rejects(signedOut.publish(draft, 0), {
      message: 'Sign in before editing a profile.',
    });
    await assert.rejects(signedOut.unpublish(0), { message: 'Sign in before editing a profile.' });

    const calls: { url: string; init: RequestInit }[] = [];
    const empty = createHttpProfileRepository(
      async () => 'token-fixture',
      async (url, init) => {
        calls.push({ url: String(url), init: init! });
        return Response.json(null);
      },
    );
    const w = await empty.load();
    assert.equal(w.revision, 0);
    assert.equal(w.published, null);
    assert.equal(calls[0].url, '/api/profile/workspace');
    assert.equal(calls[0].init.cache, 'no-store');
    assert.equal(calls[0].init.referrerPolicy, 'no-referrer');
    assert.equal(
      (calls[0].init.headers as Record<string, string>).Authorization,
      'Bearer token-fixture',
    );

    await empty.publish(draft, 3);
    const sent = JSON.parse(calls[1].init.body as string);
    assert.deepEqual(sent, {
      action: 'publish',
      revision: 3,
      draft,
      snapshot: publicSnapshot(draft),
    });
    await assert.rejects(empty.publish({ ...draft, slug: 'X' }, 3), /profile link/);
    assert.equal(calls.length, 2, 'client validation stops an invalid publish before the request');

    const failing = createHttpProfileRepository(
      async () => 'token-fixture',
      async () => Response.json({ error: 'Publication must match your draft.' }, { status: 400 }),
    );
    await assert.rejects(failing.save(draft, 0), { message: 'Publication must match your draft.' });
    const broken = createHttpProfileRepository(
      async () => null,
      async () => new Response('<html>', { status: 502 }),
    );
    await assert.rejects(broken.listPublic(), {
      message: 'Service Link is temporarily unavailable.',
    });
    const listed = createHttpProfileRepository(
      async () => null,
      async () =>
        Response.json([
          {
            profile: { ...draft, banner: undefined, gallery: undefined },
            publishedAt: '2026-12-01T00:00:00.000Z',
          },
        ]),
    );
    const [first] = await listed.listPublic();
    assert.equal(first.profile.banner, '');
    assert.deepEqual(first.profile.gallery, []);
    assert.equal(
      await createHttpProfileRepository(
        async () => null,
        async () => Response.json(null),
      ).getPublic('none-here'),
      null,
    );
    assert.deepEqual(touched, []);
  } finally {
    if (saved) Object.defineProperty(globalThis, 'localStorage', saved);
    else delete (globalThis as Record<string, unknown>).localStorage;
  }
});
