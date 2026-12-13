// Profile workspace on real local D1: save/publish/unpublish, revision and slug conflicts,
// media ownership checks, and the batch guard that stops media cleanup racing a save.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { d1Rpc, type D1Rpc } from '../worker/d1/rpc.ts';
import { publicSnapshot } from '../src/lib/profile.ts';
import type { ProviderProfile } from '../src/lib/types.ts';
import { localD1, seedMembers } from './d1-helper.ts';
import { makeupProfile, photographyProfile, ref, webp } from './fixtures/profiles.ts';

const DAY = 24 * 3_600_000;
let db: D1Database;
let dispose: () => Promise<void>;
let rpc: D1Rpc;
let n = 0;
const owner = () => ({ id: `profile-owner-${++n}` });
const snap = (p: Record<string, any>) => publicSnapshot(p as ProviderProfile);

before(async () => {
  ({ db, dispose } = await localD1());
  rpc = d1Rpc(db);
  // Publishing needs a live membership: owner() ids are confirmed accounts in their trial.
  await seedMembers(db, Array.from({ length: 50 }, (_, i) => `profile-owner-${i + 1}`));
});
after(() => dispose?.());

const write = (who: { id: string }, action: string, draft: unknown, revision: number, snapshot: unknown = null, r = rpc) =>
  r('sl_write_workspace', { p_draft: draft, p_snapshot: snapshot, p_revision: revision, p_action: action }, who);
const load = (who: { id: string }) => rpc('sl_profile_workspace', {}, who);
const publish = (who: { id: string }, p: Record<string, any>, revision: number) => write(who, 'publish', p, revision, snap(p));
async function media(ownerId: string, kind: string, state = 'ready', createdAt = Date.now()) {
  const id = crypto.randomUUID();
  await db
    .prepare('INSERT INTO sl_media_assets(id, owner_id, kind, object_key, bytes, state, created_at) VALUES (?1, ?2, ?3, ?4, 100, ?5, ?6)')
    .bind(id, ownerId, kind, `${ownerId}/${id}.webp`, state, createdAt)
    .run();
  return id;
}
const publicRow = (who: { id: string }) => db.prepare('SELECT slug, profile FROM sl_public_profiles WHERE user_id = ?1').bind(who.id).first<any>();

test('save creates the workspace at revision 1; a stale revision is refused without changes', async () => {
  const a = owner();
  assert.equal(await load(a), null);
  const draft = makeupProfile('save-test');
  const w = await write(a, 'save', draft, 0);
  assert.equal(w.revision, 1);
  assert.deepEqual(w.draft, draft);
  assert.equal(w.published, null);
  assert.match(w.savedAt, /^\d{4}-\d\d-\d\dT/);
  await assert.rejects(write(a, 'save', { ...draft, name: 'Changed' }, 0), {
    message: 'This profile changed in another tab. Reload before saving.',
  });
  const after = await load(a);
  assert.equal(after.revision, 1);
  assert.equal(after.draft.name, draft.name);
  await assert.rejects(write(a, 'save', draft, -1), { message: 'Invalid workspace action.' });
  await assert.rejects(write(a, 'delete', draft, 1), { message: 'Invalid workspace action.' });
  await assert.rejects(write(a, 'save', null, 1), { message: 'A profile draft is required.' });
  await assert.rejects(rpc('sl_write_workspace', { p_draft: draft, p_revision: 1, p_action: 'save' }), {
    message: 'Sign in before editing a profile.',
  });
});

test('publish stores the snapshot, public reads return it without user ids, newest first', async () => {
  const a = owner();
  const b = owner();
  const t0 = Date.now();
  const first = makeupProfile('list-first');
  const second = photographyProfile('list-second', []);
  const w = await write(a, 'publish', first, 0, snap(first), d1Rpc(db, () => t0));
  assert.equal(w.revision, 1);
  assert.deepEqual(w.published, snap(first));
  assert.equal(w.publishedAt, new Date(t0).toISOString());
  await write(b, 'publish', second, 0, snap(second), d1Rpc(db, () => t0 + 1000));
  const one = await rpc('sl_public_profile', { p_slug: 'list-first' });
  assert.deepEqual(one, { profile: snap(first), publishedAt: new Date(t0).toISOString() });
  assert.equal(await rpc('sl_public_profile', { p_slug: 'no-such-profile' }), null);
  const list = await rpc('sl_public_profiles', {});
  const slugs = list.map((l: any) => l.profile.slug);
  assert.ok(slugs.indexOf('list-second') < slugs.indexOf('list-first'));
  assert.equal(JSON.stringify(list).includes(a.id) || JSON.stringify(one).includes(a.id), false);
});

test('publication must be valid and match the draft', async () => {
  const a = owner();
  const draft = makeupProfile('match-test');
  await assert.rejects(write(a, 'publish', draft, 0, { ...snap(draft), slug: 'Bad Slug' }), {
    message: 'Complete the required public profile fields.',
  });
  await assert.rejects(write(a, 'publish', draft, 0, null), { message: 'Complete the required public profile fields.' });
  await assert.rejects(write(a, 'publish', draft, 0, { ...snap(draft), accent: 'forest' }), {
    message: 'Publication must match your draft.',
  });
  // Trimmed text and hidden WhatsApp may differ; key order does not matter.
  const reordered = Object.fromEntries(Object.entries(snap({ ...draft, name: '  Kak  ' })).reverse());
  const w = await write(a, 'publish', { ...draft, name: '  Kak  ' }, 0, reordered);
  assert.equal(w.published.name, 'Kak');
});

test('a slug taken by another owner is refused; changing your own slug works', async () => {
  const a = owner();
  const b = owner();
  await publish(a, makeupProfile('taken-slug'), 0);
  await assert.rejects(publish(b, makeupProfile('taken-slug'), 0), {
    message: 'That profile link is already taken. Choose another.',
  });
  assert.equal(await load(b), null, 'the refused batch left no workspace');
  const w = await publish(a, makeupProfile('renamed-slug'), 1);
  assert.equal(w.revision, 2);
  assert.equal((await publicRow(a)).slug, 'renamed-slug');
  assert.equal(await rpc('sl_public_profile', { p_slug: 'taken-slug' }), null);
  await publish(b, makeupProfile('taken-slug'), 0);
});

test('unpublish removes the public row and keeps the draft; without a workspace it changes nothing', async () => {
  const a = owner();
  const draft = makeupProfile('unpublish-test');
  await publish(a, draft, 0);
  const w = await write(a, 'unpublish', null, 1);
  assert.equal(w.revision, 2);
  assert.equal(w.published, null);
  assert.deepEqual(w.draft, draft);
  assert.equal(await publicRow(a), null);
  const none = owner();
  assert.equal(await write(none, 'unpublish', null, 0), null);
  assert.equal(await load(none), null);
});

test('media must be your own ready upload of the right kind', async () => {
  const a = owner();
  const other = owner();
  const photo = await media(a.id, 'portrait');
  const banner = await media(a.id, 'banner');
  const pic = await media(a.id, 'gallery');
  const foreign = await media(other.id, 'portrait');
  const foreignPic = await media(other.id, 'gallery');
  const pending = await media(a.id, 'portrait', 'pending');
  const base = makeupProfile('media-test');
  const images = 'Use your own uploaded Service Link images.';
  const gallery = 'Use your own uploaded gallery pictures.';
  const portfolio = 'Use up to 6 projects and 24 portfolio pictures.';
  let rev = (await write(a, 'save', { ...base, photo: ref(photo), banner: ref(banner), gallery: [{ id: 'g', src: ref(pic), caption: '' }] }, 0)).revision;
  assert.equal(rev, 1);
  const refused: [string, Record<string, any>][] = [
    [images, { ...base, photo: ref(foreign) }],
    [images, { ...base, photo: ref(pending) }],
    [images, { ...base, photo: ref(banner) }],
    [images, { ...base, banner: ref(photo) }],
    [images, { ...base, photo: webp(100) }],
    [images, { ...base, banner: webp(100) }],
    [images, { ...base, bio: 'x'.repeat(64001) }],
    [gallery, { ...base, gallery: [{ id: 'g', src: ref(foreignPic), caption: '' }] }],
    [gallery, { ...base, gallery: [{ id: 'g', src: ref(photo), caption: '' }] }],
    [gallery, { ...base, gallery: [{ id: 'g', src: webp(100), caption: '' }] }],
    [gallery, { ...base, gallery: [{ id: 'g', src: '', caption: '' }] }],
    [gallery, photographyProfile('media-test', [ref(foreignPic)])],
    [gallery, photographyProfile('media-test', [webp(100)])],
    [portfolio, { ...photographyProfile('media-test', [ref(pic)]), portfolio: Array.from({ length: 7 }, (_, i) => ({ id: `p${i}`, title: 'T', description: '', serviceId: '', pictures: [] })) }],
    [portfolio, { ...photographyProfile('media-test'), portfolio: [{ id: 'p', title: 'T', description: '', serviceId: '', pictures: Array.from({ length: 25 }, (_, i) => ({ id: `g${i}`, src: ref(pic), caption: '' })) }] }],
  ];
  for (const [message, draft] of refused) await assert.rejects(write(a, 'save', draft, rev), { message }, message);
  assert.equal((await load(a)).revision, 1, 'refused writes change nothing');
  const portfolioOk = photographyProfile('media-test', [ref(pic)]);
  rev = (await publish(a, portfolioOk, rev)).revision;
  assert.equal(rev, 2);
  assert.equal(JSON.parse((await publicRow(a)).profile).portfolio[0].pictures[0].src, ref(pic));
});

test('media cleanup racing a save makes the whole batch fail; referenced media is never collected', async () => {
  const a = owner();
  const photo = await media(a.id, 'portrait', 'ready', Date.now() - 30 * DAY);
  const pic = await media(a.id, 'gallery', 'ready', Date.now() - 30 * DAY);
  const unused = await media(a.id, 'gallery', 'ready', Date.now() - 30 * DAY);
  const draft = { ...photographyProfile('race-test', [ref(pic)]), photo: ref(photo) };
  await publish(a, draft, 0);
  const before = await publicRow(a);

  // A db whose next batch first lets "cleanup" mark the photo as deleting.
  const racing = new Proxy(db, {
    get(target, key) {
      if (key === 'batch')
        return async (statements: D1PreparedStatement[]) => {
          await target.prepare("UPDATE sl_media_assets SET state = 'deleting' WHERE id = ?1").bind(photo).run();
          return target.batch(statements);
        };
      const value = Reflect.get(target, key);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const changed = { ...draft, headline: 'Changed headline' };
  await assert.rejects(write(a, 'publish', changed, 1, snap(changed), d1Rpc(racing)), {
    message: 'Use your own uploaded Service Link images.',
  });
  assert.equal((await load(a)).revision, 1);
  assert.deepEqual(await publicRow(a), before);
  await db.prepare("UPDATE sl_media_assets SET state = 'ready' WHERE id = ?1").bind(photo).run();

  // Same race on a gallery picture.
  const racingPic = new Proxy(db, {
    get(target, key) {
      if (key === 'batch')
        return async (statements: D1PreparedStatement[]) => {
          await target.prepare("UPDATE sl_media_assets SET state = 'deleting' WHERE id = ?1").bind(pic).run();
          return target.batch(statements);
        };
      const value = Reflect.get(target, key);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  await assert.rejects(write(a, 'save', changed, 1, null, d1Rpc(racingPic)), { message: 'Use your own uploaded gallery pictures.' });
  assert.equal((await load(a)).revision, 1);
  await db.prepare("UPDATE sl_media_assets SET state = 'ready' WHERE id = ?1").bind(pic).run();

  // Draft-only reference also protects an asset from cleanup.
  const draftOnly = await media(a.id, 'banner', 'ready', Date.now() - 30 * DAY);
  await write(a, 'save', { ...draft, banner: ref(draftOnly) }, 1);
  const removed = await rpc('sl_media_gc', { p_owner: a.id });
  assert.deepEqual(removed.map((r: any) => r.id), [unused]);
});
