# Independent Service Link staging setup

**Backend staging status (1 November 2026): not provisioned.** The owner-approved organization is Digital Sambal (Free). AL staging has been paused; the new Service Link Staging project is ACTIVE_HEALTHY. See PHASE_1_STATUS.md for the verified schema and remaining Auth/hosting setup. The browser-local Cloudflare demo is already hosted; that does not supply shared backend data. This workspace has no Cloudflare account authentication. No AdvisorLink project, bucket, Worker, merchant, secret or domain may be reused. This guide describes work still required, not completed configuration.

## Review locally now

From the repository root:

```sh
git fetch origin
git switch feat/sl-phase1-staging-readiness
cd app
npm ci
npm run dev -- --host 127.0.0.1 --port 5178
```

For the first checkout, use `git switch --track origin/feat/sl-phase1-staging-readiness` instead. Open `http://127.0.0.1:5178/login` and choose **Explore the demo**. Commands run inside `app`, where `package.json` lives. The default local mode uses fictional browser data and needs no cloud credentials. Review profile publication, gallery and the complete request → accept → report → verify flow in two tabs of the same browser.

```sh
npm run lint
npm test
npm run build
npm run worker:check
```

`worker:check` is a deploy dry-run. Browser suites are listed in [VALIDATION.md](VALIDATION.md). The cloud API integration tests exercise real SQL with mocked upstream services; they do not connect to an account.

## 1. Supabase resources and migrations

Use a new SL-only project once account capacity is available. Keep production deployment separate. Record the new project reference privately; never put server secrets in Git, `VITE_*` variables, screenshots or support logs.

For a fresh empty project, review and apply **all** `supabase/migrations/*.sql` in filename order. For the existing SL staging project, consult PHASE_1_STATUS.md first: all eight migrations are applied/registered; do not replay them. The final two migrations add the versioned booking API, private rate limiter and media registry. The booking foundation requires `btree_gist`. Do not cherry-pick only the media migration and do not apply them to AdvisorLink.

Run Supabase security/performance advisors against SL after applying. Check RLS, private-schema exposure, explicit grants and function search paths. Generate database types from this project before broadening direct client queries. Keep public signup email confirmation enabled and configure an appropriate test SMTP/sending policy without contacting real customers.

Auth Site URL must equal the exact frontend origin; allow `/auth/callback` and `/auth/recovery` there. Retain the confirmation-click callback template described in [INTEGRATION.md](INTEGRATION.md). Verify signup, confirmation, PKCE recovery, sign-out and expired links using agreed fictional test accounts before any external email tests.

## 2. Browser configuration

For the guarded cloud build, copy `app/.env.staging.example` to `app/.env.staging.local`, then fill only SL publishable values:

```dotenv
VITE_DATA_BACKEND=supabase
VITE_SUPABASE_URL=https://YOUR_NEW_SL_REF.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_YOUR_SL_KEY
VITE_SL_PROJECT_REF=YOUR_NEW_SL_REF
VITE_SL_BOOKINGS_ENABLED=false
VITE_SL_MEDIA_ENABLED=false
```

The reference is the exact 20-character project ref. URL and ref must match. These values are embedded at build time; rebuild after changing them. Enable each browser flag only when its server routes and dependencies are ready. A frontend flag does not enable the server gate.

## 3. Worker configuration and secrets

`app/wrangler.jsonc` targets only `servicelink-staging`. API and private booking routes run the Worker first. `workers_dev`, preview URLs, observability and both feature gates are disabled. It is not the deployed config: the hosted `servicelink-staging` Worker now runs the D1 backend from `app/wrangler.staging-d1.jsonc` through a manual GitHub workflow (see [D1 staging deploy](#d1-staging-deploy)).

For local cloud-connected review, copy `.dev.vars.example` to `.dev.vars` inside `app` and supply:

| Variable | Value |
| --- | --- |
| `SL_ENVIRONMENT` | `staging` (this Worker rejects production) |
| `SL_APP_ORIGIN` | Exact origin, e.g. `http://localhost:8787`, with no trailing slash |
| `SL_PROJECT_REF`, `SUPABASE_URL` | The new, matching SL project |
| `SUPABASE_PUBLISHABLE_KEY` | SL publishable key |
| `SUPABASE_SECRET_KEY` | Server-only SL secret key; never a browser variable |
| `SL_TOKEN_SECRET`, `SL_RATE_SECRET` | Two independent random secrets, each at least 32 bytes |
| `SL_BOOKINGS_ENABLED`, `SL_MEDIA_ENABLED` | Initially `false`; enable separately after configuration |

Retain the token key for outstanding request retries. Existing customer tokens are stored only as hashes in SQL; changing this key changes the token derived for a retry. Rotating the rate key resets rate identifiers. Manage deployed secrets in the account secret store, not plaintext checked-in configuration.

After configuration, build the cloud bundle and serve assets plus API on one origin:

```sh
npm run build
npm run dev:worker -- --port 8787
```

Open the exact configured origin. Vite's development server has no API proxy; use the Worker for cloud-connected review. `/api/health` reports configured flags, not database/media readiness. A health response alone is not an acceptance test. An unconfigured API must fail closed with a safe error.

For a later staging deployment, set SL-only origin/project/publishable vars and server secrets, configure the exact SL hostname and Auth redirects, then explicitly choose the deployment target. Do not enable a billable tier or publish production as part of filling these files. Cloudflare login/target provisioning and the actual staging upload remain outstanding.

## 4. Optional R2 and Images bindings

Review `wrangler.media.example.jsonc`; it is not the active configuration. The D1 staging config binds the independent **private** `servicelink-staging-media-apac` R2 bucket (APAC location hint) as `MEDIA`, with `IMAGES` alongside, and turns media on (`SL_MEDIA_ENABLED=true`) for owner UAT with fictional photos only. The bucket must exist before the next deploy. The older `servicelink-staging-media` bucket (ENAM, created 1 Dec 2026) is no longer bound; Mamu deletes it from the Cloudflare dashboard after the deploy is checked. Disable public bucket access; all reads go through the authorization Worker. No signed URL or object key belongs in a profile.

The `IMAGES` binding provides server-side image decoding/re-encoding. Transformations have separate usage billing in addition to R2/Workers; confirm account availability/cost before activation. If unavailable, leave uploads disabled. Do not substitute browser-only validation for the server step.

After configuring both bindings, enable `SL_MEDIA_ENABLED` and rebuild with `VITE_SL_MEDIA_ENABLED=true`. Local inline demo photos are intentionally rejected by hosted SQL: upload them anew through the owner's media route. No user-data import or local-to-cloud transfer is implemented. Test batch-failure cleanup, owner-only drafts, publish/unpublish, cached/downloaded-image limitations, quota handling and the owner-only cleanup endpoint.

## 5. Hosted acceptance before pilot

Use two provider accounts, an anonymous customer and separate browser/device sessions with fictional details. Do not send real money, receipts or WhatsApp messages.

1. Verify actual Auth and independent draft/public storage. Anonymous/cross-owner reads must not reveal drafts, contacts, tokens or payment data.
2. Enable bookings on both server and browser. Make a request, retry it, test a wrong proof/token, accept it, report payment and explicitly verify as provider. Owner responses must not include the private customer token.
3. Race two acceptances from genuinely concurrent connections for one slot; exactly one may reserve it. Test buffers, shared services, blocks/manual entries, date ranges, stale revisions, expiry and late payment reports without reactivating capacity.
4. Verify R2/Images with actual JPG/PNG/WebP inputs, invalid/corrupt content, ownership/purpose substitution, eight-picture gallery, private QR access and unpublish. Check response headers and edge caching.
5. Run hosted advisors, inspect redacted logs and measure DB/R2/Images/Worker usage. Never log Authorization headers, request bodies, guest URLs or tokens. Keep staging notices and noindex/private-page headers.

The current embedded tests do not replace this list. Refer Me, reviews, membership lifecycle and optional gateway remain later work; SL membership and customers paying freelancers must stay separate.


## Phase 1 guarded build workflow

The latest configuration/build tooling is in `feat/sl-phase1-staging-readiness`, including the existing BM/EN interface. `npm run staging:check` validates local configuration only and prints field names, never credential values. It rejects demo fallback, project/URL/key mismatch, inconsistent flags, non-staging/demo origins, placeholder or shared secrets and server keys in public configuration. The first rollout uses the exact `https://servicelink-staging.<account>.workers.dev` origin. Custom domains and localhost cloud review need a separate deliberate configuration.

After a new SL project exists and all migrations have been applied, fill `.env.staging.local` and `.dev.vars` (see the tables above). Set booking flags consistently; keep media flags false during the first auth/profile/booking checks.

```sh
cd app
npm run staging:check
npm run build:staging
npx wrangler deploy --config wrangler.staging.generated.json --dry-run
```

`build:staging` uses cloud mode and writes **dist-staging**, without altering **dist-demo**. It generates a gitignored config for **servicelink-staging** with no media bindings and no server secrets, plus noindex and cloud-compatible CSP headers. A failed preparation deletes the generated config and staging output so an old build cannot be mistaken for the new one. Build success is not proof that migrations, Auth redirects or the hosted API work.

After authenticating to the intended owner Cloudflare account, use Wrangler's `secret put --help` guidance to set **SUPABASE_SECRET_KEY**, **SL_TOKEN_SECRET** and **SL_RATE_SECRET** on the generated staging config. `.dev.vars` provides local development values only: it is not uploaded by a deploy. Set secrets without echoing values or committing them. Then deploy explicitly with `npx wrangler deploy --config wrangler.staging.generated.json`. **Superseded for now:** `servicelink-staging` runs the D1 backend; do not deploy this generated Supabase config to it (see [D1 staging deploy](#d1-staging-deploy)). Do not run the demo deploy command for this step. Check that Auth Site URL and redirect URLs use the returned staging origin before enabling signup tests.

Media comes next: corresponding server/browser flags and actual upload authorization tests. This Supabase-era generated config has no media bindings and rejects media=true. The D1 staging config (below) binds the private `servicelink-staging-media-apac` R2 bucket and `IMAGES`, with media on (`SL_MEDIA_ENABLED=true`). No subscription or external email has been created by this phase.

## D1 staging deploy

The hosted `servicelink-staging` Worker runs the **D1 backend** (`SL_BACKEND=d1`, database `servicelink-staging`). Its only config is `app/wrangler.staging-d1.jsonc`; it holds no account id, origin, sender or secret. Bookings and media are on (`true`) in both the Worker and the browser build (the browser flags are taken from the Worker config), for owner UAT with fictional data only. Media uses the private `servicelink-staging-media-apac` R2 bucket (APAC).

**Never deploy `app/wrangler.jsonc` or the Supabase `wrangler.staging.generated.json` to `servicelink-staging` now.** Either would replace the D1 Worker with a Supabase one. `wrangler.demo.jsonc` is the separate browser-local demo and is not part of this.

Local checks (no Cloudflare access, no `.env` needed):

```sh
cd app
npm run build:staging-d1   # dist-staging: backend d1, noindex, CSP connect-src 'self', credential scan
npm run staging-d1:check   # wrangler deploy --dry-run with the D1 config
```

### Running the deploy

The workflow is `.github/workflows/sl-staging-deploy.yml` ("SL staging deploy (D1)"). It only runs when started by hand, and its job is skipped unless the run is from `main` (changed from `feat/sl-d1-staging` when PR #1-#8 merged to `main`; see the one-time GitHub setup below — the environment's branch allowlist needs the same update by hand). It uses the GitHub environment `servicelink-staging` for its secrets; the sender values are repository variables:

| Name | Kind | Purpose |
| --- | --- | --- |
| `CLOUDFLARE_API_TOKEN` | environment secret | Wrangler deploy, D1 migrations, Worker secrets, workers.dev subdomain lookup |
| `CLOUDFLARE_ACCOUNT_ID` | environment secret | Target account |
| `BREVO_API_KEY` | environment secret | Put as a Worker secret on every run (through stdin) |
| `BREVO_SENDER_EMAIL`, `BREVO_SENDER_NAME` | repository variable | Passed to the Worker as vars. Not secret: the email is the public From address on every message and both values appear in the env header of the first step that uses them (**Check environment inputs**) in the public run log; the later mask does not hide that |

#### One-time GitHub setup (Mamu does this; values are pasted by hand, never committed)

1. GitHub → repository **Settings** → **Environments** → **New environment** → name it `servicelink-staging`.
2. **Deployment branches and tags** → **Selected branches and tags** → add `main`. Runs from any other branch then cannot read the environment's secrets. (This was `feat/sl-d1-staging` until PR #1-#8 merged to `main`, 13 Dec 2026; update this allowlist by hand — GitHub Settings is not something Claude Code changes here. `feat/sl-d1-staging` can stay in the allowlist harmlessly, or be removed once the branch itself is deleted.)
3. Optional: **Required reviewers** → add Mamu, so every run waits for approval before it starts.
4. **Environment secrets** → add `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` and `BREVO_API_KEY`.
5. Then **Settings** → **Secrets and variables** → **Actions** → **Repository secrets** → delete the old repo-level copies of those three secrets.
6. `BREVO_SENDER_EMAIL` and `BREVO_SENDER_NAME` stay as **repository variables**; no change needed.

The workflow already declares `environment: servicelink-staging`, so `secrets.*` resolves to the environment secrets with no workflow change.

After the first successful run: Cloudflare dashboard → Workers & Pages → `servicelink-staging` → **Settings** → **Variables and Secrets**. Check the secrets list and delete stale Supabase-era secrets (for example `SUPABASE_SECRET_KEY`) by hand. The D1 Worker only needs `SL_TOKEN_SECRET`, `SL_RATE_SECRET` and `BREVO_API_KEY`; the workflow never deletes secrets.

To run it: GitHub → **Actions** → **SL staging deploy (D1)** → **Run workflow** → **Use workflow from: `main`** → **Run workflow**.

What a run does, in order: `npm ci`, lint, tests, `build:staging-d1`, `staging-d1:check`, a check that the Brevo inputs exist, `wrangler d1 migrations apply servicelink-staging --remote`, looking up the workers.dev origin (masked in logs; if the lookup is not permitted it deploys once and reads the printed URL), deploy with `SL_APP_ORIGIN` and the Brevo sender as vars, then Worker secrets: `SL_TOKEN_SECRET` and `SL_RATE_SECRET` are generated only if missing (never rotated by a rerun, because rotating signs everyone out), and `BREVO_API_KEY` is set each run. If listing the existing secrets fails, the step stops before putting anything. A smoke test then requires `/api/health` 200 reporting staging with bookings and media on, `/api/profile/workspace` 401 without sign-in (both retried for a short while as the new version propagates), and `/` 200 with `X-Robots-Tag: noindex`.

### Rollback

- **Worker code:** Cloudflare dashboard → Workers & Pages → `servicelink-staging` → **Deployments** → roll back to the previous version.
- **Taking it offline:** disable the workers.dev route (Settings → Domains & Routes) rather than deleting the Worker, so its D1 binding, secrets and history stay intact.
- **Database:** D1 migrations are forward-only; never edit an applied migration. Fix forward with a new migration, or restore with D1 **Time Travel** (`wrangler d1 time-travel`) to a point before the bad change. `migrations apply` also captures a backup before applying.

### Defaults (not owner decisions)

Per `docs/dev-team.md`: "Mamu decided" means only what Mamu actually said, with date/time; everything else here is a default a builder picked, not something he was asked about.

- **Password hashing rounds (PBKDF2-HMAC-SHA-512): 20,000, not the ~210,000 OWASP currently recommends.** Set in `app/worker/password.ts` (PR #8, commit e140530) with no written reason at the time; the likely cause is the CPU-time limit on Cloudflare's free Workers plan during the D1 migration. Found and flagged by the final pre-merge review (13 Dec 2026). Fine for staging, which holds only fictional UAT data. **Gate before any real launch:** raise the rounds (needs more Worker CPU time than the free plan allows — e.g. Workers Paid, ~USD5/month) or move to a different hashing approach, before any real user's password is stored. Old hashes at 100,000 rounds still verify and are silently upgraded to the new count on the user's next successful sign-in (`needsRehash` in `password.ts`); lowering the floor does not force existing accounts to a weaker hash, it only applies to passwords set after the change.
