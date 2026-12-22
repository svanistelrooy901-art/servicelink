// Checks on the D1 production deploy workflow. Parses the YAML, then runs its shell steps offline
// under the same shell GitHub uses for `shell: bash` (bash --noprofile --norc -eo pipefail), with
// npx, curl and sleep replaced by stubs. Nothing here reaches Cloudflare, Brevo or GitHub.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
// @ts-ignore Node-side build module is deliberately separate from browser/Worker code.
import { readJsonc } from '../scripts/production-config.mjs';

const text = readFileSync(
  new URL('../../.github/workflows/sl-production-deploy.yml', import.meta.url),
  'utf8',
);
const wf = parse(text);
const job = wf.jobs.deploy;
type Step = { name: string; uses?: string; run?: string; with?: any; env?: Record<string, string>; shell?: string };
const steps: Step[] = job.steps;
const runs = steps.filter((s) => s.run);
const step = (name: string) => {
  const found = steps.find((s) => s.name === name);
  assert.ok(found, `step ${name} missing`);
  return found;
};
/** Shell commands with backslash continuations joined and comments dropped. */
const commands = (run: string) =>
  run
    .replace(/\\\n\s*/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
const hasTool = (tool: string) => spawnSync('bash', ['-c', `command -v ${tool}`]).status === 0;
const tools = ['bash', 'openssl', 'jq'].every(hasTool);

test('runs only on manual dispatch with one boolean input that defaults to false', () => {
  assert.deepEqual(Object.keys(wf.on), ['workflow_dispatch']);
  const inputs = wf.on.workflow_dispatch.inputs;
  assert.deepEqual(Object.keys(inputs), ['skip_custom_domain_check']);
  assert.equal(inputs.skip_custom_domain_check.type, 'boolean');
  assert.equal(inputs.skip_custom_domain_check.default, false);
  assert.equal(inputs.skip_custom_domain_check.required, false);
  assert.match(inputs.skip_custom_domain_check.description, /very first run/);
});

test('job: main only, servicelink-production environment, read-only, one at a time', () => {
  assert.equal(wf.name, 'SL production deploy (D1)');
  assert.deepEqual(wf.permissions, { contents: 'read' });
  assert.deepEqual(Object.keys(wf.jobs), ['deploy']);
  assert.equal(job.permissions, undefined);
  assert.equal(job.if, "github.ref == 'refs/heads/main'");
  // A plain string: no environment url/reviewers object.
  assert.equal(job.environment, 'servicelink-production');
  assert.deepEqual(wf.concurrency, { group: 'sl-production-deploy', 'cancel-in-progress': false });
  assert.equal(job['timeout-minutes'], 20);
  assert.equal(job['runs-on'], 'ubuntu-latest');
  assert.deepEqual(job.defaults, { run: { shell: 'bash', 'working-directory': 'app' } });
  for (const s of steps) assert.equal(s.shell, undefined, s.name);
});

test('only checkout and setup-node actions, SHA-pinned (no approval or third-party action)', () => {
  const uses = steps.filter((s) => s.uses).map((s) => s.uses!);
  assert.deepEqual(uses, [
    'actions/checkout@11d5960a326750d5838078e36cf38b85af677262',
    'actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020',
  ]);
  assert.equal(step('Check out').with?.['persist-credentials'], false);
  assert.deepEqual(
    steps.map((s) => s.name),
    [
      'Check out',
      'Set up Node',
      'Install',
      'Lint',
      'Test',
      'Build D1 production',
      'Dry-run deploy',
      'Check environment inputs',
      'Apply D1 migrations',
      'Deploy',
      'Set Worker secrets',
      'Smoke test (workers.dev)',
      'Smoke test (custom domain)',
    ],
  );
});

test('lint, test, build and dry-run all come before anything reaches Cloudflare', () => {
  const order = steps.map((s) => s.run ?? '');
  const first = (re: RegExp) => order.findIndex((r) => re.test(r));
  const cloudflare = first(/--remote|wrangler deploy --config|wrangler secret/);
  assert.ok(cloudflare > 0);
  for (const re of [
    /^npm ci$/m,
    /^npm run lint$/m,
    /^npm test$/m,
    /^npm run build:production-d1$/m,
    /^npm run production-d1:check$/m,
  ]) {
    const at = first(re);
    assert.ok(at >= 0 && at < cloudflare, String(re));
  }
});

test('every wrangler call targets wrangler.production-d1.jsonc; nothing mentions staging', () => {
  assert.doesNotMatch(text, /staging/i);
  assert.doesNotMatch(text, /api\.cloudflare\.com/);
  assert.doesNotMatch(text, /wrangler\.jsonc|wrangler\.demo\.jsonc/);
  let calls = 0;
  for (const s of runs)
    for (const line of commands(s.run!))
      if (/\bwrangler\s/.test(line)) {
        calls++;
        assert.match(line, /--config wrangler\.production-d1\.jsonc\b/, line);
      }
  assert.ok(calls >= 5);
  assert.match(
    text,
    /npx wrangler d1 migrations apply servicelink-production --remote --config wrangler\.production-d1\.jsonc/,
  );
});

test('secrets reach steps only through env, Cloudflare credentials only the 3 Cloudflare steps', () => {
  assert.equal(wf.env, undefined);
  assert.equal(job.env, undefined);
  for (const s of steps) {
    assert.doesNotMatch(s.run ?? '', /\$\{\{/, `${s.name} interpolates expressions in run`);
    assert.doesNotMatch(JSON.stringify(s.with ?? {}), /secrets\./, s.name);
    assert.doesNotMatch(s.run ?? '', /set -x|set -o xtrace/);
    for (const [name, value] of Object.entries(s.env ?? {}))
      if (/secrets\./.test(value))
        assert.match(name, /^(CLOUDFLARE_API_TOKEN|CLOUDFLARE_ACCOUNT_ID|BREVO_API_KEY)$/);
    const cloudflare = /wrangler (deploy --config|secret|d1 .*--remote)/.test(s.run ?? '');
    assert.equal(!!s.env?.CLOUDFLARE_API_TOKEN, cloudflare, s.name);
    assert.equal(!!s.env?.CLOUDFLARE_ACCOUNT_ID, cloudflare, s.name);
  }
  assert.deepEqual(
    steps.filter((s) => s.env?.CLOUDFLARE_API_TOKEN).map((s) => s.name),
    ['Apply D1 migrations', 'Deploy', 'Set Worker secrets'],
  );
  const secretRefs = text.match(/\$\{\{\s*secrets\.[A-Z_]+\s*\}\}/g) ?? [];
  const envRefs = steps.flatMap((s) =>
    Object.values(s.env ?? {}).filter((v) => /secrets\./.test(v)),
  );
  assert.equal(secretRefs.length, envRefs.length);
  // The dispatch input is read once, through env, in the custom-domain smoke test.
  assert.equal((text.match(/inputs\./g) ?? []).length, 1);
  assert.deepEqual(step('Smoke test (custom domain)').env, {
    SKIP_CUSTOM_DOMAIN: '${{ inputs.skip_custom_domain_check }}',
  });
});

test('secret values go through stdin, generated ones are masked and only set when missing', () => {
  const run = step('Set Worker secrets').run!;
  const puts = commands(run).filter((l) => /wrangler secret put/.test(l));
  assert.equal(puts.length, 2);
  for (const line of puts)
    assert.match(line, /^printf '%s' "\$[A-Za-z_]+" \| npx wrangler secret put /);
  assert.doesNotMatch(text, /secret put (SL_TOKEN_SECRET|SL_RATE_SECRET)/);
  assert.doesNotMatch(text, /--secrets-file|secret bulk/);
  assert.match(run, /listing=\$\(npx wrangler secret list --config wrangler\.production-d1\.jsonc\) \|\| exit 1/);
  assert.ok(
    run.match(
      /for name in SL_TOKEN_SECRET SL_RATE_SECRET; do\s*\n\s*if ! grep -qx "\$name" <<< "\$names"; then\s*\n\s*value=\$\(openssl rand -hex 32\)\s*\n\s*echo "::add-mask::\$value"\s*\n\s*printf '%s' "\$value" \| npx wrangler secret put "\$name" --config wrangler\.production-d1\.jsonc\s*\n\s*unset value\s*\n\s*fi\s*\n\s*done/,
    ),
  );
  assert.match(
    run,
    /printf '%s' "\$BREVO_API_KEY" \| npx wrangler secret put BREVO_API_KEY --config wrangler\.production-d1\.jsonc/,
  );
  assert.equal((text.match(/openssl rand/g) ?? []).length, 1);
});

test('Deploy passes only the sender vars; the origin comes from the config', () => {
  const deploy = step('Deploy');
  assert.doesNotMatch(text, /SL_APP_ORIGIN:/);
  assert.match(deploy.run!, /--var "BREVO_SENDER_EMAIL:\$BREVO_SENDER_EMAIL"/);
  assert.match(deploy.run!, /--var "BREVO_SENDER_NAME:\$BREVO_SENDER_NAME"/);
  assert.equal(deploy.env?.BREVO_SENDER_EMAIL, '${{ vars.BREVO_SENDER_EMAIL }}');
  assert.equal(deploy.env?.BREVO_SENDER_NAME, '${{ vars.BREVO_SENDER_NAME }}');
  for (const s of runs)
    assert.doesNotMatch(s.run!, /echo "?\$(SL_WORKERS_DEV_ORIGIN|subdomain)"?\s*$/m);
});

test('custom-domain smoke test origin matches SL_APP_ORIGIN in the production config', () => {
  const config = readJsonc(new URL('../wrangler.production-d1.jsonc', import.meta.url));
  const run = step('Smoke test (custom domain)').run!;
  const origin = run.match(/^origin=(\S+)$/m)?.[1];
  assert.equal(origin, config.vars.SL_APP_ORIGIN);
  assert.equal(origin, 'https://servicelink.digitalsambal.space');
  assert.match(step('Smoke test (workers.dev)').run!, /^\s*origin="\$SL_WORKERS_DEV_ORIGIN"$/m);
  assert.equal(step('Smoke test (workers.dev)').env, undefined);
});

// ---- Offline shell runs ----

const NPX = `#!/bin/bash
echo "npx $*" >> "$SIM_CALLS"
printf 'npx-account [%s]\\n' "$CLOUDFLARE_ACCOUNT_ID" >> "$SIM_CALLS"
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
      ok) echo "Deployed servicelink-production triggers"; echo "  https://servicelink-production.fixture-sub.workers.dev"; echo "  servicelink.digitalsambal.space (custom domain)";;
      othername) echo "  https://servicelink-other.fixture-sub.workers.dev";;
      nourl) echo "Deployed without a route";;
      fail) echo "boom https://servicelink-production.fixture-sub.workers.dev" >&2; exit 1;;
    esac;;
esac
`;
const CURL = `#!/bin/bash
echo "curl $*" >> "$SIM_CALLS"
url="\${@: -1}"
next() { n=$(cat "$D/$1" 2>/dev/null || echo 0); echo $((n + 1)) > "$D/$1"; read -ra c <<< "$2"; i=$(( n < \${#c[@]} ? n : \${#c[@]} - 1 )); printf '%s' "\${c[$i]}"; }
case "$url" in
  */api/health)
    while [ $# -gt 0 ]; do if [ "$1" = -o ]; then printf '%s' "$HEALTH_BODY" > "$2"; fi; shift; done
    next h "\${H_CODES:-200}";;
  */api/profile/workspace) next w "$W_CODES";;
  */) printf 'HTTP/2 200\\r\\nx-robots-tag: noindex, nofollow\\r\\n\\r\\n';;
esac
`;
const SLEEP = `#!/bin/bash
echo "$1" >> "$D/sleeps"
`;

function run(name: string, env: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'sl-prod-wf-'));
  try {
    for (const [file, body] of [['npx', NPX], ['curl', CURL], ['sleep', SLEEP]]) {
      writeFileSync(join(dir, file), body);
      chmodSync(join(dir, file), 0o755);
    }
    writeFileSync(join(dir, 'step.sh'), step(name).run!);
    const files = { SIM_CALLS: join(dir, 'calls'), SIM_PUTS: join(dir, 'puts'), GITHUB_ENV: join(dir, 'genv') };
    writeFileSync(files.GITHUB_ENV, '');
    const r = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', join(dir, 'step.sh')], {
      cwd: dir,
      encoding: 'utf8',
      env: { PATH: `${dir}:${process.env.PATH}`, HOME: dir, D: dir, RUNNER_TEMP: dir, ...files, ...env },
    });
    const read = (f: string) => (existsSync(f) ? readFileSync(f, 'utf8') : '');
    const puts = read(files.SIM_PUTS)
      .split('\n')
      .filter(Boolean)
      .map((l) => l.split('\t') as [string, string]);
    return {
      status: r.status,
      out: r.stdout + r.stderr,
      puts,
      calls: read(files.SIM_CALLS),
      genv: read(files.GITHUB_ENV),
      tries: Number(read(join(dir, 'w')) || 0),
      sleeps: read(join(dir, 'sleeps')).split('\n').filter(Boolean),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const BREVO = 'xkeysib-TESTONLY-not-a-real-key-000';
// Fake account id: the right shape (32 lowercase hex), not a real account.
const ACCOUNT = '0123456789abcdef0123456789abcdef';
const sender = { BREVO_SENDER_EMAIL: 'sender@example.test', BREVO_SENDER_NAME: 'Test' };

test('Check environment inputs: masks the sender first and names the production environment', { skip: !tools }, () => {
  const full = { BREVO_API_KEY: BREVO, ...sender };
  const good = run('Check environment inputs', full);
  assert.equal(good.status, 0, good.out);
  assert.equal(good.out.split('\n')[0], '::add-mask::sender@example.test');
  assert.doesNotMatch(good.out, new RegExp(BREVO));
  for (const name of Object.keys(full)) {
    const r = run('Check environment inputs', { ...full, [name]: '' });
    assert.notEqual(r.status, 0, name);
    assert.match(r.out, new RegExp(`::error::${name} is not set in the servicelink-production environment\\.`));
  }
});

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
    const r = run('Set Worker secrets', {
      BREVO_API_KEY: BREVO,
      CLOUDFLARE_API_TOKEN: 'cf-testonly',
      CLOUDFLARE_ACCOUNT_ID: ACCOUNT,
      LIST_MODE: mode,
    });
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
      const lines = r.out.split('\n').filter((l) => l.includes(value));
      assert.deepEqual(lines, name === 'BREVO_API_KEY' ? [] : [`::add-mask::${value}`], `${mode} ${name}`);
    }
    for (const line of r.calls.split('\n').filter((l) => l.startsWith('npx ')))
      assert.match(line, /--config wrangler\.production-d1\.jsonc/, line);
    assert.doesNotMatch(r.out, /cf-testonly/);
    assert.ok(!r.out.includes(ACCOUNT), `${mode}: account id printed`);
  }
});

test('Deploy: reads the workers.dev URL from wrangler output, masks it, hides it on failure', { skip: !tools }, () => {
  const base = { CLOUDFLARE_API_TOKEN: 'cf-testonly', CLOUDFLARE_ACCOUNT_ID: ACCOUNT, ...sender };
  const cases: [string, boolean][] = [
    ['ok', true],
    ['othername', false],
    ['nourl', false],
    ['fail', false],
  ];
  for (const [mode, ok] of cases) {
    const r = run('Deploy', { ...base, DEPLOY_MODE: mode });
    assert.equal(r.status === 0, ok, `${mode}: ${r.out}`);
    assert.equal(
      r.genv,
      ok ? 'SL_WORKERS_DEV_ORIGIN=https://servicelink-production.fixture-sub.workers.dev\n' : '',
      mode,
    );
    const deploys = r.calls.split('\n').filter((l) => l.startsWith('npx wrangler deploy'));
    assert.deepEqual(deploys, [
      'npx wrangler deploy --config wrangler.production-d1.jsonc --var BREVO_SENDER_EMAIL:sender@example.test --var BREVO_SENDER_NAME:Test',
    ]);
    if (ok) {
      assert.match(r.out, /^::add-mask::fixture-sub$/m);
      assert.match(r.out, /^::add-mask::https:\/\/servicelink-production\.fixture-sub\.workers\.dev$/m);
    }
    if (mode === 'fail') assert.match(r.out, /boom https:\/\/<hidden>\.workers\.dev/);
    if (mode === 'nourl' || mode === 'othername')
      assert.match(r.out, /::error::Deployed, but could not read the servicelink-production workers\.dev URL/);
    // Outside mask commands the subdomain is never printed; wrangler's log is never echoed on success.
    for (const line of r.out.split('\n'))
      if (!line.startsWith('::add-mask::')) assert.doesNotMatch(line, /fixture-sub/, `${mode}: ${line}`);
    assert.doesNotMatch(r.out, /cf-testonly/);
    assert.ok(!r.out.includes(ACCOUNT), `${mode}: account id printed`);
  }
});

// Every step that uses CLOUDFLARE_ACCOUNT_ID trims whitespace from it, exports it and refuses
// anything that is not 32 lowercase hex before calling npx. The id is never printed.
const accountSteps: [string, Record<string, string>][] = [
  ['Apply D1 migrations', {}],
  ['Deploy', { DEPLOY_MODE: 'ok', ...sender }],
  ['Set Worker secrets', { LIST_MODE: 'both', BREVO_API_KEY: BREVO }],
];

test('the three account-id steps are exactly the steps with CLOUDFLARE_ACCOUNT_ID', () => {
  assert.deepEqual(
    steps.filter((s) => s.env?.CLOUDFLARE_ACCOUNT_ID).map((s) => s.name),
    accountSteps.map(([name]) => name),
  );
});

test('account id: pasted whitespace is trimmed and the clean id reaches npx', { skip: !tools }, () => {
  for (const [name, extra] of accountSteps)
    for (const pasted of [ACCOUNT, `${ACCOUNT}\n`, `  ${ACCOUNT} \r\n`, `\t${ACCOUNT}\r`]) {
      const label = `${name} ${JSON.stringify(pasted)}`;
      const r = run(name, { CLOUDFLARE_API_TOKEN: 'cf-testonly', CLOUDFLARE_ACCOUNT_ID: pasted, ...extra });
      assert.equal(r.status, 0, `${label}: ${r.out}`);
      assert.ok(!r.out.includes(ACCOUNT), `${label}: account id printed`);
      const seen = [...r.calls.matchAll(/^npx-account \[(.*)\]$/gm)].map((m) => m[1]);
      assert.ok(seen.length > 0, label);
      for (const id of seen) assert.equal(id, ACCOUNT, label);
      assert.doesNotMatch(r.calls, /\r/, `${label}: a carriage return reached a call`);
    }
});

test('account id: a wrong shape fails with ::error:: before any npx call', { skip: !tools }, () => {
  for (const [name, extra] of accountSteps)
    for (const bad of ['abc', '', '   \n', ACCOUNT.toUpperCase(), ACCOUNT.slice(1), `${ACCOUNT}0`, `${ACCOUNT.slice(0, 16)} ${ACCOUNT.slice(16, 31)}g`]) {
      const label = `${name} ${JSON.stringify(bad)}`;
      const r = run(name, { CLOUDFLARE_API_TOKEN: 'cf-testonly', CLOUDFLARE_ACCOUNT_ID: bad, ...extra });
      assert.notEqual(r.status, 0, label);
      assert.match(r.out, /^::error::CLOUDFLARE_ACCOUNT_ID must be a 32-character lowercase hex Cloudflare account id\.$/m, label);
      assert.equal(r.calls, '', `${label}: no npx call`);
      assert.deepEqual(r.puts, [], label);
      assert.equal(r.genv, '', label);
      if (bad.trim()) assert.ok(!r.out.includes(bad.trim()), `${label}: value printed`);
    }
});

const prodHealth = '{"environment":"production","bookings":true,"media":true}';
const workersDev = 'https://servicelink-production.fixture-sub.workers.dev';

test('Smoke test (workers.dev): production health, 403 off the custom domain, retries with waits', { skip: !tools }, () => {
  const env = { SL_WORKERS_DEV_ORIGIN: workersDev, HEALTH_BODY: prodHealth };
  const late = run('Smoke test (workers.dev)', { ...env, H_CODES: '503 200', W_CODES: '404 503 403' });
  assert.equal(late.status, 0, late.out);
  assert.equal(late.tries, 3, 'stops retrying at the first 403');
  assert.deepEqual(late.sleeps, ['5', '5', '5']);
  assert.match(late.out, /Smoke test \(workers\.dev\) passed/);
  for (const line of late.calls.split('\n').filter(Boolean))
    assert.ok(line.includes(workersDev + '/'), line);
  // 401 means the API answered off the custom domain: the origin lock is not working.
  const open = run('Smoke test (workers.dev)', { ...env, W_CODES: '401' });
  assert.notEqual(open.status, 0);
  assert.equal(open.tries, 6);
  assert.match(open.out, /::error::\/api\/profile\/workspace on workers\.dev returned 401, expected 403 \(origin locked to the custom domain\)\./);
  const staging = run('Smoke test (workers.dev)', {
    ...env,
    HEALTH_BODY: '{"environment":"staging","bookings":true,"media":true}',
    W_CODES: '403',
  });
  assert.notEqual(staging.status, 0);
  assert.match(staging.out, /::error::\/api\/health did not report production/);
});

test('Smoke test (custom domain): fixed origin, 401 without sign-in', { skip: !tools }, () => {
  const env = { HEALTH_BODY: prodHealth, SKIP_CUSTOM_DOMAIN: 'false' };
  const good = run('Smoke test (custom domain)', { ...env, W_CODES: '503 401' });
  assert.equal(good.status, 0, good.out);
  assert.equal(good.tries, 2);
  assert.match(good.out, /Smoke test \(custom domain\) passed/);
  const lines = good.calls.split('\n').filter(Boolean);
  assert.ok(lines.length >= 3);
  for (const line of lines) assert.ok(line.includes('https://servicelink.digitalsambal.space/'), line);
  const locked = run('Smoke test (custom domain)', { ...env, W_CODES: '403' });
  assert.notEqual(locked.status, 0);
  assert.equal(locked.tries, 6);
  assert.match(locked.out, /::error::\/api\/profile\/workspace without sign-in returned 403, expected 401\./);
  // Unset (e.g. an older run without the input) behaves like unticked: the check runs.
  const unset = run('Smoke test (custom domain)', { HEALTH_BODY: prodHealth, W_CODES: '401' });
  assert.equal(unset.status, 0, unset.out);
  assert.ok(unset.calls.length > 0);
});

test('Smoke test (custom domain): ticked box skips with a notice and no network call', { skip: !tools }, () => {
  const r = run('Smoke test (custom domain)', { SKIP_CUSTOM_DOMAIN: 'true', W_CODES: '200' });
  assert.equal(r.status, 0, r.out);
  assert.equal(r.calls, '');
  assert.equal(
    r.out.trim(),
    '::notice::Custom-domain check skipped (first run). Attach servicelink.digitalsambal.space in Cloudflare, then run this workflow again with the box unticked.',
  );
});
