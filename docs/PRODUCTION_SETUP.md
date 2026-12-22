# Production setup — plan, not done yet

**This document is a plan for Mamu to approve. Nothing in it has been created.** No Cloudflare resource, GitHub environment, secret, or deploy workflow described here exists yet. Per `CLAUDE.md`: no deployment, hosting, or production action happens without Mamu's explicit go-ahead, and only Mamu merges to `main`.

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
- **Domain** (14 Dec 2026): `servicelink.digitalsambal.space` — a custom domain, not the default `*.workers.dev` subdomain. This needs adding in the Cloudflare dashboard (Workers & Pages → the new production Worker → Settings → Domains & Routes → Custom Domains) once the Worker exists, plus the matching DNS record on the `digitalsambal.space` zone (already in use for the Brevo sending domain, so Mamu already controls it there).
- **Search-engine indexing** (14 Dec 2026): keep `X-Robots-Tag: noindex` on production while it's a small invite-only pilot — remove it only when Mamu is ready for the public/search engines to find it.
- **Data on first launch** (18 Dec 2026): fresh/empty, see part 5 above.
- **Deploy approval gate** (18 Dec 2026): no "Required reviewers" step, see part 4 above.
- **PBKDF2 rounds for the pilot launch** (22 Dec 2026): the tester/pilot launch runs as-is on the Cloudflare free plan, with PBKDF2 staying at 20,000 rounds. The Workers Paid upgrade and a higher round count happen before the wider/public launch, not before the pilot.

## Still outstanding regardless of this plan

One item from the earlier pre-launch checklist is unrelated to staging-vs-production and still needs Mamu before the wider/public launch (not before the pilot — see the PBKDF2 decision above):
- A privacy policy / terms-of-service page — in progress as a separate PR (`/privasi` and `/terma`), with placeholders for the real contact/date details still to be filled in by Mamu.

## Sequencing, once Mamu approves this plan

1. Keep building and shipping features to staging as normal (unchanged).
2. When Mamu says to proceed: create the Cloudflare resources in part 2, set the secrets in part 3 (values from Mamu, entered directly in Cloudflare/GitHub — never in git or chat), add the GitHub environment and workflow in part 4, make the small code change in part 1 (reviewed and tested like any other change), then run the new workflow once, the same way staging deploys run today: only when Mamu says so, with no separate in-GitHub approval click (per the decision in part 4).
3. From then on, a feature that's done on staging gets promoted to production as its own explicit, separate deploy — same code, different target — only when Mamu says so for that deploy, same as staging deploys work today.
