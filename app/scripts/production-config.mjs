import { parseJsonc, readJsonc } from './staging-config.mjs';
export { parseJsonc, readJsonc };

// D1 production config checks. Separate from validateD1Staging on purpose: production has a fixed
// custom-domain origin, its own D1 database and R2 bucket, and must never point at staging.
export const PRODUCTION_ORIGIN = 'https://serviceapp.digitalsambal.space';
export const PLACEHOLDER_D1_ID = '00000000-0000-0000-0000-000000000000';
export const STAGING_D1_ID = 'd35cdae3-d1f6-47ee-bde6-15dfde6300c5';
export const STAGING_BUCKET = 'servicelink-staging-media-apac';
const PRODUCTION_BUCKET = 'servicelink-production-media-apac';
const d1Id = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const secretLikeName = (name) => /SECRET|TOKEN/.test(name) || name === 'BREVO_API_KEY';

/**
 * `config` is the parsed wrangler.production-d1.jsonc. The browser build carries only the backend
 * choice, the two feature flags and the environment name. Returns a de-duplicated list of
 * errors (empty when valid).
 */
export function validateD1Production(browser, config) {
  const errors = [];
  const vars = config?.vars ?? {};
  const allowed = new Set([
    'VITE_DATA_BACKEND',
    'VITE_SL_BOOKINGS_ENABLED',
    'VITE_SL_MEDIA_ENABLED',
    'VITE_SL_ENVIRONMENT',
  ]);
  for (const [key, raw] of Object.entries(browser ?? {})) {
    if (!key.startsWith('VITE_')) continue;
    const value = typeof raw === 'string' ? raw : '';
    if (/SUPABASE|PROJECT_REF/.test(key))
      errors.push(`${key}: Supabase settings must not reach the D1 production build.`);
    else if (!allowed.has(key)) errors.push(`${key}: unreviewed browser variable.`);
    if (/SECRET|SERVICE_ROLE|TOKEN/.test(key) || /sb_secret_|eyJ/.test(value))
      errors.push(`${key}: server credentials must never enter the browser build.`);
  }
  if (browser?.VITE_DATA_BACKEND !== 'd1') errors.push('VITE_DATA_BACKEND: must be d1.');
  if (browser?.VITE_SL_ENVIRONMENT !== undefined && browser.VITE_SL_ENVIRONMENT !== 'production')
    errors.push('VITE_SL_ENVIRONMENT: must be production.');
  for (const suffix of ['BOOKINGS', 'MEDIA']) {
    const front = `VITE_SL_${suffix}_ENABLED`,
      back = `SL_${suffix}_ENABLED`;
    if (!['true', 'false'].includes(browser?.[front]) || browser[front] !== vars[back])
      errors.push(`${front} / ${back}: use matching explicit true/false flags.`);
  }
  if (config?.name !== 'servicelink-production')
    errors.push('name: the Worker must be servicelink-production.');
  if (config?.assets?.directory !== './dist-production')
    errors.push('assets.directory: must be ./dist-production.');
  if (config && 'account_id' in config)
    errors.push('account_id: keep the account id out of the config (it comes from the environment).');
  if (vars.SL_ENVIRONMENT !== 'production') errors.push('SL_ENVIRONMENT: must be production.');
  if (vars.SL_BACKEND !== 'd1') errors.push('SL_BACKEND: must be d1.');
  if (vars.SL_APP_ORIGIN !== PRODUCTION_ORIGIN)
    errors.push(`SL_APP_ORIGIN: must be exactly ${PRODUCTION_ORIGIN}.`);
  for (const name of Object.keys(vars))
    if (secretLikeName(name)) errors.push(`${name}: secrets belong in Worker secrets, not vars.`);
  const dbs = config?.d1_databases;
  if (!Array.isArray(dbs) || dbs.length !== 1)
    errors.push('d1_databases: exactly one database (DB) is required.');
  const db = Array.isArray(dbs) ? dbs[0] : undefined;
  if (db?.binding !== 'DB') errors.push('d1_databases: the DB binding is required.');
  if (db?.database_name !== 'servicelink-production')
    errors.push('d1_databases: database_name must be servicelink-production.');
  const id = db?.database_id;
  if (typeof id !== 'string' || !d1Id.test(id))
    errors.push('d1_databases: database_id must be a lowercase D1 database UUID.');
  if (id === PLACEHOLDER_D1_ID)
    errors.push(
      'd1_databases: database_id is still the all-zero placeholder. Create the servicelink-production D1 database in Cloudflare and put its id in app/wrangler.production-d1.jsonc.',
    );
  if (id === STAGING_D1_ID)
    errors.push('d1_databases: this is the staging database id; production must use its own database.');
  if (vars.SL_MEDIA_ENABLED === 'true') {
    const media = config?.r2_buckets?.find((b) => b?.binding === 'MEDIA');
    if (!media || config?.images?.binding !== 'IMAGES')
      errors.push('SL_MEDIA_ENABLED: true requires the MEDIA (R2) and IMAGES bindings.');
    if (media && media.bucket_name !== PRODUCTION_BUCKET)
      errors.push(`r2_buckets: MEDIA must use ${PRODUCTION_BUCKET}.`);
  }
  if (config?.r2_buckets?.some((b) => b?.bucket_name === STAGING_BUCKET))
    errors.push('r2_buckets: this is the staging bucket; production must use its own bucket.');
  if (/staging/i.test(JSON.stringify(config ?? {})))
    errors.push('config: production config must not reference staging anywhere.');
  return [...new Set(errors)];
}
