// Gap tests for the D1 production setup, written by the tester after mutation testing.
// Each test below fails if the guard it names is removed. Offline: curl/sleep are stubs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import {
  STAGING_BUCKET,
  readJsonc,
  validateD1Production,
  // @ts-ignore Node-side build module is deliberately separate from browser/Worker code.
} from '../scripts/production-config.mjs';

// ---- Config: the staging-bucket check must stand on its own ----

const config = readJsonc(new URL('../wrangler.production-d1.jsonc', import.meta.url));
const filled = {
  ...config,
  d1_databases: [{ ...config.d1_databases[0], database_id: '11111111-2222-4333-8444-555555555555' }],
};
const browser = { VITE_DATA_BACKEND: 'd1', VITE_SL_BOOKINGS_ENABLED: 'true', VITE_SL_MEDIA_ENABLED: 'true' };

test('gap: the staging bucket gets its own named error, even with media off', () => {
  const msg = 'r2_buckets: this is the staging bucket; production must use its own bucket.';
  const bucket = [{ binding: 'MEDIA', bucket_name: STAGING_BUCKET }];
  assert.ok(validateD1Production(browser, { ...filled, r2_buckets: bucket }).includes(msg));
  const mediaOff = {
    ...filled,
    r2_buckets: bucket,
    vars: { ...filled.vars, SL_MEDIA_ENABLED: 'false' },
  };
  assert.ok(
    validateD1Production({ ...browser, VITE_SL_MEDIA_ENABLED: 'false' }, mediaOff).includes(msg),
  );
});

// ---- Workflow smoke tests: the "/" status, noindex and custom-domain health checks ----

const wf = parse(
  readFileSync(new URL('../../.github/workflows/sl-production-deploy.yml', import.meta.url), 'utf8'),
);
const stepRun = (name: string) => {
  const s = wf.jobs.deploy.steps.find((x: { name: string }) => x.name === name);
  assert.ok(s?.run, `step ${name} missing`);
  return s.run as string;
};
const tools = ['bash', 'jq'].every((t) => spawnSync('bash', ['-c', `command -v ${t}`]).status === 0);

// curl stub: health and workspace answer the given code; "/" answers ROOT_STATUS and ROOT_HEADERS.
const CURL = `#!/bin/bash
echo "curl $*" >> "$D/calls"
url="\${@: -1}"
case "$url" in
  */api/health)
    while [ $# -gt 0 ]; do if [ "$1" = -o ]; then printf '%s' "$HEALTH_BODY" > "$2"; fi; shift; done
    printf '200';;
  */api/profile/workspace) printf '%s' "$W_CODE";;
  */) printf 'HTTP/2 %s\\r\\n%s\\r\\n' "$ROOT_STATUS" "$ROOT_HEADERS";;
esac
`;

function smoke(name: string, env: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'sl-prod-gap-'));
  try {
    writeFileSync(join(dir, 'curl'), CURL);
    writeFileSync(join(dir, 'sleep'), '#!/bin/bash\n');
    chmodSync(join(dir, 'curl'), 0o755);
    chmodSync(join(dir, 'sleep'), 0o755);
    writeFileSync(join(dir, 'step.sh'), stepRun(name));
    const r = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', join(dir, 'step.sh')], {
      cwd: dir,
      encoding: 'utf8',
      env: { PATH: `${dir}:${process.env.PATH}`, HOME: dir, D: dir, RUNNER_TEMP: dir, ...env },
    });
    const calls = existsSync(join(dir, 'calls')) ? readFileSync(join(dir, 'calls'), 'utf8') : '';
    return { status: r.status, out: r.stdout + r.stderr, calls };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const prodHealth = '{"environment":"production","bookings":true,"media":true}';
const cases = [
  {
    step: 'Smoke test (workers.dev)',
    env: { SL_WORKERS_DEV_ORIGIN: 'https://servicelink-production.fixture-sub.workers.dev', W_CODE: '403' },
  },
  { step: 'Smoke test (custom domain)', env: { SKIP_CUSTOM_DOMAIN: 'false', W_CODE: '401' } },
];

for (const { step, env } of cases) {
  const base = { ...env, HEALTH_BODY: prodHealth, ROOT_STATUS: '200', ROOT_HEADERS: 'x-robots-tag: noindex, nofollow' };

  test(`gap: ${step} passes on a healthy fixture`, { skip: !tools }, () => {
    const r = smoke(step, base);
    assert.equal(r.status, 0, r.out);
  });

  test(`gap: ${step} fails when / is not 200`, { skip: !tools }, () => {
    for (const status of ['404', '500', '302']) {
      const r = smoke(step, { ...base, ROOT_STATUS: status });
      assert.notEqual(r.status, 0, status);
      assert.match(r.out, /::error::\/ did not return 200\./, status);
    }
  });

  test(`gap: ${step} fails when / has no X-Robots-Tag noindex`, { skip: !tools }, () => {
    for (const headers of ['content-type: text/html', 'x-robots-tag: all', 'x-robots-tag: nofollow']) {
      const r = smoke(step, { ...base, ROOT_HEADERS: headers });
      assert.notEqual(r.status, 0, headers);
      assert.match(r.out, /::error::\/ is missing X-Robots-Tag noindex\./, headers);
    }
  });

  test(`gap: ${step} fails when health is not production with bookings and media`, { skip: !tools }, () => {
    for (const body of [
      '{"environment":"staging","bookings":true,"media":true}',
      '{"environment":"production","bookings":false,"media":true}',
      '{"environment":"production","bookings":true,"media":false}',
      'not json',
    ]) {
      const r = smoke(step, { ...base, HEALTH_BODY: body });
      assert.notEqual(r.status, 0, body);
      assert.match(r.out, /::error::\/api\/health did not report production/, body);
      assert.doesNotMatch(r.calls, /\/api\/profile\/workspace/, `${body}: must stop before the API probe`);
    }
  });
}
