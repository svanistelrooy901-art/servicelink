// The one access-token seam: local and D1 builds never read a Supabase session.
// Loads src/lib/session.ts through Vite's SSR loader so import.meta.env is set as in a build.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));

async function tokenFor(backend: string) {
  const saved = { ...process.env };
  // No Supabase settings: any attempt to read a Supabase session throws.
  Object.assign(process.env, {
    VITE_DATA_BACKEND: backend,
    VITE_SUPABASE_URL: '',
    VITE_SUPABASE_PUBLISHABLE_KEY: '',
    VITE_SL_PROJECT_REF: '',
  });
  // An empty env dir: no .env files, only the VITE_* values set above.
  const envDir = mkdtempSync(join(tmpdir(), 'sl-env-'));
  const server = await createServer({
    root,
    configFile: false,
    envDir,
    logLevel: 'silent',
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  try {
    const session = await server.ssrLoadModule('/src/lib/session.ts');
    return await session.getAccessToken();
  } finally {
    await server.close();
    rmSync(envDir, { recursive: true, force: true });
    process.env = saved;
  }
}

test('getAccessToken returns null in local and D1 builds without touching Supabase', async () => {
  assert.equal(await tokenFor('local'), null);
  assert.equal(await tokenFor('d1'), null);
  await assert.rejects(tokenFor('supabase'), /Configure the independent Service Link Supabase project/);
});
