// Tester gap test: every VITE_DATA_BACKEND / VITE_SL_ENVIRONMENT combination for the staging
// banner flag. Evaluates the real src/lib/config.ts with a fake import.meta.env, without a build,
// so it cannot race the build tests in staging-d1-config.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/lib/config.ts', import.meta.url), 'utf8');

async function isStaging(env: Record<string, string>): Promise<boolean> {
  assert.ok(source.includes('import.meta.env'));
  const code = source.replaceAll('import.meta.env', `(${JSON.stringify(env)})`);
  const module = await import(`data:text/javascript,${encodeURIComponent(code)}`);
  return module.isStaging;
}

test('hosted builds show the staging banner unless the environment is exactly production', async () => {
  for (const backend of ['d1', 'supabase']) {
    const env = { VITE_DATA_BACKEND: backend };
    assert.equal(await isStaging(env), true, `${backend}: unset`);
    for (const value of ['staging', '', 'banana', 'Production', 'production ', 'prod'])
      assert.equal(
        await isStaging({ ...env, VITE_SL_ENVIRONMENT: value }),
        true,
        `${backend}: ${JSON.stringify(value)}`,
      );
    assert.equal(await isStaging({ ...env, VITE_SL_ENVIRONMENT: 'production' }), false, backend);
  }
});

test('local demo builds never show the staging banner', async () => {
  for (const env of [{}, { VITE_DATA_BACKEND: 'local' }] as Record<string, string>[]) {
    assert.equal(await isStaging(env), false);
    for (const value of ['staging', 'production', ''])
      assert.equal(await isStaging({ ...env, VITE_SL_ENVIRONMENT: value }), false, value);
  }
});
