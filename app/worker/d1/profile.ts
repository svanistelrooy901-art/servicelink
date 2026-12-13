// D1 port of the provider profile workspace: public.sl_valid_profile,
// sl_private.check_profile_media and public.sl_write_workspace (latest definitions in
// supabase/migrations 20261119120000_sl_photography_portfolio.sql and
// 20261025081126_sl_provider_foundation.sql), plus the profile reads PostgREST served.
//
// Postgres ran the write in one transaction with media checks in row triggers. Here the
// checks run first against a fresh read, then the write is one D1 batch that re-checks
// the revision and media ownership with sl_guard rows, so a concurrent save or a media
// cleanup that lands in between makes the whole batch roll back.
import { guard, run } from './slots.ts';
import { profilePictures, RpcError } from './rpc.ts';
import { assertCanTakeNewWork } from './membership.ts';

type Row = Record<string, any>;
export type Geography = Map<string, Set<string>>;

const fail = (message: string): never => {
  throw new RpcError(message);
};
const json = (value: unknown) => JSON.stringify(value);
const parse = (value: unknown) => (typeof value === 'string' ? JSON.parse(value) : null);
const iso = (ms: number | null | undefined) => (ms === null || ms === undefined ? null : new Date(ms).toISOString());
const isObject = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v);
const has = (v: Row, key: string) => Object.prototype.hasOwnProperty.call(v, key);
const exactKeys = (v: Row, keys: string[]) => Object.keys(v).length === keys.length && keys.every((k) => has(v, k));
/** Postgres length(): characters (code points), not UTF-16 units. */
const len = (s: string) => [...s].length;
/** Postgres trim(text): spaces only. */
const trim = (s: string) => s.replace(/^ +| +$/g, '');
const between = (n: number, min: number, max: number) => n >= min && n <= max;
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
/** Every element is an object whose `key` is a string, and those strings are unique. */
const uniqueIds = (list: unknown[], key = 'id') =>
  list.every((x) => isObject(x) && typeof x[key] === 'string') && new Set(list.map((x) => (x as Row)[key])).size === list.length;

const utf8 = new TextEncoder();
/** octet_length(jsonb::text): Postgres prints jsonb with ", " and ": " separators. */
export function pgJsonBytes(v: unknown): number {
  if (Array.isArray(v)) return v.length ? 2 + 2 * (v.length - 1) + v.reduce((n: number, x) => n + pgJsonBytes(x), 0) : 2;
  if (isObject(v)) {
    const entries = Object.entries(v);
    if (!entries.length) return 2;
    return 2 + 2 * (entries.length - 1) + entries.reduce((n, [k, x]) => n + utf8.encode(json(k)).length + 2 + pgJsonBytes(x), 0);
  }
  return utf8.encode(json(v) ?? 'null').length;
}

const mediaRef = /^\/api\/media\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})[.]webp$/;
const dataWebp = /^data:image\/webp;base64,[A-Za-z0-9+/=]+$/;
/** public.sl_valid_image_ref. */
export function validImageRef(value: string, limit: number) {
  return value === '' || (dataWebp.test(value) && len(value) <= limit) || mediaRef.test(value);
}

const profileKeys = ['social', 'gallery', 'portfolio', 'banner', 'bannerPosition', 'name', 'slug', 'headline', 'category', 'bio', 'base', 'experienceYears', 'languages', 'whatsapp', 'showWhatsapp', 'photo', 'accent', 'coverage', 'services'];
const requiredKeys = profileKeys.slice(5);
const stringKeys = ['name', 'slug', 'headline', 'category', 'bio', 'base', 'languages', 'whatsapp', 'photo', 'accent'];
const pictureKeys = ['id', 'src', 'caption'];
const serviceKeys = ['id', 'name', 'description', 'price', 'priceBasis', 'durationMinutes', 'delivery'];
const projectKeys = ['id', 'title', 'description', 'serviceId', 'pictures'];
// Postgres [[:space:]] under a glibc UTF-8 locale (C.UTF-8, checked on PGlite): ASCII
// whitespace, U+0085 and the Unicode spaces below; unlike JS \s it excludes U+00A0,
// U+1680, U+2007, U+202F and U+FEFF. The `s` flag lets `.` match every character, as
// Postgres `.` does; no `u` flag, so `i` folds ASCII letters only, as `~*` does here.
const socialBad = /[\t\n\v\f\r \u0085\u2000-\u2006\u2008-\u200a\u2028\u2029\u205f\u3000\\<>]/;
const socialHosts: Record<string, RegExp> = {
  facebook: /^https:\/\/((www[.]|m[.])?facebook[.]com|(www[.])?fb[.]com)([/?#].*)?$/is,
  instagram: /^https:\/\/(www[.])?instagram[.]com([/?#].*)?$/is,
  threads: /^https:\/\/(www[.])?threads[.](com|net)([/?#].*)?$/is,
};

function validPicture(g: unknown) {
  if (!isObject(g) || !exactKeys(g, pictureKeys) || pictureKeys.some((k) => typeof g[k] !== 'string')) return false;
  return between(len(g.id), 1, 80) && len(g.caption) <= 140 && len(g.src) <= 120000 && validImageRef(g.src, 120000) && g.src !== '';
}

function checkProfile(p: unknown, geography: Geography): boolean {
  if (!isObject(p) || pgJsonBytes(p) > 1500000) return false;
  if (Object.keys(p).some((k) => !profileKeys.includes(k)) || !requiredKeys.every((k) => has(p, k))) return false;
  if (stringKeys.some((k) => typeof p[k] !== 'string')) return false;
  if (!between(len(trim(p.name)), 1, 80) || !between(len(p.slug), 3, 60) || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(p.slug)) return false;
  if (!between(len(trim(p.headline)), 1, 120) || !between(len(trim(p.bio)), 1, 1500) || len(p.base) > 100 || len(p.languages) > 120)
    return false;
  if (!['nanny', 'confinement', 'tutor', 'makeup', 'cleaning', 'photography'].includes(p.category) || !['forest', 'plum', 'ocean'].includes(p.accent))
    return false;
  if (!num(p.experienceYears) || !between(p.experienceYears, 0, 70) || !Number.isInteger(p.experienceYears)) return false;
  if (typeof p.showWhatsapp !== 'boolean') return false;
  if (p.showWhatsapp ? !/^601[0-9]{8,9}$/.test(p.whatsapp) : p.whatsapp !== '') return false;
  if (!validImageRef(p.photo, 180000)) return false;
  if (has(p, 'banner') && (typeof p.banner !== 'string' || !validImageRef(p.banner, 220000))) return false;
  if (has(p, 'bannerPosition') && (!num(p.bannerPosition) || !between(p.bannerPosition, 0, 100) || !Number.isInteger(p.bannerPosition)))
    return false;
  if (has(p, 'social')) {
    const s = p.social;
    if (!isObject(s) || !exactKeys(s, Object.keys(socialHosts))) return false;
    for (const [platform, host] of Object.entries(socialHosts)) {
      const url = s[platform];
      if (typeof url !== 'string' || len(url) > 500 || socialBad.test(url)) return false;
      if (url !== '' && !host.test(url)) return false;
    }
  }
  if (has(p, 'gallery')) {
    if (!Array.isArray(p.gallery) || p.gallery.length > 8 || !uniqueIds(p.gallery)) return false;
    if (!p.gallery.every(validPicture)) return false;
  }
  if (!Array.isArray(p.coverage) || !Array.isArray(p.services)) return false;
  if (!between(p.coverage.length, 1, 16) || !between(p.services.length, 1, 20)) return false;
  if (!uniqueIds(p.coverage, 'stateId')) return false;
  for (const c of p.coverage) {
    if (!exactKeys(c, ['stateId', 'wholeState', 'subdivisionIds'])) return false;
    if (typeof c.wholeState !== 'boolean' || !Array.isArray(c.subdivisionIds)) return false;
    const known = geography.get(c.stateId);
    if (!known) return false;
    const ids: unknown[] = c.subdivisionIds;
    if (c.wholeState) {
      if (ids.length) return false;
    } else if (!ids.length || new Set(ids).size !== ids.length || !ids.every((id) => typeof id === 'string' && known.has(id))) return false;
  }
  if (!uniqueIds(p.services)) return false;
  for (const s of p.services) {
    if (!exactKeys(s, serviceKeys)) return false;
    if (!between(len(s.id), 1, 80) || typeof s.name !== 'string' || !between(len(trim(s.name)), 1, 100)) return false;
    if (typeof s.description !== 'string' || len(s.description) > 600) return false;
    if (typeof s.priceBasis !== 'string' || typeof s.delivery !== 'string') return false;
    if (!['hour', 'session', 'day', 'package', 'quote'].includes(s.priceBasis) || !['in-person', 'online', 'both'].includes(s.delivery)) return false;
    if (s.price === null) {
      if (s.priceBasis !== 'quote') return false;
    } else if (!num(s.price) || !between(s.price, 0, 100000)) return false;
    if (s.durationMinutes !== null && (!num(s.durationMinutes) || !between(s.durationMinutes, 15, 43200) || !Number.isInteger(s.durationMinutes)))
      return false;
  }
  if (has(p, 'portfolio')) {
    if (!Array.isArray(p.portfolio) || p.portfolio.length > 6 || (has(p, 'gallery') && p.gallery.length !== 0)) return false;
    if (!uniqueIds(p.portfolio)) return false;
    let total = 0;
    for (const project of p.portfolio) {
      if (!exactKeys(project, projectKeys) || ['id', 'title', 'description', 'serviceId'].some((k) => typeof project[k] !== 'string')) return false;
      if (!between(len(project.id), 1, 80) || !between(len(trim(project.title)), 1, 100) || len(project.title) > 100 || len(project.description) > 600)
        return false;
      if (project.serviceId !== '' && !p.services.some((svc: Row) => svc.id === project.serviceId)) return false;
      if (!Array.isArray(project.pictures)) return false;
      total += project.pictures.length;
      if (total > 24 || !uniqueIds(project.pictures) || !project.pictures.every(validPicture)) return false;
    }
  }
  return true;
}

/** public.sl_valid_profile. `geography` maps each sl_geography state id to its subdivision ids. */
export function validProfile(p: unknown, geography: Geography): boolean {
  try {
    return checkProfile(p, geography);
  } catch {
    return false;
  }
}

export async function loadGeography(db: D1Database): Promise<Geography> {
  const { results } = await db.prepare('SELECT id, subdivisions FROM sl_geography').all<Row>();
  return new Map(results.map((r) => [r.id as string, new Set<string>((parse(r.subdivisions) as Row[]).map((d) => d.id))]));
}

export const IMAGES = 'Use your own uploaded Service Link images.';
export const PORTFOLIO = 'Use up to 6 projects and 24 portfolio pictures.';
export const GALLERY = 'Use your own uploaded gallery pictures.';
type Kind = 'portrait' | 'banner' | 'gallery';
type Owns = (ref: string, kind: Kind) => boolean;

/**
 * sl_private.check_profile_media, in its order and with its messages. `owns` says whether
 * a media reference is a ready upload of the writer with that kind; without it only the
 * shape is checked. Postgres raised a generic error for a gallery or project `pictures`
 * value that is not an array; this returns the gallery message instead.
 */
export function profileMediaProblem(p: Row, owns: Owns = () => true): string | null {
  const owned = (ref: unknown, kind: Kind) => {
    const value = ref ?? '';
    return value === '' || (typeof value === 'string' && mediaRef.test(value) && owns(value, kind));
  };
  if (pgJsonBytes(p) > 64000 || !owned(p.photo, 'portrait') || !owned(p.banner, 'banner')) return IMAGES;
  const projects = p.portfolio ?? [];
  const arrays =
    (p.gallery === undefined || Array.isArray(p.gallery)) &&
    (!Array.isArray(projects) || projects.every((x: unknown) => !isObject(x) || x.pictures === undefined || Array.isArray(x.pictures)));
  if (has(p, 'portfolio') && (!Array.isArray(p.portfolio) || p.portfolio.length > 6 || (arrays && profilePictures(p).length > 24)))
    return PORTFOLIO;
  if (!arrays) return GALLERY;
  for (const g of profilePictures(p)) {
    const src = isObject(g) ? g.src : undefined;
    if (src === undefined || src === null || src === '' || !owned(src, 'gallery')) return GALLERY;
  }
  return null;
}

/** Media ids a profile references, by the kind each place requires. */
function mediaUses(p: Row) {
  const images: { id: string; kind: Kind }[] = [];
  const gallery: string[] = [];
  const id = (ref: unknown) => (typeof ref === 'string' ? mediaRef.exec(ref)?.[1] : undefined);
  const photo = id(p.photo);
  const banner = id(p.banner);
  if (photo) images.push({ id: photo, kind: 'portrait' });
  if (banner) images.push({ id: banner, kind: 'banner' });
  for (const g of profilePictures(p)) {
    const ref = id(isObject(g) ? g.src : undefined);
    if (ref) gallery.push(ref);
  }
  return { images, gallery };
}

const ignoredOnPublish = ['name', 'headline', 'bio', 'base', 'languages', 'whatsapp', 'services'];
/** jsonb equality: deep, object key order ignored, array order kept. */
function sameJson(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) || Array.isArray(b))
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => sameJson(x, b[i]));
  if (isObject(a) || isObject(b)) {
    if (!isObject(a) || !isObject(b)) return false;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((k) => has(b, k) && sameJson(a[k], b[k]));
  }
  return a === b;
}
const without = (p: Row, keys: string[]) => Object.fromEntries(Object.entries(p).filter(([k]) => !keys.includes(k)));

export interface WorkspaceWrite {
  draft: unknown;
  snapshot: unknown;
  revision: unknown;
  action: unknown;
}

/** public.sl_write_workspace. Returns the workspace after the write (null if none exists). */
export async function writeWorkspace(db: D1Database, ownerId: string, w: WorkspaceWrite, now: number) {
  const { action, revision } = w;
  if (!['save', 'publish', 'unpublish'].includes(action as string) || typeof revision !== 'number' || !Number.isInteger(revision) || revision < 0)
    fail('Invalid workspace action.');
  if (action !== 'unpublish' && !isObject(w.draft)) fail('A profile draft is required.');
  // Publishing is new work: refused once the membership is past its grace period.
  // Saving a draft and unpublishing stay open.
  if (action === 'publish') await assertCanTakeNewWork(db, ownerId, now);
  const current = await db.prepare('SELECT revision FROM sl_workspaces WHERE user_id = ?1').bind(ownerId).first<number>('revision');
  if (action === 'unpublish' && current === null) return null;
  const publish = action === 'publish';
  // Unpublish keeps the stored draft, so only the profiles being written are checked.
  const draft = action === 'unpublish' ? null : (w.draft as Row);
  const snapshot = publish && isObject(w.snapshot) ? w.snapshot : null;

  const uses = [draft, snapshot].filter((p): p is Row => !!p).map(mediaUses);
  const ids = [...new Set(uses.flatMap((u) => [...u.images.map((i) => i.id), ...u.gallery]))];
  const ready = new Set<string>();
  if (ids.length) {
    const { results } = await db
      .prepare("SELECT id, kind FROM sl_media_assets WHERE owner_id = ?1 AND state = 'ready' AND id IN (SELECT value FROM json_each(?2))")
      .bind(ownerId, json(ids))
      .all<Row>();
    for (const r of results) ready.add(`${r.id}/${r.kind}`);
  }
  const owns: Owns = (ref, kind) => ready.has(`${mediaRef.exec(ref)![1]}/${kind}`);

  // Postgres order: draft media (insert trigger), revision, publication checks, snapshot media.
  const draftProblem = draft && profileMediaProblem(draft, owns);
  if (draftProblem) fail(draftProblem);
  if ((current ?? 0) !== revision) fail('This profile changed in another tab. Reload before saving.');
  if (publish) {
    if (!snapshot || !validProfile(snapshot, await loadGeography(db))) fail('Complete the required public profile fields.');
    if (!sameJson(without(draft!, ignoredOnPublish), without(snapshot!, ignoredOnPublish))) fail('Publication must match your draft.');
    const snapshotProblem = profileMediaProblem(snapshot!, owns);
    if (snapshotProblem) fail(snapshotProblem);
  }

  // Re-checked inside the batch so a media cleanup between the read and the write aborts it.
  const images = uses.flatMap((u) => u.images);
  const gallery = [...new Set(uses.flatMap((u) => u.gallery))];
  const missing = (list: string) =>
    `EXISTS (SELECT 1 FROM json_each(${list}) r WHERE NOT EXISTS (SELECT 1 FROM sl_media_assets a WHERE a.id = json_extract(r.value, '$.id')
       AND a.kind = json_extract(r.value, '$.kind') AND a.owner_id = ?2 AND a.state = 'ready'))`;
  const statements: D1PreparedStatement[] = [];
  if (draft)
    statements.push(
      db.prepare('INSERT INTO sl_workspaces(user_id, draft, revision, saved_at) VALUES (?1, ?2, 0, ?3) ON CONFLICT(user_id) DO NOTHING').bind(ownerId, json(draft), now),
    );
  statements.push(guard(db, 'profile_revision', 'NOT EXISTS (SELECT 1 FROM sl_workspaces WHERE user_id = ?1 AND revision = ?2)', ownerId, revision));
  if (images.length) statements.push(guard(db, 'own_images', missing('?1'), json(images), ownerId));
  if (gallery.length) statements.push(guard(db, 'own_gallery', missing('?1'), json(gallery.map((id) => ({ id, kind: 'gallery' }))), ownerId));
  if (publish)
    statements.push(
      db
        .prepare(
          `INSERT INTO sl_public_profiles(user_id, slug, profile, published_at) VALUES (?1, ?2, ?3, ?4)
           ON CONFLICT(user_id) DO UPDATE SET slug = excluded.slug, profile = excluded.profile, published_at = excluded.published_at`,
        )
        .bind(ownerId, snapshot!.slug, json(snapshot), now),
    );
  if (action === 'unpublish') statements.push(db.prepare('DELETE FROM sl_public_profiles WHERE user_id = ?1').bind(ownerId));
  statements.push(
    draft
      ? db.prepare('UPDATE sl_workspaces SET draft = ?2, revision = revision + 1, saved_at = ?3 WHERE user_id = ?1').bind(ownerId, json(draft), now)
      : db.prepare('UPDATE sl_workspaces SET revision = revision + 1, saved_at = ?2 WHERE user_id = ?1').bind(ownerId, now),
  );
  try {
    await run(db, statements);
  } catch (error) {
    const text = error instanceof Error ? `${error.message} ${String(error.cause ?? '')}` : '';
    if (/UNIQUE constraint failed: sl_public_profiles\.slug/.test(text)) fail('That profile link is already taken. Choose another.');
    throw error;
  }
  return loadWorkspace(db, ownerId);
}

/** The owner's draft, publication and revision, or null before the first save. Never returns user ids. */
export async function loadWorkspace(db: D1Database, ownerId: string) {
  const row = await db
    .prepare(
      'SELECT w.draft, w.revision, w.saved_at, p.profile, p.published_at FROM sl_workspaces w LEFT JOIN sl_public_profiles p ON p.user_id = w.user_id WHERE w.user_id = ?1',
    )
    .bind(ownerId)
    .first<Row>();
  if (!row) return null;
  return {
    draft: parse(row.draft),
    published: row.profile === null ? null : parse(row.profile),
    revision: row.revision as number,
    savedAt: iso(row.saved_at),
    publishedAt: iso(row.published_at),
  };
}

export const publicProfileStatement = (db: D1Database, slug: string) =>
  db.prepare('SELECT profile, published_at FROM sl_public_profiles WHERE slug = ?1').bind(slug);
export const publicProfileRow = (row: Row | null | undefined) =>
  row ? { profile: parse(row.profile), publishedAt: iso(row.published_at) } : null;

export async function publicProfile(db: D1Database, slug: unknown) {
  if (typeof slug !== 'string') return null;
  return publicProfileRow(await publicProfileStatement(db, slug).first<Row>());
}

export const listPublicStatement = (db: D1Database) =>
  db.prepare('SELECT profile, published_at FROM sl_public_profiles ORDER BY published_at DESC LIMIT 100');
export const listPublicRows = (rows: Row[]) =>
  rows.map((r) => ({ profile: parse(r.profile), publishedAt: iso(r.published_at) }));

export async function listPublic(db: D1Database) {
  const { results } = await listPublicStatement(db).all<Row>();
  return listPublicRows(results);
}
