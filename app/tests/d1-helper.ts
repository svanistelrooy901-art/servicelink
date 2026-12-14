// Shared local D1 for tests: applies d1/migrations with Wrangler into a temp dir and
// returns a binding backed by workerd. Not a test file (tests/*.test.ts is the glob).
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getPlatformProxy } from 'wrangler';
import { hashPassword } from '../worker/password.ts';

const config = new URL('./fixtures/d1-test.wrangler.jsonc', import.meta.url).pathname;

export async function localD1() {
  const state = mkdtempSync(join(tmpdir(), 'sl-d1-'));
  const apply = spawnSync(
    'npx',
    ['wrangler', 'd1', 'migrations', 'apply', 'servicelink-test', '--local', '--config', config, '--persist-to', state],
    { encoding: 'utf8', env: { ...process.env, CI: '1' } },
  );
  if (apply.status !== 0) throw new Error(apply.stderr || apply.stdout);
  const proxy = await getPlatformProxy<{ DB: D1Database }>({ configPath: config, persist: { path: join(state, 'v3') } });
  return {
    db: proxy.env.DB,
    async dispose() {
      await proxy.dispose();
      rmSync(state, { recursive: true, force: true });
    },
  };
}

/** Seed one confirmed provider account (D1 sign-in) and return its owner id. Test data only. */
export async function seedUser(db: D1Database, email: string, password: string, now = Date.now()) {
  const id = crypto.randomUUID();
  await db
    .prepare('INSERT INTO sl_users(id, email, password_hash, email_verified_at, created_at, password_changed_at) VALUES (?1, ?2, ?3, ?4, ?4, ?4)')
    .bind(id, email, await hashPassword(password), now)
    .run();
  return id;
}

/**
 * Seed confirmed accounts with given owner ids (no password), so owner RPC tests pass the
 * membership check: confirmed at `verifiedAt`, their 45-day trial runs from then. Test data only.
 */
export async function seedMembers(db: D1Database, ids: string[], verifiedAt = Date.now()) {
  await db.batch(
    ids.map((id) =>
      db
        .prepare('INSERT INTO sl_users(id, email, email_verified_at, created_at) VALUES (?1, ?2, ?3, ?3)')
        .bind(id, `${id.toLowerCase()}@example.invalid`, verifiedAt),
    ),
  );
}
