// Runs the deploy workflow's own shell steps offline, under the same shell GitHub uses for
// `shell: bash` (bash --noprofile --norc -eo pipefail), with npx and curl replaced by stubs.
// Nothing here reaches Cloudflare, Brevo or GitHub.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';

const wf = parse(
  readFileSync(new URL('../../.github/workflows/sl-staging-deploy.yml', import.meta.url), 'utf8'),
);
const job = wf.jobs.deploy;
const script = (name: string): string => {
  const s = job.steps.find((x: { name: string }) => x.name === name);
  assert.ok(s?.run, `step ${name} missing`);
  return s.run;
};
const hasTool = (tool: string) => spawnSync('bash', ['-c', `command -v ${tool}`]).status === 0;
const tools = ['bash', 'openssl', 'jq'].every(hasTool);

const NPX = `#!/bin/bash
echo "npx $*" >> "$SIM_CALLS"
case "$1 $2 $3" in
  "wrangler secret list")
    case "$LIST_MODE" in
      none) echo "[]";;
      one) printf ' ⛅️ wrangler\\n[\\n  {"name":"SL_TOKEN_SECRET","type":"secret_text"}\\n]\\n';;
      both) echo '[{"name":"SL_TOKEN_SECRET","type":"secret_text"},{"name":"SL_RATE_SECRET","type":"secret_text"}]';;
      lookalike) echo '[{"name":"SL_TOKEN_SECRET_OLD","type":"secret_text"}]';;
      fail) echo "auth error" >&2; exit 1;;
      garbage) echo "not json";;
    esac;;
  "wrangler secret put")
    v=$(cat); printf '%s\\t%s\\n' "$4" "$v" >> "$SIM_PUTS"; echo "Uploaded secret $4";;
  "wrangler deploy --config")
    case "$DEPLOY_MODE" in
      ok) echo "Deployed"; echo "  https://servicelink-staging.fixture-sub.workers.dev";;
      nourl) echo "Deployed without a route";;
      fail) echo "boom https://servicelink-staging.fixture-sub.workers.dev" >&2; exit 1;;
    esac;;
esac
`;
const CURL = `#!/bin/bash
echo "curl $*" >> "$SIM_CALLS"
case "$CURL_MODE" in
  ok) echo '{"result":{"subdomain":"fixture-sub"}}';;
  refused) exit 22;;
  malformed) echo '{"result":{"subdomain":"Bad_Sub.evil.example/x"}}';;
  nullsub) echo '{"result":{"subdomain":null}}';;
esac
`;

function run(step: string, env: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'sl-wf-'));
  try {
    writeFileSync(join(dir, 'npx'), NPX);
    writeFileSync(join(dir, 'curl'), CURL);
    chmodSync(join(dir, 'npx'), 0o755);
    chmodSync(join(dir, 'curl'), 0o755);
    writeFileSync(join(dir, 'step.sh'), script(step));
    const files = { SIM_CALLS: join(dir, 'calls'), SIM_PUTS: join(dir, 'puts'), GITHUB_ENV: join(dir, 'genv') };
    writeFileSync(files.GITHUB_ENV, '');
    const r = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', join(dir, 'step.sh')], {
      cwd: dir,
      encoding: 'utf8',
      env: { PATH: `${dir}:${process.env.PATH}`, HOME: dir, ...files, ...env },
    });
    const read = (f: string) => (existsSync(f) ? readFileSync(f, 'utf8') : '');
    const puts = read(files.SIM_PUTS)
      .split('\n')
      .filter(Boolean)
      .map((l) => l.split('\t') as [string, string]);
    return { status: r.status, out: r.stdout + r.stderr, puts, calls: read(files.SIM_CALLS), genv: read(files.GITHUB_ENV) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('steps run under GitHub bash (-eo pipefail): no step overrides the shell', () => {
  assert.equal(job.defaults.run.shell, 'bash');
  for (const s of job.steps) assert.equal(s.shell, undefined, s.name);
});

const BREVO = 'xkeysib-TESTONLY-not-a-real-key-000';
const secretEnv = { BREVO_API_KEY: BREVO, CLOUDFLARE_API_TOKEN: 'cf-testonly', CLOUDFLARE_ACCOUNT_ID: 'acct-testonly' };

test('Set Worker secrets: token/rate put only when missing, never when list fails', { skip: !tools }, () => {
  const expected: Record<string, string[] | null> = {
    none: ['SL_TOKEN_SECRET', 'SL_RATE_SECRET', 'BREVO_API_KEY'],
    one: ['SL_RATE_SECRET', 'BREVO_API_KEY'],
    both: ['BREVO_API_KEY'],
    lookalike: ['SL_TOKEN_SECRET', 'SL_RATE_SECRET', 'BREVO_API_KEY'],
    fail: null,
    garbage: null,
  };
  for (const [mode, names] of Object.entries(expected)) {
    const r = run('Set Worker secrets', { ...secretEnv, LIST_MODE: mode });
    if (names === null) {
      assert.notEqual(r.status, 0, `${mode}: step must fail`);
      assert.deepEqual(r.puts, [], `${mode}: nothing may be put`);
      continue;
    }
    assert.equal(r.status, 0, `${mode}: ${r.out}`);
    assert.deepEqual(r.puts.map(([n]) => n), names, mode);
    for (const [name, value] of r.puts) {
      if (name === 'BREVO_API_KEY') assert.equal(value, BREVO);
      else assert.match(value, /^[0-9a-f]{64}$/);
      // The only place a generated value may appear is its own ::add-mask:: line.
      const lines = r.out.split('\n').filter((l) => l.includes(value));
      assert.deepEqual(lines, name === 'BREVO_API_KEY' ? [] : [`::add-mask::${value}`], `${mode} ${name}`);
    }
    assert.doesNotMatch(r.out, /cf-testonly|acct-testonly/);
  }
});

test('Resolve workers.dev origin: API, fallback deploy and failure paths', { skip: !tools }, () => {
  const base = {
    CLOUDFLARE_API_TOKEN: 'cf-testonly',
    CLOUDFLARE_ACCOUNT_ID: 'acct-testonly',
    BREVO_SENDER_EMAIL: 'sender@example.test',
    BREVO_SENDER_NAME: 'Test',
  };
  const origin = 'SL_ORIGIN=https://servicelink-staging.fixture-sub.workers.dev\n';
  const cases: [string, string, boolean, boolean][] = [
    // curl, deploy, succeeds, deploy called
    ['ok', 'ok', true, false],
    ['refused', 'ok', true, true],
    ['nullsub', 'ok', true, true],
    ['refused', 'nourl', false, true],
    ['refused', 'fail', false, true],
    ['malformed', 'ok', false, false],
  ];
  for (const [curl, deploy, ok, deployed] of cases) {
    const r = run('Resolve workers.dev origin', { ...base, CURL_MODE: curl, DEPLOY_MODE: deploy });
    const label = `curl=${curl} deploy=${deploy}`;
    assert.equal(r.status === 0, ok, `${label}: ${r.out}`);
    assert.equal(r.genv, ok ? origin : '', label);
    assert.equal(/npx wrangler deploy/.test(r.calls), deployed, label);
    if (ok) {
      assert.match(r.out, /::add-mask::fixture-sub$/m, label);
      assert.match(r.out, /::add-mask::https:\/\/servicelink-staging\.fixture-sub\.workers\.dev$/m, label);
    }
    // Outside mask commands the subdomain is never printed.
    for (const line of r.out.split('\n'))
      if (!line.startsWith('::add-mask::')) assert.doesNotMatch(line, /fixture-sub/, `${label}: ${line}`);
    assert.doesNotMatch(r.out, /cf-testonly/);
  }
});

test('Check environment inputs: masks the sender first and fails on any missing input', { skip: !tools }, () => {
  const full = { BREVO_API_KEY: BREVO, BREVO_SENDER_EMAIL: 'sender@example.test', BREVO_SENDER_NAME: 'Test' };
  const good = run('Check environment inputs', full);
  assert.equal(good.status, 0, good.out);
  assert.equal(good.out.split('\n')[0], '::add-mask::sender@example.test');
  assert.doesNotMatch(good.out, new RegExp(BREVO));
  for (const name of Object.keys(full)) {
    const r = run('Check environment inputs', { ...full, [name]: '' });
    assert.notEqual(r.status, 0, name);
    assert.match(r.out, new RegExp(`::error::${name} is not set`));
  }
});
