// The D1 port of sl_valid_profile must answer exactly like the Postgres function.
// Runs the same fixtures through public.sl_valid_profile (all Supabase migrations on
// PGlite, as in cloud-api.test.ts) and through the TypeScript validProfile.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist';
import { pgJsonBytes, validProfile, type Geography } from '../worker/d1/profile.ts';
import { geography as malaysia } from '../src/lib/geography.ts';
import { makeupProfile, photographyProfile, variants } from './fixtures/profiles.ts';

test('validProfile matches Postgres sl_valid_profile on valid and broken profiles', async () => {
  const db = new PGlite({ extensions: { btree_gist } });
  try {
    await db.exec(
      `create role anon;create role authenticated;create role service_role;create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;grant usage on schema auth,public to anon,authenticated,service_role;grant execute on function auth.uid() to anon,authenticated,service_role;`,
    );
    const root = new URL('../../supabase/migrations/', import.meta.url);
    for (const file of (await readdir(root)).filter((f) => f.endsWith('.sql')).sort())
      await db.exec(await readFile(new URL(file, root), 'utf8'));
    const { rows } = await db.query<{ id: string; subdivisions: { id: string }[] }>('select id, subdivisions from sl_geography');
    const geo: Geography = new Map(rows.map((r) => [r.id, new Set(r.subdivisions.map((d) => d.id))]));
    assert.equal(geo.size, malaysia.length);

    const postgres = async (p: unknown) =>
      (await db.query<{ v: boolean }>('select public.sl_valid_profile($1::jsonb) as v', [JSON.stringify(p)])).rows[0].v;
    const cases: [string, unknown][] = [
      ['valid makeup', makeupProfile()],
      ['valid photography with portfolio', photographyProfile()],
      ...variants(),
    ];
    let valid = 0;
    for (const [name, p] of cases) {
      const expected = await postgres(p);
      assert.equal(validProfile(p, geo), expected, `${name}: Postgres says ${expected}`);
      if (expected) valid++;
    }
    assert.ok(valid >= 8 && valid < cases.length - 30, 'fixtures cover both answers');

    // check_profile_media measures octet_length(jsonb::text); the port must count the same bytes.
    for (const p of [makeupProfile(), photographyProfile(), { a: [1, 'é😀', { b: null }], '': {} }]) {
      const { rows: size } = await db.query<{ n: number }>('select octet_length($1::jsonb::text) as n', [JSON.stringify(p)]);
      assert.equal(pgJsonBytes(p), size[0].n);
    }
  } finally {
    await db.close();
  }
});
