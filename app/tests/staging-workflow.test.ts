// Static checks on the D1 staging deploy workflow. Parses the YAML only; never runs it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

const text = readFileSync(
  new URL('../../.github/workflows/sl-staging-deploy.yml', import.meta.url),
  'utf8',
);
const wf = parse(text);
const job = wf.jobs.deploy;
type Step = { name: string; uses?: string; run?: string; with?: any; env?: Record<string, string> };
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

test('workflow runs only on manual dispatch with read-only permissions', () => {
  assert.deepEqual(Object.keys(wf.on), ['workflow_dispatch']);
  assert.deepEqual(wf.permissions, { contents: 'read' });
  assert.deepEqual(Object.keys(wf.jobs), ['deploy']);
  assert.equal(job.permissions, undefined);
  assert.equal(job.if, "github.ref == 'refs/heads/feat/sl-d1-staging'");
  assert.equal(job.environment, 'servicelink-staging');
  assert.deepEqual(wf.concurrency, { group: 'sl-staging-deploy', 'cancel-in-progress': false });
  assert.equal(job['timeout-minutes'], 20);
  assert.equal(job.defaults.run['working-directory'], 'app');
});

test('every action is pinned to a full commit SHA and checkout drops credentials', () => {
  const uses = steps.filter((s) => s.uses);
  assert.ok(uses.length >= 2);
  for (const s of uses) assert.match(s.uses!, /^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/, s.uses);
  const checkout = uses.find((s) => s.uses!.startsWith('actions/checkout@'));
  assert.equal(checkout?.with?.['persist-credentials'], false);
});

test('checks run before anything reaches Cloudflare', () => {
  const order = steps.map((s) => s.run ?? '');
  const first = (re: RegExp) => order.findIndex((r) => re.test(r));
  const cloudflare = first(/--remote|wrangler deploy --config|api\.cloudflare\.com/);
  for (const re of [
    /^npm ci/,
    /npm run lint/,
    /npm test/,
    /npm run build:staging-d1/,
    /npm run staging-d1:check/,
  ]) {
    const at = first(re);
    assert.ok(at >= 0 && at < cloudflare, String(re));
  }
});

test('every wrangler call targets wrangler.staging-d1.jsonc only', () => {
  assert.doesNotMatch(text, /wrangler\.jsonc|wrangler\.demo\.jsonc|staging\.generated/);
  let calls = 0;
  for (const s of runs)
    for (const line of commands(s.run!))
      if (/\bwrangler\s/.test(line)) {
        calls++;
        assert.match(line, /--config wrangler\.staging-d1\.jsonc\b/, line);
      }
  assert.ok(calls >= 5);
  assert.match(
    text,
    /npx wrangler d1 migrations apply servicelink-staging --remote --config wrangler\.staging-d1\.jsonc/,
  );
});

test('secrets reach steps only through env and Cloudflare credentials only Cloudflare steps', () => {
  assert.equal(wf.env, undefined);
  assert.equal(job.env, undefined);
  for (const s of steps) {
    assert.doesNotMatch(s.run ?? '', /\$\{\{/, `${s.name} interpolates expressions in run`);
    assert.doesNotMatch(JSON.stringify(s.with ?? {}), /secrets\./, s.name);
    assert.doesNotMatch(s.run ?? '', /set -x|set -o xtrace/);
    for (const [name, value] of Object.entries(s.env ?? {}))
      if (/secrets\./.test(value))
        assert.match(name, /^(CLOUDFLARE_API_TOKEN|CLOUDFLARE_ACCOUNT_ID|BREVO_API_KEY)$/);
    const cloudflare = /wrangler (deploy --config|secret|d1 .*--remote)|api\.cloudflare\.com/.test(
      s.run ?? '',
    );
    assert.equal(!!s.env?.CLOUDFLARE_API_TOKEN, cloudflare, s.name);
    assert.equal(!!s.env?.CLOUDFLARE_ACCOUNT_ID, cloudflare, s.name);
  }
  // Outside env maps, no secrets.* reference anywhere.
  const secretRefs = text.match(/\$\{\{\s*secrets\.[A-Z_]+\s*\}\}/g) ?? [];
  const envRefs = steps.flatMap((s) =>
    Object.values(s.env ?? {}).filter((v) => /secrets\./.test(v)),
  );
  assert.equal(secretRefs.length, envRefs.length);
});

test('secret values go through stdin, generated ones are masked and only set when missing', () => {
  const run = step('Set Worker secrets').run!;
  const puts = commands(run).filter((l) => /wrangler secret put/.test(l));
  assert.equal(puts.length, 2);
  for (const line of puts)
    assert.match(line, /^printf '%s' "\$[A-Za-z_]+" \| npx wrangler secret put /);
  assert.doesNotMatch(text, /secret put (SL_TOKEN_SECRET|SL_RATE_SECRET)/);
  assert.doesNotMatch(text, /--secrets-file|secret bulk/);
  assert.match(run, /npx wrangler secret list --config wrangler\.staging-d1\.jsonc\)/);
  const generated = run.match(
    /for name in SL_TOKEN_SECRET SL_RATE_SECRET; do\s*\n\s*if ! grep -qx "\$name" <<< "\$names"; then\s*\n\s*value=\$\(openssl rand -hex 32\)\s*\n\s*echo "::add-mask::\$value"\s*\n\s*printf '%s' "\$value" \| npx wrangler secret put "\$name" --config wrangler\.staging-d1\.jsonc\s*\n\s*unset value\s*\n\s*fi\s*\n\s*done/,
  );
  assert.ok(generated, 'token/rate secrets must be generated, masked and put only when missing');
  assert.match(
    run,
    /printf '%s' "\$BREVO_API_KEY" \| npx wrangler secret put BREVO_API_KEY --config wrangler\.staging-d1\.jsonc/,
  );
  assert.equal((text.match(/openssl rand/g) ?? []).length, 1);
});

test('origin is looked up, masked and regex-checked before deploy passes it as a var', () => {
  const resolve = step('Resolve workers.dev origin').run!;
  assert.match(resolve, /accounts\/\$CLOUDFLARE_ACCOUNT_ID\/workers\/subdomain/);
  assert.match(resolve, /\.result\.subdomain/);
  assert.match(resolve, /::add-mask::\$subdomain/);
  assert.match(resolve, /::add-mask::\$origin/);
  assert.match(resolve, /\^https:\/\/servicelink-staging\\\.\[a-z0-9-\]\+\\\.workers\\\.dev\$/);
  // Fallback: deploy once, parse the printed URL without echoing the log.
  assert.match(resolve, /grep -oE 'https:\/\/servicelink-staging/);
  assert.match(resolve, /<hidden>\.workers\.dev/);
  const deploy = step('Deploy');
  assert.match(deploy.run!, /--var "SL_APP_ORIGIN:\$SL_ORIGIN"/);
  assert.match(deploy.run!, /--var "BREVO_SENDER_EMAIL:\$BREVO_SENDER_EMAIL"/);
  assert.match(deploy.run!, /--var "BREVO_SENDER_NAME:\$BREVO_SENDER_NAME"/);
  assert.equal(deploy.env?.BREVO_SENDER_EMAIL, '${{ vars.BREVO_SENDER_EMAIL }}');
  assert.equal(deploy.env?.BREVO_SENDER_NAME, '${{ vars.BREVO_SENDER_NAME }}');
  for (const s of runs) assert.doesNotMatch(s.run!, /echo "?\$(SL_ORIGIN|origin|subdomain)"?\s*$/m);
});

test('smoke test asserts health 200, unauthenticated profile 401 and noindex root', () => {
  const smoke = step('Smoke test').run!;
  assert.match(smoke, /\$SL_ORIGIN\/api\/health/);
  assert.match(smoke, /"\$code" != 200/);
  assert.match(smoke, /\.environment == "staging" and \.bookings == false and \.media == false/);
  assert.match(smoke, /\$SL_ORIGIN\/api\/profile\/workspace/);
  assert.match(smoke, /"\$code" != 401/);
  assert.match(smoke, /"\$SL_ORIGIN\/"/);
  assert.match(smoke, /x-robots-tag:\.\*noindex/i);
  assert.equal(step('Smoke test').env, undefined);
});
