// Offline checks for the D1 staging Worker config and its build. Nothing here calls Cloudflare.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
// @ts-ignore Node-side build module is deliberately separate from browser/Worker code.
import { parseJsonc, readJsonc, validateStaging } from '../scripts/staging-config.mjs';

const app = new URL('../', import.meta.url);
const configUrl = new URL('wrangler.staging-d1.jsonc', app);
const raw = readFileSync(configUrl, 'utf8');
const config = readJsonc(configUrl);

test('D1 staging config targets servicelink-staging with D1, media on (R2 + Images) and no secrets', () => {
  assert.equal(config.name, 'servicelink-staging');
  assert.equal(config.main, 'worker/index.ts');
  assert.equal(config.compatibility_date, '2026-10-25');
  assert.equal(config.workers_dev, true);
  assert.equal(config.preview_urls, false);
  assert.deepEqual(config.observability, { enabled: false });
  assert.deepEqual(config.assets, {
    directory: './dist-staging',
    binding: 'ASSETS',
    not_found_handling: 'single-page-application',
    run_worker_first: ['/api/*', '/booking/*'],
  });
  assert.deepEqual(config.d1_databases, [
    {
      binding: 'DB',
      database_name: 'servicelink-staging',
      database_id: 'd35cdae3-d1f6-47ee-bde6-15dfde6300c5',
      migrations_dir: '../d1/migrations',
    },
  ]);
  // Binding names must match what worker/media.ts reads (env.MEDIA, env.IMAGES).
  assert.deepEqual(config.r2_buckets, [
    { binding: 'MEDIA', bucket_name: 'servicelink-staging-media-apac' },
  ]);
  assert.deepEqual(config.images, { binding: 'IMAGES' });
  assert.deepEqual(config.vars, {
    SL_ENVIRONMENT: 'staging',
    SL_BACKEND: 'd1',
    SL_BOOKINGS_ENABLED: 'true',
    SL_MEDIA_ENABLED: 'true',
  });
  const media = readFileSync(new URL('worker/media.ts', app), 'utf8');
  assert.match(media, /env\.MEDIA\b/);
  assert.match(media, /env\.IMAGES\b/);
});

test('D1 staging migrations_dir resolves to the committed 0001-0003 migrations', () => {
  const dir = new URL(config.d1_databases[0].migrations_dir + '/', app);
  assert.ok(existsSync(dir));
  const files = readdirSync(dir).filter((f) => f.endsWith('.sql'));
  for (const name of ['0001_sl_core.sql', '0002_sl_geography_seed.sql', '0003_sl_auth.sql'])
    assert.ok(files.includes(name), `${name} missing`);
});

test('D1 staging config carries no account id, origin, sender or secret', () => {
  assert.ok(!('account_id' in config));
  assert.doesNotMatch(raw, /\b[0-9a-f]{32}\b/i, 'looks like an account id');
  assert.doesNotMatch(raw, /workers\.dev/);
  assert.doesNotMatch(raw, /@[a-z0-9-]+\.[a-z]/i, 'looks like an email address');
  assert.doesNotMatch(raw, /sb_secret_|sb_publishable_|eyJ|supabase\.co/);
  for (const name of Object.keys(config.vars))
    assert.doesNotMatch(name, /SECRET|TOKEN|API_KEY|SL_APP_ORIGIN|BREVO_SENDER/);
});

test('parseJsonc keeps comment-like text inside strings and drops trailing commas', () => {
  assert.deepEqual(parseJsonc('{"a": "x//y,}", /* c */ "b": [1, 2, // z\n], }'), {
    a: 'x//y,}',
    b: [1, 2],
  });
});

const d1Browser = {
  VITE_DATA_BACKEND: 'd1',
  VITE_SL_BOOKINGS_ENABLED: 'true',
  VITE_SL_MEDIA_ENABLED: 'true',
  VITE_SL_ENVIRONMENT: 'staging',
};
const origin = 'https://servicelink-staging.example-sub.workers.dev';

test('validateStaging accepts the committed D1 config and a canonical origin', () => {
  assert.deepEqual(validateStaging(d1Browser, config), []);
  assert.deepEqual(validateStaging(d1Browser, config, { origin }), []);
});

test('validateStaging D1: VITE_SL_ENVIRONMENT must be exactly staging when present', () => {
  for (const bad of ['production', 'Staging', 'staging ', 'local', ''])
    assert.deepEqual(
      validateStaging({ ...d1Browser, VITE_SL_ENVIRONMENT: bad }, config),
      ['VITE_SL_ENVIRONMENT: must be staging.'],
      bad,
    );
  const { VITE_SL_ENVIRONMENT: _drop, ...withoutEnvironment } = d1Browser;
  assert.deepEqual(validateStaging(withoutEnvironment, config), []);
});

test('validateStaging D1 rejects Supabase keys, mismatched flags and wrong backend/environment', () => {
  for (const patch of [
    { VITE_SUPABASE_URL: 'https://slfixtureabcdefghijk.supabase.co' },
    { VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_x' },
    { VITE_SL_PROJECT_REF: 'slfixtureabcdefghijk' },
    { VITE_SL_BOOKINGS_ENABLED: 'false' },
    { VITE_SL_MEDIA_ENABLED: undefined },
    { VITE_SL_MEDIA_ENABLED: 'yes' },
    { VITE_EXTRA: 'x' },
    { VITE_SL_TOKEN_SECRET: 'x'.repeat(40) },
  ])
    assert.ok(validateStaging({ ...d1Browser, ...patch }, config).length, JSON.stringify(patch));
  for (const vars of [
    { SL_ENVIRONMENT: 'production' },
    { SL_BACKEND: 'supabase' },
    { SL_BACKEND: undefined },
    { SL_TOKEN_SECRET: 'x' },
    { BREVO_API_KEY: 'x' },
    { CLOUDFLARE_API_TOKEN: 'x' },
  ])
    assert.ok(validateStaging(d1Browser, { ...config, vars: { ...config.vars, ...vars } }).length);
  assert.ok(validateStaging(d1Browser, { ...config, d1_databases: [] }).length);
  assert.ok(validateStaging(d1Browser, { ...config, d1_databases: [{ binding: 'OTHER' }] }).length);
});

test('validateStaging D1 allows media only with MEDIA and IMAGES bound', () => {
  const on = { ...d1Browser, VITE_SL_MEDIA_ENABLED: 'true' };
  const mediaOn = { ...config, vars: { ...config.vars, SL_MEDIA_ENABLED: 'true' } };
  assert.deepEqual(validateStaging(on, mediaOn), []);
  assert.ok(validateStaging(on, { ...mediaOn, r2_buckets: [] }).length);
  assert.ok(validateStaging(on, { ...mediaOn, images: undefined }).length);
});

test('validateStaging D1 refuses non-canonical origins', () => {
  for (const bad of [
    origin + '/',
    origin + '/login',
    'http://servicelink-staging.example-sub.workers.dev',
    'https://servicelink-demo.example-sub.workers.dev',
    'https://servicelink-staging.Example.workers.dev',
    'https://servicelink-staging.a.b.workers.dev',
    'https://app.advisorlink.invalid',
    '',
  ]) {
    assert.ok(validateStaging(d1Browser, config, { origin: bad }).length, bad);
    assert.ok(
      validateStaging(d1Browser, { ...config, vars: { ...config.vars, SL_APP_ORIGIN: bad } })
        .length,
    );
  }
});

test('validateStaging rejects backends other than supabase and d1', () => {
  for (const backend of ['local', 'demo', '', undefined])
    assert.ok(validateStaging({ ...d1Browser, VITE_DATA_BACKEND: backend }, config).length);
});

test('validateStaging D1 rejects flags that match each other but are not true/false', () => {
  for (const bad of ['yes', '1', 'TRUE', ''])
    assert.ok(
      validateStaging(
        { ...d1Browser, VITE_SL_MEDIA_ENABLED: bad },
        { ...config, vars: { ...config.vars, SL_MEDIA_ENABLED: bad } },
      ).length,
      bad,
    );
});

// The two build tests below share dist-staging with the positive build test, so they live in
// this file (node --test runs files in parallel but tests within a file in order).
const runBuild = (extraEnv: Record<string, string>) =>
  spawnSync(process.execPath, ['scripts/build-staging-d1.mjs'], {
    cwd: fileURLToPath(app),
    encoding: 'utf8',
    env: { ...process.env, ...extraEnv },
  });

test('build:staging-d1 rejects output that contains a secret env value and removes it', () => {
  // A fake "secret" whose value is guaranteed to appear in index.html.
  const build = runBuild({ SL_TESTONLY_FAKE_API_KEY: 'Service Link · Digital Sambal' });
  assert.equal(build.status, 1, build.stdout);
  assert.match(build.stderr, /Build rejected: .* contains a credential/);
  assert.doesNotMatch(build.stderr + build.stdout, /Service Link · Digital Sambal/);
  assert.ok(!existsSync(new URL('dist-staging/', app)), 'rejected output must be deleted');
});

test('build:staging-d1 rejects credential-shaped text in any output file', () => {
  // public/ is copied verbatim into dist-staging, so a probe there reaches the scan.
  for (const probe of ['sb_secret_TESTONLY', 'eyJTESTONLY', 'https://slfixtureabcdefghijk.supabase.co']) {
    const file = new URL('public/zz-credential-probe.txt', app);
    writeFileSync(file, probe);
    try {
      const build = runBuild({});
      assert.equal(build.status, 1, probe);
      assert.match(build.stderr, /Build rejected: zz-credential-probe\.txt/, probe);
      assert.ok(!existsSync(new URL('dist-staging/', app)), probe);
    } finally {
      rmSync(file, { force: true });
    }
  }
});

test('build:staging-d1 ignores Supabase values from .env.staging.local', (t) => {
  const envFile = new URL('.env.staging.local', app);
  if (existsSync(envFile)) return t.skip('a real .env.staging.local exists; not overwriting it');
  writeFileSync(
    envFile,
    'VITE_SUPABASE_URL=https://slfixtureabcdefghijk.supabase.co\n' +
      'VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_fixture\nVITE_SL_PROJECT_REF=slfixtureabcdefghijk\n',
  );
  try {
    const build = runBuild({});
    assert.equal(build.status, 0, build.stderr);
    for (const entry of readdirSync(new URL('dist-staging/', app), {
      recursive: true,
      withFileTypes: true,
    }).filter((e) => e.isFile()))
      assert.doesNotMatch(
        readFileSync(`${entry.parentPath}/${entry.name}`, 'utf8'),
        /slfixtureabcdefghijk|sb_publishable_fixture/,
        entry.name,
      );
  } finally {
    rmSync(envFile, { force: true });
  }
});

test('build:staging-d1 output has no Supabase or credential text and a self-only CSP', () => {
  const build = spawnSync(process.execPath, ['scripts/build-staging-d1.mjs'], {
    cwd: fileURLToPath(app),
    encoding: 'utf8',
  });
  assert.equal(build.status, 0, build.stderr);
  const out = new URL('dist-staging/', app);
  const files = readdirSync(out, { recursive: true, withFileTypes: true }).filter((e) =>
    e.isFile(),
  );
  assert.ok(files.length > 2);
  for (const entry of files) {
    const text = readFileSync(`${entry.parentPath}/${entry.name}`, 'utf8');
    assert.doesNotMatch(text, /supabase\.co|sb_secret_|eyJ/, entry.name);
  }
  const headers = readFileSync(new URL('_headers', out), 'utf8');
  assert.match(headers, /X-Robots-Tag: noindex/);
  const csp = headers.match(/Content-Security-Policy: (.*)/)?.[1] ?? '';
  assert.match(csp, /connect-src 'self';/);
  assert.doesNotMatch(csp, /supabase/);
  assert.equal(readFileSync(new URL('robots.txt', out), 'utf8'), 'User-agent: *\nDisallow: /\n');
});

// D1 production build. These live here, not in production-config.test.ts, because both builds run
// tsc -b and share public/ (the probe test above writes into it); tests in one file run in order.
const prodOut = new URL('dist-production/', app);
const runProdBuild = (args: string[], extraEnv: Record<string, string> = {}) =>
  spawnSync(process.execPath, ['scripts/build-production-d1.mjs', ...args], {
    cwd: fileURLToPath(app),
    encoding: 'utf8',
    env: { ...process.env, ...extraEnv },
  });
const placeholderError =
  'd1_databases: database_id is still the all-zero placeholder. Create the servicelink-production D1 database in Cloudflare and put its id in app/wrangler.production-d1.jsonc.';
const committedProdRaw = () => readFileSync(new URL('wrangler.production-d1.jsonc', app), 'utf8');
const committedProdId = () =>
  readJsonc(new URL('wrangler.production-d1.jsonc', app)).d1_databases[0].database_id as string;
/** The committed production config with its D1 id swapped for `id`, written to a temp file. */
function withProdConfigId(id: string, fn: (path: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'sl-prod-config-'));
  const path = join(dir, 'wrangler.production-d1.jsonc');
  const current = committedProdId();
  assert.ok(committedProdRaw().includes(`"${current}"`));
  writeFileSync(path, committedProdRaw().replace(`"${current}"`, `"${id}"`));
  try {
    fn(path);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
/** The committed production config with a fake, real-shaped D1 id. */
const withFilledProdConfig = (fn: (path: string) => void) =>
  withProdConfigId('11111111-2222-4333-8444-555555555555', fn);

test('build:production-d1 refuses the all-zero placeholder database id and builds nothing', () => {
  withProdConfigId('00000000-0000-0000-0000-000000000000', (path) => {
    rmSync(prodOut, { recursive: true, force: true });
    const build = runProdBuild([path]);
    assert.equal(build.status, 1, build.stdout);
    assert.equal(build.stderr.trim(), placeholderError);
    assert.ok(!existsSync(prodOut), 'no dist-production may be created');
  });
});

test('build:production-d1 on the committed config: refused until the real id lands, then builds', () => {
  rmSync(prodOut, { recursive: true, force: true });
  const id = committedProdId();
  const build = runProdBuild([]);
  if (id === '00000000-0000-0000-0000-000000000000') {
    assert.equal(build.status, 1, build.stdout);
    assert.equal(build.stderr.trim(), placeholderError);
    assert.ok(!existsSync(prodOut), 'no dist-production may be created');
  } else {
    assert.notEqual(id, 'd35cdae3-d1f6-47ee-bde6-15dfde6300c5');
    assert.equal(build.status, 0, build.stderr);
    assert.ok(existsSync(new URL('_headers', prodOut)));
    rmSync(prodOut, { recursive: true, force: true });
  }
});

test('build:production-d1 rejects output that contains a secret env value and removes it', () => {
  withFilledProdConfig((path) => {
    const build = runProdBuild([path], { SL_TESTONLY_FAKE_API_KEY: 'Service Link · Digital Sambal' });
    assert.equal(build.status, 1, build.stdout);
    assert.match(build.stderr, /Build rejected: .* contains a credential/);
    assert.doesNotMatch(build.stderr + build.stdout, /Service Link · Digital Sambal/);
    assert.ok(!existsSync(prodOut), 'rejected output must be deleted');
  });
});

test('build:production-d1 with a filled-in id: noindex, self-only CSP, no credentials', () => {
  withFilledProdConfig((path) => {
    const build = runProdBuild([path]);
    assert.equal(build.status, 0, build.stderr);
    assert.match(build.stdout, /D1 production build ready in dist-production/);
    const files = readdirSync(prodOut, { recursive: true, withFileTypes: true }).filter((e) =>
      e.isFile(),
    );
    assert.ok(files.length > 2);
    for (const entry of files) {
      const text = readFileSync(`${entry.parentPath}/${entry.name}`, 'utf8');
      assert.doesNotMatch(text, /supabase\.co|sb_secret_|eyJ/, entry.name);
      // No staging infrastructure name or id. (The word "staging" itself still appears: the
      // banner text is a key in the shared translations, though production never renders it.)
      assert.doesNotMatch(
        text,
        /servicelink-staging|d35cdae3-d1f6-47ee-bde6-15dfde6300c5|staging-media-apac/,
        entry.name,
      );
    }
    const headers = readFileSync(new URL('_headers', prodOut), 'utf8');
    assert.match(headers, /X-Robots-Tag: noindex, nofollow/);
    const csp = headers.match(/Content-Security-Policy: (.*)/)?.[1] ?? '';
    assert.match(csp, /default-src 'self';/);
    assert.match(csp, /connect-src 'self';/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.doesNotMatch(csp, /supabase/);
    assert.equal(
      readFileSync(new URL('robots.txt', prodOut), 'utf8'),
      'User-agent: *\nDisallow: /\n',
    );
  });
  rmSync(prodOut, { recursive: true, force: true });
});

// Tester gap test: mirrors 'build:staging-d1 ignores Supabase values from .env.staging.local'.
// Without the explicit empty VITE_SUPABASE_* values in build-production-d1.mjs, Vite's
// --mode production would inline these and the build would be rejected or leak them.
test('build:production-d1 ignores Supabase and backend values from .env.production(.local)', (t) => {
  const envFiles = ['.env.production', '.env.production.local'].map((f) => new URL(f, app));
  if (envFiles.some((f) => existsSync(f)))
    return t.skip('a real .env.production(.local) exists; not overwriting it');
  for (const f of envFiles)
    writeFileSync(
      f,
      'VITE_SUPABASE_URL=https://slfixtureabcdefghijk.supabase.co\n' +
        'VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_fixture\nVITE_SL_PROJECT_REF=slfixtureabcdefghijk\n' +
        'VITE_DATA_BACKEND=supabase\nVITE_SL_BOOKINGS_ENABLED=false\nVITE_SL_MEDIA_ENABLED=false\n',
    );
  try {
    withFilledProdConfig((path) => {
      const build = runProdBuild([path]);
      assert.equal(build.status, 0, build.stderr);
      const files = readdirSync(prodOut, { recursive: true, withFileTypes: true }).filter((e) =>
        e.isFile(),
      );
      for (const entry of files)
        assert.doesNotMatch(
          readFileSync(`${entry.parentPath}/${entry.name}`, 'utf8'),
          /slfixtureabcdefghijk|sb_publishable_fixture/,
          entry.name,
        );
    });
  } finally {
    for (const f of envFiles) rmSync(f, { force: true });
    rmSync(prodOut, { recursive: true, force: true });
  }
});

// Staging banner: on for staging, off for production. The text itself stays in every bundle as a
// translation key (src/i18n/bm.json), so these look for the t('...') calls that render it. Vite
// inlines VITE_SL_ENVIRONMENT and drops those calls when the banner is off.
const bannerCalls = [
  /\(\s*["'`]Service Link staging["'`]\s*\)/,
  /\(\s*["'`]Use fictional details only\. Do not send real money or messages during testing\.["'`]\s*\)/,
];
const bundleJs = (dir: string) => {
  const files = readdirSync(dir, { recursive: true, withFileTypes: true }).filter(
    (e) => e.isFile() && e.name.endsWith('.js'),
  );
  assert.ok(files.length > 0, 'no JS in the build');
  return files.map((e) => readFileSync(`${e.parentPath}/${e.name}`, 'utf8')).join('\n');
};

test('build:staging-d1 renders the staging banner', () => {
  const build = runBuild({ VITE_SL_ENVIRONMENT: 'production' }); // a stray shell value is ignored
  assert.equal(build.status, 0, build.stderr);
  const js = bundleJs(fileURLToPath(new URL('dist-staging/', app)));
  for (const call of bannerCalls) assert.match(js, call);
});

test('build:production-d1 does not render the staging banner', () => {
  withFilledProdConfig((path) => {
    const build = runProdBuild([path], { VITE_SL_ENVIRONMENT: 'staging' });
    assert.equal(build.status, 0, build.stderr);
    const js = bundleJs(fileURLToPath(prodOut));
    for (const call of bannerCalls) assert.ok(!call.test(js), String(call));
  });
  rmSync(prodOut, { recursive: true, force: true });
});

test('a non-local build that does not set VITE_SL_ENVIRONMENT keeps the staging banner', () => {
  const out = mkdtempSync(join(tmpdir(), 'sl-banner-default-'));
  try {
    const env: NodeJS.ProcessEnv = { ...process.env, VITE_DATA_BACKEND: 'd1' };
    delete env.VITE_SL_ENVIRONMENT;
    const build = spawnSync(
      process.execPath,
      ['node_modules/vite/bin/vite.js', 'build', '--mode', 'banner-default', '--outDir', out],
      { cwd: fileURLToPath(app), encoding: 'utf8', env },
    );
    assert.equal(build.status, 0, build.stderr);
    const js = bundleJs(out);
    for (const call of bannerCalls) assert.match(js, call);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
