// Offline checks for the D1 production Worker config and the environment gate. Nothing here calls
// Cloudflare. The production build tests live in staging-d1-config.test.ts (shared public/ files).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { configured, handle, type Env } from '../worker/index.ts';
import {
  PLACEHOLDER_D1_ID,
  PRODUCTION_ORIGIN,
  STAGING_BUCKET,
  STAGING_D1_ID,
  readJsonc,
  validateD1Production,
  // @ts-ignore Node-side build module is deliberately separate from browser/Worker code.
} from '../scripts/production-config.mjs';

const app = new URL('../', import.meta.url);
const configUrl = new URL('wrangler.production-d1.jsonc', app);
const raw = readFileSync(configUrl, 'utf8');
const config = readJsonc(configUrl);

const d1Env = (SL_ENVIRONMENT: string | undefined) =>
  ({
    SL_ENVIRONMENT,
    SL_BACKEND: 'd1',
    SL_APP_ORIGIN: PRODUCTION_ORIGIN,
    SL_TOKEN_SECRET: 'token-test-only-'.repeat(3),
    SL_RATE_SECRET: 'rate-test-only-'.repeat(3),
    SL_BOOKINGS_ENABLED: 'true',
    SL_MEDIA_ENABLED: 'true',
    DB: {},
    ASSETS: { fetch: async () => new Response('fixture') },
  }) as unknown as Env;

test('configured() accepts staging and production, nothing else', () => {
  for (const name of ['staging', 'production']) assert.doesNotThrow(() => configured(d1Env(name)), name);
  for (const name of ['prod', 'Production', 'PRODUCTION', 'production ', '', undefined, 'demo', 'local'])
    assert.throws(
      () => configured(d1Env(name)),
      (e: any) => e.status === 503 && e.message === 'Service Link staging is not configured.',
      String(name),
    );
});

test('configured() still needs long secrets and the DB binding in production', () => {
  assert.throws(() => configured({ ...d1Env('production'), SL_TOKEN_SECRET: 'short' }));
  assert.throws(() => configured({ ...d1Env('production'), SL_RATE_SECRET: undefined } as any));
  assert.throws(() => configured({ ...d1Env('production'), SL_APP_ORIGIN: '' }));
  assert.throws(() => configured({ ...d1Env('production'), DB: undefined } as any));
});

test('production Worker: health reports production; API locked to the custom domain', async () => {
  const env = d1Env('production');
  const health = await handle(new Request(`${PRODUCTION_ORIGIN}/api/health`), env);
  assert.deepEqual(await health.json(), { environment: 'production', bookings: true, media: true });
  // What the two workflow smoke tests expect: 401 on the custom domain, 403 on workers.dev.
  const onDomain = await handle(new Request(`${PRODUCTION_ORIGIN}/api/profile/workspace`), env);
  assert.equal(onDomain.status, 401);
  const onWorkersDev = await handle(
    new Request('https://servicelink-production.fixture-sub.workers.dev/api/profile/workspace'),
    env,
  );
  assert.equal(onWorkersDev.status, 403);
});

test('committed production config: servicelink-production, own D1/R2, fixed origin', () => {
  assert.equal(config.name, 'servicelink-production');
  assert.equal(config.main, 'worker/index.ts');
  assert.equal(config.compatibility_date, '2026-10-25');
  assert.equal(config.workers_dev, true);
  assert.equal(config.preview_urls, false);
  assert.deepEqual(config.observability, { enabled: false });
  assert.deepEqual(config.assets, {
    directory: './dist-production',
    binding: 'ASSETS',
    not_found_handling: 'single-page-application',
    run_worker_first: ['/api/*', '/booking/*'],
  });
  // The id starts as the all-zero placeholder and is later replaced by the real one (go-live
  // step 2); both states must keep the suite green. See the committed-id test further down.
  assert.equal(config.d1_databases.length, 1);
  const { database_id, ...db } = config.d1_databases[0];
  assert.deepEqual(db, {
    binding: 'DB',
    database_name: 'servicelink-production',
    migrations_dir: '../d1/migrations',
  });
  assert.match(database_id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  assert.notEqual(database_id, STAGING_D1_ID);
  assert.deepEqual(config.r2_buckets, [
    { binding: 'MEDIA', bucket_name: 'servicelink-production-media-apac' },
  ]);
  assert.deepEqual(config.images, { binding: 'IMAGES' });
  assert.deepEqual(config.vars, {
    SL_ENVIRONMENT: 'production',
    SL_BACKEND: 'd1',
    SL_APP_ORIGIN: 'https://serviceapp.digitalsambal.space',
    SL_BOOKINGS_ENABLED: 'true',
    SL_MEDIA_ENABLED: 'true',
  });
});

test('committed production config never mentions staging and holds no account id, email or secret', () => {
  assert.doesNotMatch(raw, /staging/i);
  assert.ok(!('account_id' in config));
  assert.doesNotMatch(raw, /\b[0-9a-f]{32}\b/i, 'looks like an account id');
  assert.doesNotMatch(raw, /@[a-z0-9-]+\.[a-z]/i, 'looks like an email address');
  assert.doesNotMatch(raw, /sb_secret_|sb_publishable_|eyJ|supabase\.co/);
  for (const name of Object.keys(config.vars))
    assert.doesNotMatch(name, /SECRET|TOKEN|API_KEY|BREVO_SENDER/);
});

const browser = {
  VITE_DATA_BACKEND: 'd1',
  VITE_SL_BOOKINGS_ENABLED: 'true',
  VITE_SL_MEDIA_ENABLED: 'true',
  VITE_SL_ENVIRONMENT: 'production',
};
const realId = '11111111-2222-4333-8444-555555555555';
const filled = {
  ...config,
  d1_databases: [{ ...config.d1_databases[0], database_id: realId }],
};
const withVars = (vars: Record<string, unknown>) => ({ ...filled, vars: { ...filled.vars, ...vars } });

const placeholderError =
  'd1_databases: database_id is still the all-zero placeholder. Create the servicelink-production D1 database in Cloudflare and put its id in app/wrangler.production-d1.jsonc.';

test('validateD1Production: placeholder id gives exactly the placeholder error', () => {
  const placeholder = {
    ...filled,
    d1_databases: [{ ...filled.d1_databases[0], database_id: PLACEHOLDER_D1_ID }],
  };
  assert.deepEqual(validateD1Production(browser, placeholder), [placeholderError]);
});

test('validateD1Production on the committed config: placeholder error until the real id lands', () => {
  const id = config.d1_databases[0].database_id;
  if (id === PLACEHOLDER_D1_ID)
    assert.deepEqual(validateD1Production(browser, config), [placeholderError]);
  else {
    assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    assert.notEqual(id, STAGING_D1_ID);
    assert.deepEqual(validateD1Production(browser, config), []);
  }
});

test('validateD1Production: a filled-in real-shaped id is accepted', () => {
  assert.deepEqual(validateD1Production(browser, filled), []);
});

test('validateD1Production: staging database, bucket and environment are refused', () => {
  const stagingDb = validateD1Production(browser, {
    ...filled,
    d1_databases: [{ ...filled.d1_databases[0], database_id: STAGING_D1_ID }],
  });
  assert.ok(
    stagingDb.includes(
      'd1_databases: this is the staging database id; production must use its own database.',
    ),
  );
  assert.ok(
    validateD1Production(browser, {
      ...filled,
      r2_buckets: [{ binding: 'MEDIA', bucket_name: STAGING_BUCKET }],
    }).length,
  );
  assert.ok(
    validateD1Production(browser, withVars({ SL_ENVIRONMENT: 'staging' })).includes(
      'SL_ENVIRONMENT: must be production.',
    ),
  );
  for (const env of ['prod', 'Production', '', undefined])
    assert.ok(validateD1Production(browser, withVars({ SL_ENVIRONMENT: env })).length, String(env));
  // Any other mention of staging anywhere in the config is refused too.
  assert.ok(
    validateD1Production(browser, {
      ...filled,
      d1_databases: [{ ...filled.d1_databases[0], migrations_dir: '../staging/migrations' }],
    }).length,
  );
});

test('validateD1Production: origin must be exactly the custom domain', () => {
  for (const bad of [
    PRODUCTION_ORIGIN + '/',
    PRODUCTION_ORIGIN + '/login',
    'http://serviceapp.digitalsambal.space',
    'https://servicelink-production.fixture-sub.workers.dev',
    'https://SERVICELINK.digitalsambal.space',
    'https://serviceapp.digitalsambal.space.evil.example',
    '',
    undefined,
  ])
    assert.ok(validateD1Production(browser, withVars({ SL_APP_ORIGIN: bad })).length, String(bad));
  const { SL_APP_ORIGIN: _drop, ...noOrigin } = filled.vars;
  assert.ok(validateD1Production(browser, { ...filled, vars: noOrigin }).length, 'missing origin');
});

test('validateD1Production: secret-shaped vars, backend and account id are refused', () => {
  for (const vars of [
    { SL_TOKEN_SECRET: 'x' },
    { SL_RATE_SECRET: 'x' },
    { BREVO_API_KEY: 'x' },
    { CLOUDFLARE_API_TOKEN: 'x' },
    { SL_BACKEND: 'supabase' },
    { SL_BACKEND: undefined },
  ])
    assert.ok(validateD1Production(browser, withVars(vars)).length, JSON.stringify(vars));
  assert.ok(
    validateD1Production(browser, { ...filled, account_id: '0123456789abcdef0123456789abcdef' })
      .length,
  );
});

test('validateD1Production: browser keys and flags', () => {
  for (const patch of [
    { VITE_SUPABASE_URL: 'https://slfixtureabcdefghijk.supabase.co' },
    { VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_x' },
    { VITE_SL_PROJECT_REF: 'slfixtureabcdefghijk' },
    { VITE_EXTRA: 'x' },
    { VITE_SL_TOKEN_SECRET: 'x'.repeat(40) },
    { VITE_DATA_BACKEND: 'supabase' },
    { VITE_DATA_BACKEND: undefined },
    { VITE_SL_BOOKINGS_ENABLED: 'false' },
    { VITE_SL_MEDIA_ENABLED: undefined },
    { VITE_SL_MEDIA_ENABLED: 'yes' },
  ])
    assert.ok(validateD1Production({ ...browser, ...patch }, filled).length, JSON.stringify(patch));
  for (const bad of ['yes', '1', 'TRUE', ''])
    assert.ok(
      validateD1Production(
        { ...browser, VITE_SL_MEDIA_ENABLED: bad },
        withVars({ SL_MEDIA_ENABLED: bad }),
      ).length,
      bad,
    );
});

test('validateD1Production: VITE_SL_ENVIRONMENT must be exactly production when present', () => {
  for (const bad of ['staging', 'Production', 'prod', 'production ', ''])
    assert.deepEqual(
      validateD1Production({ ...browser, VITE_SL_ENVIRONMENT: bad }, filled),
      ['VITE_SL_ENVIRONMENT: must be production.'],
      bad,
    );
  const { VITE_SL_ENVIRONMENT: _drop, ...withoutEnvironment } = browser;
  assert.deepEqual(validateD1Production(withoutEnvironment, filled), []);
});

test('validateD1Production: media needs the production MEDIA bucket and IMAGES', () => {
  assert.ok(validateD1Production(browser, { ...filled, r2_buckets: [] }).length);
  assert.ok(validateD1Production(browser, { ...filled, images: undefined }).length);
  assert.ok(
    validateD1Production(browser, {
      ...filled,
      r2_buckets: [{ binding: 'MEDIA', bucket_name: 'some-other-bucket' }],
    }).length,
  );
});

test('validateD1Production: D1 list, database name, id shape and Worker identity', () => {
  const db = filled.d1_databases[0];
  for (const d1_databases of [
    [],
    undefined,
    [db, { ...db, binding: 'DB2', database_name: 'servicelink-production-2' }],
    [{ ...db, binding: 'OTHER' }],
    [{ ...db, database_name: 'servicelink-prod' }],
    [{ ...db, database_id: 'not-a-uuid' }],
    [{ ...db, database_id: 'ABCDEF01-2222-4333-8444-555555555555' }],
  ])
    assert.ok(validateD1Production(browser, { ...filled, d1_databases }).length, JSON.stringify(d1_databases));
  assert.ok(validateD1Production(browser, { ...filled, name: 'servicelink' }).length);
  assert.ok(
    validateD1Production(browser, { ...filled, assets: { ...filled.assets, directory: './dist' } })
      .length,
  );
});
