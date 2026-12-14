// Privacy probe: draft-only text and owner ids never reach the public profile routes.
// Owner writes go through d1Rpc on real local D1 directly (no sign-in needed for the probe);
// public reads go through the Worker's /api/profile/public and /api/profile/list.
import test from 'node:test';
import assert from 'node:assert/strict';
import { handle, type Env } from '../worker/index.ts';
import { d1Rpc } from '../worker/d1/rpc.ts';
import { publicSnapshot } from '../src/lib/profile.ts';
import type { ProviderProfile } from '../src/lib/types.ts';
import { localD1, seedMembers } from './d1-helper.ts';
import { makeupProfile } from './fixtures/profiles.ts';

const origin = 'https://sl.example.invalid';
const env = {
  SL_ENVIRONMENT: 'staging',
  SL_APP_ORIGIN: origin,
  SL_BACKEND: 'd1',
  SL_PROJECT_REF: '',
  SUPABASE_URL: '',
  SUPABASE_PUBLISHABLE_KEY: '',
  SUPABASE_SECRET_KEY: '',
  SL_TOKEN_SECRET: 'test-only-'.repeat(8),
  SL_RATE_SECRET: 'rate-test-'.repeat(8),
  SL_BOOKINGS_ENABLED: 'false',
  SL_MEDIA_ENABLED: 'false',
  ASSETS: { fetch: async () => new Response('fixture') },
} as unknown as Env;
const noFetch = async (): Promise<Response> => {
  throw new Error('Unexpected upstream request');
};

test('draft-only text and owner ids never appear in public profile responses', async () => {
  const { db, dispose } = await localD1();
  try {
    const env1 = { ...env, DB: db } as Env;
    const rpc = d1Rpc(db);
    const ownerId = crypto.randomUUID();
    const owner = { id: ownerId };
    await seedMembers(db, [ownerId]); // publishing needs a live membership
    const marker = `PRIVACY-PROBE-${crypto.randomUUID()}`;
    const slug = 'privacy-probe';
    const write = (action: string, draft: unknown, revision: number, snapshot: unknown = null) =>
      rpc('sl_write_workspace', { p_draft: draft, p_snapshot: snapshot, p_revision: revision, p_action: action }, owner);

    // Hidden WhatsApp is draft-only from the first publish.
    const draft = { ...makeupProfile(slug), showWhatsapp: false, whatsapp: '' } as Record<string, any>;
    await write('publish', draft, 0, publicSnapshot(draft as ProviderProfile));
    // After publishing, put the marker in draft-only text and save without publishing.
    const changed = {
      ...draft,
      headline: `Draft headline ${marker}`,
      bio: `Draft bio ${marker}`,
      services: [{ ...draft.services[0], description: marker }, draft.services[1]],
    };
    const saved = await write('save', changed, 1);
    assert.equal(saved.revision, 2);
    assert.ok(JSON.stringify(saved).includes(marker), 'the owner still sees the draft');
    assert.equal(JSON.stringify(saved).includes(ownerId), false, 'the owner workspace never echoes user ids');

    const call = (path: string, body?: unknown) =>
      handle(
        new Request(origin + path, {
          method: body === undefined ? 'GET' : 'POST',
          headers: { Origin: origin, 'CF-Connecting-IP': '198.51.100.77', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }),
        env1,
        noFetch,
      );
    const one = await call('/api/profile/public', { slug });
    const list = await call('/api/profile/list');
    assert.equal(one.status, 200);
    assert.equal(list.status, 200);
    const oneText = await one.text();
    const listText = await list.text();
    assert.equal(JSON.parse(oneText).profile.headline, draft.headline, 'public keeps the published text');
    assert.equal(JSON.parse(listText).length, 1);
    for (const [route, text] of [
      ['/api/profile/public', oneText],
      ['/api/profile/list', listText],
    ]) {
      assert.equal(text.includes(marker), false, `${route} leaked draft-only text`);
      assert.equal(text.includes(ownerId), false, `${route} leaked the owner id`);
      assert.equal(/user_?id|owner/i.test(text), false, `${route} exposes an owner field`);
    }

    // Unpublish: the public routes return nothing, the draft (with the marker) is kept.
    const w = await write('unpublish', null, 2);
    assert.ok(JSON.stringify(w.draft).includes(marker));
    assert.equal(await (await call('/api/profile/public', { slug })).json(), null);
    const after = await (await call('/api/profile/list')).text();
    assert.equal(after, '[]');
  } finally {
    await dispose();
  }
});
