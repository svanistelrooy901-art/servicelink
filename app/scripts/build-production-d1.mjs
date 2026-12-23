import { spawnSync } from 'node:child_process';
import { readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readJsonc, validateD1Production } from './production-config.mjs';

// D1 production build. Needs no .env file: the backend is forced to d1 and the feature flags are
// copied from wrangler.production-d1.jsonc, so the browser and the Worker always agree.
// An optional first argument names another config file to check (used by the offline tests).
const root = new URL('../', import.meta.url);
const output = new URL('dist-production/', root);
const configUrl = process.argv[2]
  ? pathToFileURL(resolve(process.argv[2]))
  : new URL('wrangler.production-d1.jsonc', root);
const config = readJsonc(configUrl);
const browser = {
  VITE_DATA_BACKEND: 'd1',
  VITE_SL_BOOKINGS_ENABLED: config.vars?.SL_BOOKINGS_ENABLED,
  VITE_SL_MEDIA_ENABLED: config.vars?.SL_MEDIA_ENABLED,
  VITE_SL_ENVIRONMENT: 'production',
};
const errors = validateD1Production(browser, config);
if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
const env = { ...process.env };
for (const key of Object.keys(env)) if (key.startsWith('VITE_')) delete env[key];
// Explicit empty values beat any .env.production(.local) file Vite would load for --mode production.
Object.assign(env, browser, {
  VITE_SUPABASE_URL: '',
  VITE_SUPABASE_PUBLISHABLE_KEY: '',
  VITE_SL_PROJECT_REF: '',
});
await rm(output, { force: true, recursive: true });
try {
  for (const args of [
    ['node_modules/typescript/bin/tsc', '-b'],
    ['node_modules/vite/bin/vite.js', 'build', '--mode', 'production', '--outDir', 'dist-production'],
  ]) {
    const result = spawnSync(process.execPath, args, {
      cwd: fileURLToPath(root),
      env,
      stdio: 'inherit',
    });
    if (result.error || result.status !== 0) throw new Error('D1 production compilation failed.');
  }
  // Reject the build if anything secret-shaped or Supabase-bound reached the browser output.
  const secretValues = Object.entries(process.env)
    .filter(([name, value]) => /SECRET|TOKEN|API_KEY/.test(name) && value && value.length >= 8)
    .map(([, value]) => value);
  const files = (await readdir(output, { recursive: true, withFileTypes: true })).filter((e) =>
    e.isFile(),
  );
  for (const entry of files) {
    const bytes = await readFile(new URL(`${entry.parentPath}/${entry.name}`, 'file://'), 'utf8');
    if (
      /sb_secret_|eyJ|supabase\.co/.test(bytes) ||
      secretValues.some((value) => bytes.includes(value))
    )
      throw new Error(`Build rejected: ${entry.name} contains a credential or Supabase reference.`);
  }
  await writeFile(
    new URL('_headers', output),
    `/*
  X-Robots-Tag: noindex, nofollow
  Referrer-Policy: no-referrer
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'
/booking/*
  Cache-Control: no-store
`,
  );
  await writeFile(new URL('robots.txt', output), 'User-agent: *\nDisallow: /\n');
  console.log(
    'D1 production build ready in dist-production (backend d1, no Supabase or server keys). Nothing deployed.',
  );
} catch (error) {
  await rm(output, { force: true, recursive: true });
  console.error(error instanceof Error ? error.message : 'D1 production build failed.');
  process.exitCode = 1;
}
