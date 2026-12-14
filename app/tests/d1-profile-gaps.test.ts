// Gap tests from the mutation check of the D1 profile port: the in-batch revision guard,
// Postgres error order, owner scoping of every write, the snapshot media check and the
// exact 64000-byte limit. Owner writes go through d1Rpc on real local D1.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { d1Rpc, type D1Rpc } from '../worker/d1/rpc.ts';
import { pgJsonBytes } from '../worker/d1/profile.ts';
import { publicSnapshot } from '../src/lib/profile.ts';
import type { ProviderProfile } from '../src/lib/types.ts';
import { localD1, seedMembers } from './d1-helper.ts';
import { makeupProfile, ref } from './fixtures/profiles.ts';

const IMAGES = 'Use your own uploaded Service Link images.';
const REVISION = 'This profile changed in another tab. Reload before saving.';
let db: D1Database;
let dispose: () => Promise<void>;
let rpc: D1Rpc;
let n = 0;
const owner = () => ({ id: `gap-owner-${++n}` });
const snap = (p: Record<string, any>) => publicSnapshot(p as ProviderProfile);

before(async () => {
  ({ db, dispose } = await localD1());
  rpc = d1Rpc(db);
  // Publishing needs a live membership: owner() ids are confirmed accounts in their trial.
  await seedMembers(db, Array.from({ length: 50 }, (_, i) => `gap-owner-${i + 1}`));
});
after(() => dispose?.());

const write = (who: { id: string }, action: string, draft: unknown, revision: number, snapshot: unknown = null, r = rpc) =>
  r('sl_write_workspace', { p_draft: draft, p_snapshot: snapshot, p_revision: revision, p_action: action }, who);
const load = (who: { id: string }) => rpc('sl_profile_workspace', {}, who);
const publicRow = (who: { id: string }) =>
  db.prepare('SELECT slug, profile FROM sl_public_profiles WHERE user_id = ?1').bind(who.id).first<any>();
async function media(ownerId: string, kind: string, state = 'ready') {
  const id = crypto.randomUUID();
  await db
    .prepare('INSERT INTO sl_media_assets(id, owner_id, kind, object_key, bytes, state, created_at) VALUES (?1, ?2, ?3, ?4, 100, ?5, ?6)')
    .bind(id, ownerId, kind, `${ownerId}/${id}.webp`, state, Date.now())
    .run();
  return id;
}
/** A db whose next batch first runs `sql` (another tab or a cleanup landing between read and write). */
const racing = (sql: string, ...args: unknown[]) =>
  d1Rpc(
    new Proxy(db, {
      get(target, key) {
        if (key === 'batch')
          return async (statements: D1PreparedStatement[]) => {
            await target.prepare(sql).bind(...args).run();
            return target.batch(statements);
          };
        const value = Reflect.get(target, key);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    }),
  );

test('a save racing another tab is refused by the in-batch revision guard, scoped to the owner', async () => {
  const a = owner();
  const b = owner();
  const draft = makeupProfile('race-rev-a');
  await write(a, 'save', draft, 0);
  // Another owner sits at the same revision the racing save expects.
  await write(b, 'save', makeupProfile('race-rev-b'), 0);
  const tab = racing('UPDATE sl_workspaces SET revision = revision + 1 WHERE user_id = ?1', a.id);
  await assert.rejects(write(a, 'save', { ...draft, name: 'Lost update' }, 1, null, tab), { message: REVISION });
  const w = await load(a);
  assert.equal(w.revision, 2, 'only the other tab moved the revision');
  assert.equal(w.draft.name, draft.name);
});

test('errors come in Postgres order: revision before publication, draft media before revision', async () => {
  const a = owner();
  const draft = makeupProfile('order-test');
  await write(a, 'save', draft, 0);
  await assert.rejects(write(a, 'publish', draft, 0, null), { message: REVISION });
  await assert.rejects(write(a, 'publish', draft, 0, { ...snap(draft), slug: 'Bad Slug' }), { message: REVISION });

  const other = owner();
  const foreign = await media(other.id, 'portrait');
  const pending = await media(a.id, 'portrait', 'pending');
  for (const photo of [foreign, pending])
    await assert.rejects(write(a, 'save', { ...draft, photo: ref(photo) }, 0), { message: IMAGES });
  assert.equal((await load(a)).revision, 1);
});

test('the in-batch media guard checks owner and kind, not only state', async () => {
  const a = owner();
  const other = owner();
  const photo = await media(a.id, 'portrait');
  const draft = { ...makeupProfile('guard-scope'), photo: ref(photo) };
  await write(a, 'save', draft, 0);
  const changed = { ...draft, headline: 'Changed' };
  await assert.rejects(
    write(a, 'save', changed, 1, null, racing('UPDATE sl_media_assets SET owner_id = ?2 WHERE id = ?1', photo, other.id)),
    { message: IMAGES },
  );
  await db.prepare('UPDATE sl_media_assets SET owner_id = ?2 WHERE id = ?1').bind(photo, a.id).run();
  await assert.rejects(
    write(a, 'save', changed, 1, null, racing("UPDATE sl_media_assets SET kind = 'banner' WHERE id = ?1", photo)),
    { message: IMAGES },
  );
  await db.prepare("UPDATE sl_media_assets SET kind = 'portrait' WHERE id = ?1").bind(photo).run();
  const w = await load(a);
  assert.equal(w.revision, 1);
  assert.equal(w.draft.headline, draft.headline);
});

test("one owner's save and unpublish never touch another owner's workspace or public profile", async () => {
  const a = owner();
  const b = owner();
  const aDraft = makeupProfile('scope-a');
  const bDraft = makeupProfile('scope-b');
  await write(a, 'publish', aDraft, 0, snap(aDraft));
  await write(b, 'publish', bDraft, 0, snap(bDraft));
  const bBefore = await load(b);
  const bPublic = await publicRow(b);

  await write(a, 'save', { ...aDraft, headline: 'Only A changed' }, 1);
  await write(a, 'unpublish', null, 2);
  assert.equal(await publicRow(a), null);
  assert.deepEqual(await load(b), bBefore);
  assert.deepEqual(await publicRow(b), bPublic);
  assert.equal((await rpc('sl_public_profile', { p_slug: 'scope-b' })).profile.slug, 'scope-b');
});

test('the published snapshot gets its own media check: over 64000 bytes is refused', async () => {
  const a = owner();
  const draft = makeupProfile('snapshot-size');
  // Bio is not compared between draft and snapshot, and sl_valid_profile limits trimmed length only.
  const snapshot = { ...snap(draft), bio: ' '.repeat(70000) + 'x' };
  await assert.rejects(write(a, 'publish', draft, 0, snapshot), { message: IMAGES });
  assert.equal(await load(a), null);
  assert.equal(await publicRow(a), null);
});

test('the 64000-byte limit is exact (octet_length(jsonb::text) > 64000)', async () => {
  const a = owner();
  const base = makeupProfile('size-limit');
  const padding = 64000 - pgJsonBytes({ ...base, bio: '' });
  const atLimit = { ...base, bio: 'x'.repeat(padding) };
  assert.equal(pgJsonBytes(atLimit), 64000);
  assert.equal((await write(a, 'save', atLimit, 0)).revision, 1);
  await assert.rejects(write(a, 'save', { ...base, bio: 'x'.repeat(padding + 1) }, 1), { message: IMAGES });
  assert.equal((await load(a)).revision, 1);
});
