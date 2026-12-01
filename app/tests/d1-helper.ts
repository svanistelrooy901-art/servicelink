// Shared local D1 for tests: applies d1/migrations with Wrangler into a temp dir and
// returns a binding backed by workerd. Not a test file (tests/*.test.ts is the glob).
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getPlatformProxy } from 'wrangler';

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
