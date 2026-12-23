# Production setup — plan, not done yet

**Status: the production code and config now exist in the repo** (`app/wrangler.production-d1.jsonc`, `app/scripts/build-production-d1.mjs`, `.github/workflows/sl-production-deploy.yml`, and the `configured()` change in `app/worker/index.ts`). **No Cloudflare resource, GitHub environment, secret, or deploy exists yet**, and nothing has been deployed. The steps that create them are in the go-live checklist at the end. Per `CLAUDE.md`: no deployment, hosting, or production action happens without Mamu's explicit go-ahead, and only Mamu merges to `main`.

## Decision on record (14 Dec 2026, relayed)

Mamu: finish all functions and features on staging first, then move to a **separate Worker** for production. Staging and production will be two independent Cloudflare Workers, each with its own D1 database, R2 bucket, and secrets — not one Worker switched between modes. This replaces the "treat the staging deploy as launch" option that was also on the table; it was not chosen.

Going forward, every feature still gets built, reviewed and tested on staging first (unchanged). Production is a second, later deploy of the same reviewed code, onto separate infrastructure, only when Mamu says so.

## Why a separate Worker, not a flag flip

The code currently treats "staging" as the only valid environment — `configured()` in `app/worker/index.ts` hard-refuses any request unless `SL_ENVIRONMENT === 'staging'`, and every `wrangler*.jsonc` config sets that same value. Mamu's decision means we don't try to make one Worker serve both purposes by toggling that string; we stand up a second, independent Worker that happens to run the same application code. This keeps staging free to stay messy (fictional UAT data, test accounts, experiments) without any risk of that leaking into what real customers see, and keeps a bad staging experiment from ever being able to touch real data.

## What a production setup needs (for Mamu to approve, item by item)

### 1. Code change (small, needs review like any other change)
- `app/worker/index.ts`'s `configured()` gate needs to accept `SL_ENVIRONMENT === 'production'` as well as `'staging'` (not instead of — staging must keep working). Decide at the same time whether any behavior should actually differ by environment value (e.g. the `noindex` response header, described below) or whether the two environments differ only in which secrets/database/bucket they're wired to.

### 2. New Cloudflare resources (separate from every staging resource)
- A new Worker — named `servicelink-production` (Mamu's decision, 18 Dec 2026).
- A new D1 database (fresh, empty — see "Data" below), with migrations `0001`–`0004` applied once, in order, the same as staging's history.
- A new, separate R2 bucket for production media (never the staging bucket `servicelink-staging-media-apac`), private, no public access — same posture as staging.
- A new `wrangler.production-d1.jsonc`, modeled closely on `app/wrangler.staging-d1.jsonc`, pointing at the new Worker/D1/R2 names and setting `SL_ENVIRONMENT: "production"`.

### 3. Secrets — independent from staging's, never copied
- `SL_TOKEN_SECRET`, `SL_RATE_SECRET`: freshly generated for production, never reused from staging. Reusing a staging secret in production (or vice versa) would let a staging-issued token or rate-limit identity mean something in production; they must be unrelated values.
- `BREVO_API_KEY`: can be the same Brevo account/sender (`servicelink@`, domain `digitalsambal.space`, already verified) — email sending doesn't need a second account, just confirm Brevo's own sending limits are fine for real volume.
- The 4 membership secrets (`SL_MEMBERSHIP_BANK_NAME`, `ACCOUNT_NAME`, `ACCOUNT_NUMBER`, `WHATSAPP`) and the QR image: Mamu's real values go into the production Worker's own secret store and the production R2 bucket — never copied from wherever staging's fictional/placeholder test values end up.
- Mamu's own `is_admin = 1` flag: granted fresh in the new production D1, the same one-time SQL-console step as staging, after Mamu signs up for real on production.

### 4. New GitHub environment and deploy workflow
- A new GitHub environment, e.g. `servicelink-production`, separate from `servicelink-staging` — same pattern as the existing one-time setup in `docs/STAGING_SETUP.md`: environment secrets for `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` (can be the same Cloudflare account — Workers are namespaced by name within it, so no conflict), and `BREVO_API_KEY`.
- **Decided by Mamu, 18 Dec 2026**: no "Required reviewers" gate on this environment. A production deploy run works the same way a staging deploy does today — Mamu starting the workflow run is itself the approval; there's no second, separate click to wait for inside GitHub.
- A new workflow file, `.github/workflows/sl-production-deploy.yml`, closely mirroring `sl-staging-deploy.yml` (same steps: install, lint, test, build, migrate, deploy, smoke-test) but targeting the new environment/config, and only runnable from `main` (same branch-allowlist pattern already used for staging).

### 5. Data: fresh start, not a migration
- **Decided by Mamu, 18 Dec 2026**: production D1 starts completely empty (migrations applied, no rows). None of staging's fictional/UAT provider accounts, bookings, or test memberships are copied over — they're fictional by design and some contain deliberately fake data that has no place in a real database.
- Real test customers for the pilot sign up fresh, for real, on production.

### 6. Decided by Mamu
- **Worker name** (18 Dec 2026): `servicelink-production`.
- **Domain** (14 Dec 2026, corrected 23 Dec 2026): a custom domain, not the default `*.workers.dev` subdomain, on the `digitalsambal.space` zone (already in use for Brevo, so Mamu already controls it there). Originally picked as `servicelink.digitalsambal.space`, but that exact hostname turned out to already be a DNS-only CNAME to Brevo (used for Brevo's own sending-domain verification) — a Workers Custom Domain can't share it. Mamu chose **`serviceapp.digitalsambal.space`** instead (23 Dec 2026); every reference in this repo now uses that hostname. The Brevo sender address `servicelink@digitalsambal.space` is unrelated and unchanged. This still needs adding by hand in the Cloudflare dashboard (Workers & Pages → the new production Worker → Settings → Domains & Routes → Custom Domains) once the Worker exists.
- **Search-engine indexing** (14 Dec 2026): keep `X-Robots-Tag: noindex` on production while it's a small invite-only pilot — remove it only when Mamu is ready for the public/search engines to find it.
- **Data on first launch** (18 Dec 2026): fresh/empty, see part 5 above.
- **Deploy approval gate** (18 Dec 2026): no "Required reviewers" step, see part 4 above.
- **PBKDF2 rounds for the pilot launch** (22 Dec 2026): the tester/pilot launch runs as-is on the Cloudflare free plan, with PBKDF2 staying at 20,000 rounds. The Workers Paid upgrade and a higher round count happen before the wider/public launch, not before the pilot.

## Still outstanding regardless of this plan

One item from the earlier pre-launch checklist is unrelated to staging-vs-production and still needs Mamu before the wider/public launch (not before the pilot — see the PBKDF2 decision above):
- A privacy policy / terms-of-service page — in progress as a separate PR (`/privasi` and `/terma`), with placeholders for the real contact/date details still to be filled in by Mamu.

Found while writing the production code, needs Mamu **before real users see production** (not yet decided):
- The frontend shows the staging banner on every non-local build (`isStaging = !usingLocal` in `app/src/lib/config.ts`), so the production build currently shows "Service Link staging" and "Use fictional details only. Do not send real money or messages during testing." at the top of every page. The production code in this repo does not change that, because it is user-facing text: Mamu needs to decide whether production shows no banner, or a different one (with the exact wording).

## Sequencing, once Mamu approves this plan

1. Keep building and shipping features to staging as normal (unchanged).
2. When Mamu says to proceed: create the Cloudflare resources in part 2, set the secrets in part 3 (values from Mamu, entered directly in Cloudflare/GitHub — never in git or chat), add the GitHub environment and workflow in part 4, make the small code change in part 1 (reviewed and tested like any other change), then run the new workflow once, the same way staging deploys run today: only when Mamu says so, with no separate in-GitHub approval click (per the decision in part 4).
3. From then on, a feature that's done on staging gets promoted to production as its own explicit, separate deploy — same code, different target — only when Mamu says so for that deploy, same as staging deploys work today.

## Go-live checklist (Mamu)

Do these in order. Nothing here happens automatically; each step is done by hand.

1. **Create Cloudflare resources** (about 10 min).
   - Dashboard → D1 → create `servicelink-production` (leave it empty).
   - R2 → create `servicelink-production-media-apac`: Asia-Pacific location hint, private, no public access.
   - Copy the D1 database id.
2. **Fill in the D1 id** (about 10 min). Give the dev the id (it's not secret). It opens a one-line PR replacing the all-zero id in `app/wrangler.production-d1.jsonc`, and you merge it. The deploy refuses to build until this is done.
3. **Cloudflare API token** (about 5-10 min). Create a new token with the same permissions as the staging one, or decide to reuse it.
4. **GitHub environment** (about 10 min).
   - Settings → Environments → New → `servicelink-production`.
   - Deployment branches: Selected → `main`.
   - **Do not add Required reviewers.**
   - Add environment secrets `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` (same account) and `BREVO_API_KEY` (same Brevo account is fine).
   - The sender email and name are inherited from the existing repository variables; nothing to do there.
5. **First deploy** (about 10 min, mostly waiting).
   - Actions → "SL production deploy (D1)" → Run workflow from `main`, **with "skip_custom_domain_check" ticked**.
   - This applies migrations 0001-0004, deploys, and generates fresh `SL_TOKEN_SECRET` and `SL_RATE_SECRET` (never copied from staging). It also sets `BREVO_API_KEY` and smoke-tests the workers.dev URL.
6. **Custom domain** (about 5 min, plus up to about 15 min for the certificate).
   - Workers & Pages → `servicelink-production` → Settings → Domains & Routes → Custom Domains → add `serviceapp.digitalsambal.space`. Cloudflare creates the DNS record if the zone is on Cloudflare in this account (confirm this first — if it isn't, this step needs a different approach).
   - Then re-run the workflow **with the box unticked**. It must pass the custom-domain smoke test (about 8 min).
7. **Membership details** (about 10 min; can wait until before the first trial ends).
   - Worker → Settings → Variables and Secrets → add, **as type Secret**: `SL_MEMBERSHIP_BANK_NAME`, `SL_MEMBERSHIP_ACCOUNT_NAME`, `SL_MEMBERSHIP_ACCOUNT_NUMBER` and `SL_MEMBERSHIP_WHATSAPP`, with your real values.
   - Upload the real payment QR to the production R2 bucket with object key exactly `sl-membership/payment-qr`.
8. **Your admin account** (about 5 min).
   - Sign up for real at https://serviceapp.digitalsambal.space and verify the email.
   - Then D1 → `servicelink-production` → Console: `UPDATE sl_users SET is_admin = 1 WHERE email = '<your email, lowercase>';`
9. **Invite pilot testers** (only after deciding the staging-banner question under "Still outstanding" above). Production stays noindex until you decide otherwise.

### Defaults (not owner decisions)

These are dev-team choices made while writing the production code, not things Mamu decided. Change any of them if Mamu prefers otherwise.
- The D1 database and R2 bucket names are fixed in the config: `servicelink-production` and `servicelink-production-media-apac`.
- `workers_dev: true` is kept on, so the Worker also answers on its workers.dev URL. Its API refuses requests there (403, because the app origin is the custom domain); the URL is used only for the first-run smoke test.
- The first-run checkbox (`skip_custom_domain_check`) lets the very first deploy pass before the custom domain is attached; every later run checks the custom domain.
- Unlike staging, the production workflow does not look up the workers.dev subdomain through the Cloudflare API. It reads the URL from wrangler's own deploy output, and only for the smoke test.
- Production has its own config validator (`app/scripts/production-config.mjs`) instead of reusing the staging one. It refuses the all-zero placeholder id, staging's database id and bucket, any other origin, and any mention of staging in the config.
- The "not configured" error message from the Worker is unchanged (it still says "Service Link staging is not configured."), because changing user-facing text needs Mamu's approval of the exact wording.
