// Gap test (tester): both smoke-test retry loops must actually wait between attempts.
// Runs the workflow's Smoke test step offline with curl and sleep stubbed (no network, no real waits).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';

const wf = parse(
  readFileSync(new URL('../../.github/workflows/sl-staging-deploy.yml', import.meta.url), 'utf8'),
);
const smoke: string = wf.jobs.deploy.steps.find((s: { name: string }) => s.name === 'Smoke test').run;

// Each endpoint answers its code list in turn (last code repeats). sleep logs "<seconds> h=<n> w=<n>",
// the number of health/workspace calls made so far, so each wait can be tied to its loop.
const CURL = `#!/bin/bash
url="\${@: -1}"
next() { n=$(cat "$D/$1" 2>/dev/null || echo 0); echo $((n + 1)) > "$D/$1"; read -ra c <<< "$2"; i=$(( n < \${#c[@]} ? n : \${#c[@]} - 1 )); printf '%s' "\${c[$i]}"; }
case "$url" in
  */api/health)
    while [ $# -gt 0 ]; do if [ "$1" = -o ]; then printf '%s' '{"environment":"staging","bookings":false,"media":false}' > "$2"; fi; shift; done
    next h "$H_CODES";;
  */api/profile/workspace) next w "$W_CODES";;
  */) printf 'HTTP/2 200\\r\\nx-robots-tag: noindex\\r\\n\\r\\n';;
esac
`;
const SLEEP = `#!/bin/bash
echo "$1 h=$(cat "$D/h" 2>/dev/null || echo 0) w=$(cat "$D/w" 2>/dev/null || echo 0)" >> "$D/sleeps"
`;

function runSmoke(hCodes: string, wCodes: string) {
  const dir = mkdtempSync(join(tmpdir(), 'sl-retry-'));
  try {
    writeFileSync(join(dir, 'curl'), CURL);
    writeFileSync(join(dir, 'sleep'), SLEEP);
    chmodSync(join(dir, 'curl'), 0o755);
    chmodSync(join(dir, 'sleep'), 0o755);
    writeFileSync(join(dir, 'step.sh'), smoke);
    const r = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', join(dir, 'step.sh')], {
      encoding: 'utf8',
      env: {
        PATH: `${dir}:${process.env.PATH}`,
        D: dir,
        RUNNER_TEMP: dir,
        SL_ORIGIN: 'https://servicelink-staging.fixture-sub.workers.dev',
        H_CODES: hCodes,
        W_CODES: wCodes,
      },
    });
    const f = join(dir, 'sleeps');
    const sleeps = existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean) : [];
    return { status: r.status, out: r.stdout + r.stderr, sleeps };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('smoke test waits 5s between health retries and between 401 retries', {
  skip: spawnSync('bash', ['-c', 'command -v jq']).status !== 0,
}, () => {
  const r = runSmoke('503 503 200', '503 404 401');
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(r.sleeps, [
    '5 h=1 w=0',
    '5 h=2 w=0',
    '5 h=3 w=1',
    '5 h=3 w=2',
  ]);
});

test('smoke test does not wait when both endpoints answer at once', {
  skip: spawnSync('bash', ['-c', 'command -v jq']).status !== 0,
}, () => {
  const r = runSmoke('200', '401');
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(r.sleeps, []);
});
