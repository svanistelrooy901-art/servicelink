// HTTP profile repository gaps: failed reads never fall back to browser storage, and
// publish sends the trimmed public snapshot, not the raw draft.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHttpProfileRepository } from '../src/lib/httpProfileRepository.ts';
import { publicSnapshot } from '../src/lib/profile.ts';
import type { ProviderProfile } from '../src/lib/types.ts';
import { makeupProfile } from './fixtures/profiles.ts';

test('failed workspace and public reads throw; browser storage is never read', async () => {
  const touched: string[] = [];
  const storage = new Proxy(
    {},
    {
      get(_t, key) {
        touched.push(String(key));
        return () => JSON.stringify({ fallback: true });
      },
    },
  );
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
  try {
    const down = createHttpProfileRepository(
      async () => 'token-fixture',
      async () => Response.json({ error: 'Service Link is temporarily unavailable.' }, { status: 503 }),
    );
    await assert.rejects(down.load(), { message: 'Service Link is temporarily unavailable.' });
    await assert.rejects(down.getPublic('some-slug'), { message: 'Service Link is temporarily unavailable.' });
    await assert.rejects(down.listPublic(), { message: 'Service Link is temporarily unavailable.' });
    const offline = createHttpProfileRepository(
      async () => 'token-fixture',
      async () => {
        throw new TypeError('Failed to fetch');
      },
    );
    await assert.rejects(offline.load(), /Failed to fetch/);
    await assert.rejects(offline.getPublic('some-slug'), /Failed to fetch/);
    assert.deepEqual(touched, []);
  } finally {
    if (saved) Object.defineProperty(globalThis, 'localStorage', saved);
    else delete (globalThis as Record<string, unknown>).localStorage;
  }
});

test('publish sends the public snapshot (trimmed, WhatsApp hidden), not the raw draft', async () => {
  const bodies: any[] = [];
  const repo = createHttpProfileRepository(
    async () => 'token-fixture',
    async (_url, init) => {
      bodies.push(JSON.parse(init!.body as string));
      return Response.json(null);
    },
  );
  const draft = {
    ...makeupProfile('snapshot-shape'),
    name: '  Kak Solek  ',
    headline: 'Bridal makeup  ',
    showWhatsapp: false,
    whatsapp: '',
  } as ProviderProfile;
  await repo.publish(draft, 4);
  assert.deepEqual(bodies[0].draft, draft);
  assert.deepEqual(bodies[0].snapshot, publicSnapshot(draft));
  assert.equal(bodies[0].snapshot.name, 'Kak Solek');
  assert.notDeepEqual(bodies[0].snapshot, bodies[0].draft);
  await repo.save(draft, 5);
  assert.equal(bodies[1].snapshot, null);
  await repo.unpublish(6);
  assert.deepEqual(bodies[2], { action: 'unpublish', revision: 6, draft: null, snapshot: null });
});
