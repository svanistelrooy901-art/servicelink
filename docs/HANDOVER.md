# ServiceLink handover (for a new Claude Code session)

Snapshot: **11 Dec 2026, ~18:00 MYT**. Owner: Mamu. Lead: Claude (dev team in `.claude/agents/`, rules in `docs/dev-team.md`).

Read first, in this order: `CLAUDE.md`, `AGENTS.md`, `docs/dev-team.md`, `ServiceLink_MVP_Development_Handover.md` (product source of truth), then this file, then `docs/STAGING_SETUP.md` on the active branch.

This repo is **public**. This file holds no secrets, tokens, account IDs, personal emails or the staging hostname. Those live in Cloudflare/GitHub settings and in Mamu's private status board (Papan MamuwanOS, doc `projects/servicelink`).

---

## 1. Pull requests

| PR | Branch → base | State | Notes |
|---|---|---|---|
| #1 | `feat/sl-m1-provider-foundation` → `main` | Draft, open | Provider foundation, coverage, publish flow |
| #2 | `feat/sl-m2-booking-manual-payments` → #1 | Draft, open | Bookings, manual payments |
| #3 | `feat/sl-m3-cloud-integration` → #2 | Draft, open | Guarded cloud booking, private media |
| #4 | `feat/sl-cloudflare-demo` → #3 | Draft, open | Browser-local demo on Cloudflare (`servicelink-demo` Worker) |
| #5 | `feat/sl-bm-en` → #4 | Draft, open | BM / EN language selection |
| #6 | `feat/sl-phase1-staging-readiness` → #5 | Draft, open | Phase 1 staging readiness |
| #7 | `feat/sl-photography-portfolio-booking` → #6 | Draft, open | Photography, portfolios, deposits, invoices |
| #8 | `feat/sl-d1-staging` → #7 | Draft, open | **Active.** D1 staging backend, D1 sign-in, deploy workflow, UAT fixes |
| #9 | `chore/dev-team-agents` → `main` | Merged 9 Dec (79ab736) | Dev team agents, `docs/dev-team.md`, `CLAUDE.md` |
| #10 | `chore/register-staging-workflow` → `main` | Merged 5 Dec | Registers the deploy workflow on `main` only |

The stack #1 → #8 stays unmerged until staging UAT passes. **Only Mamu merges to `main`.** When the stack merges, sync `.github/workflows/sl-staging-deploy.yml` on `main` with the branch copy and widen the job's branch guard.

## 2. Active branch

- `feat/sl-d1-staging`, last pushed commit **438bf90** (209 tests passing).
- In progress at snapshot time: **step 7 of the UAT-fix round** (BM wording for UAT items 3 and 7, approved by Mamu 11 Dec 17:54). After it: reviewer + tester, then one staging redeploy.
- Builder attempts this round: 1 of 3.

## 3. Staging

| What | Value |
|---|---|
| Worker | `servicelink-staging` on workers.dev (full URL: Cloudflare dashboard → Workers → servicelink-staging, or Papan MamuwanOS) |
| Config | `app/wrangler.staging-d1.jsonc` (every Wrangler call passes `--config` with this file) |
| Backend | `SL_BACKEND=d1`, `SL_ENVIRONMENT=staging`, bookings **on**, media **on** |
| D1 | `servicelink-staging` (id is in the config; not a secret). Migrations 0001–0003 applied. Location not set at creation (probably North America) |
| R2 media | `servicelink-staging-media-apac` (APAC, private). Old `servicelink-staging-media` (ENAM, empty) still exists, deletion pending Mamu |
| Images | Cloudflare Images binding, free plan (5,000 unique transformations/month) |
| Email | Brevo transactional API, sender name `SL_admin`, sender address in repo variables |
| Demo | `servicelink-demo` is a separate browser-local Worker. Never touch it from the staging flow |

**Deploy:** GitHub → Actions → "SL staging deploy (D1)" → *Use workflow from* `feat/sl-d1-staging` → Run. Manual only. The workflow runs lint, test, build, D1 migrations (`--remote`), deploy, Worker secrets (token/rate secrets only if missing, never rotated), and smoke checks. Runs from `main` do nothing (branch guard). Ask Mamu before any deploy he has not already approved.

**Rollback:** Cloudflare dashboard → Workers → servicelink-staging → Deployments → roll back. D1 migrations are forward-only (fix with a new migration, or D1 Time Travel).

## 4. Secrets and variables (names only)

- **GitHub environment `servicelink-staging`** (deployments limited to `feat/sl-d1-staging`; no required reviewer): secrets `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `BREVO_API_KEY`. Repo-level copies were deleted 9 Dec.
- **GitHub repository variables:** `BREVO_SENDER_EMAIL`, `BREVO_SENDER_NAME` (public sender values, visible in logs by design).
- **Worker secrets on `servicelink-staging`:** `SL_TOKEN_SECRET`, `SL_RATE_SECRET` (generated once by the workflow, never printed), `BREVO_API_KEY`.
- Rules: never open, copy, type or print a real secret value. If a page asks for a password or 2FA, stop and ask Mamu. Never replace an existing secret with the same name. Never create a variable without a value from Mamu.

## 5. Mamu's decisions (dated, MYT)

| Date | Decision |
|---|---|
| 1 Dec 16:05 | Start P0; D1 as the staging backend |
| 1 Dec 16:10 | New branch off PR #7 and separate staging resources; enable Cloudflare Images; Claude picks the login approach; agreed to provide a Cloudflare API token |
| 1 Dec 19:20 | Brevo for login emails |
| 3 Dec 16:26 | Use the dev team flow (architect → builder → reviewer + tester) |
| 4 Dec 09:40 | Login email text approved; sender name SL_admin; one real test email to his own address |
| 4 Dec 09:45 | Sender address on his own domain |
| 4 Dec 12:46 | Fix the account-takeover risk (set password after email confirm) |
| 4 Dec 19:28 | "Deploy ok" for staging |
| 4 Dec 22:15 | Move the 3 secrets into the `servicelink-staging` environment, locked to the branch |
| 5 Dec 12:22 | Pasted real secret values; approved running the deploy plus one test signup to his own address |
| 9 Dec 00:38 | Merged PR #9 |
| 9 Dec 00:48 | Mamu is the UAT tester; bookings and media on; lighter password hashing; two BM error strings approved |
| 9 Dec 00:51 | Signup asks for email only, with approved helper text; media bucket in APAC; delete unused D1 `mywealth-leads` (done) |
| 11 Dec 16:10 | UAT done (7/7 steps pass, 10 non-blocking findings); fix all 10 and redeploy |
| 11 Dec 17:54 | Approved BM wording for UAT items 3 and 7 |

**Defaults chosen by the team (not Mamu's decisions):** PBKDF2-SHA-512 at 20,000 iterations with rehash-on-login; separate staging config file instead of a Wrangler env; sender email kept as a public repo variable; hero stamps hidden and mark moved down at ≤480px; `ScrollToTop` on navigation (not on Back); token-first private media reads; one D1 batch for public reads; "gerbang pembayaran" for "gateway".

## 6. UAT (11 Dec) — finding status

| # | Finding | Status at snapshot |
|---|---|---|
| 1 | Publish shows both "published" and "unpublished changes" | Fixed on branch, not deployed |
| 2 | Marketplace slow (6–10 s) | D1 round trips cut 2 → 1, not deployed. If still slow, likely D1 distance → Mamu decides on an APAC D1 |
| 3 | English left in BM | Wording approved; builder adding it |
| 4 | EN hero overlaps book icon at phone width | Fixed on branch, not deployed |
| 5 | Broken image / blank banner while loading | Placeholders added, not deployed |
| 6 | Phone shown as raw digits | Formatted as `+60 12-000 0000` (display only), not deployed |
| 7 | Wrong empty-requests message | Wording approved; builder adding it |
| 8 | Invoice template has no save button | It saves with the page; Save button moved below it, not deployed |
| 9 | Language switch/banner missing on booking pages | Pages opened scrolled down; now open at top, not deployed |
| 10 | Dashboard console errors | Private media now read with the session first, not deployed |

Test data on staging (fictional, keep): profile `/p/ujian-uat-sl`, booking `SL-EE6A67A25BCD`.

## 7. Open items

**Waiting on Mamu**
- Delete the old ENAM bucket `servicelink-staging-media` once photos on APAC are confirmed.
- Clear test bookings on staging after UAT?
- Before pilot: 20k hashing is below OWASP guidance → Workers Paid (USD 5/month, restores stronger hashing) or keep.
- Before pilot: D1 location (an APAC D1 would mean a new database and a data copy). Free plan D1 count is 9/10.
- After UAT passes: merge PRs #1 → #8.

**Can wait (team)**
- Back-button scroll restore is sometimes off (browser race, pre-existing).
- `test:social-gallery-browser` "Scroll restored on Escape" fails on base too.
- Over-limit public reads still run the SELECT (small D1 read cost under abuse).
- Unused D1 RPC cases `sl_public_profile` / `sl_public_profiles`.
- Login page shows a generic error on 429 instead of the BM rate-limit text.
- Mask the trimmed account ID in the workflow; `CLOUDFLARE_API_TOKEN` could get the same trim.
- `app/wrangler.media.example.jsonc` still names the old bucket.
- Old 404 image GETs after replacing photos may still appear in rare cases; monitor.

## 8. Next steps

1. Finish step 7 (BM copy), then reviewer + tester.
2. Run the staging deploy from `feat/sl-d1-staging` (covered by Mamu's 11 Dec request) and check the smoke test.
3. Check marketplace timing and login CPU (Cloudflare → Workers → servicelink-staging → Metrics; Free limit 10 ms CPU per request).
4. Tell Mamu what changed and what to re-check (the 10 findings), then wait for his retest.
5. Keep both status boards updated after every agent finishes: Papan ServiceLink and Papan MamuwanOS (`projects/servicelink`).

## 9. Working notes

- Browser tests in this sandbox need `CHROMIUM_EXECUTABLE_PATH=/opt/pw-browsers/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell`. Set `WRANGLER_SEND_METRICS=false`.
- The sandbox cannot reach the staging hostname; check staging through Mamu's browser or the Actions smoke test.
- The `gh` proxy cannot read Actions secrets or environment settings; use the GitHub UI (via Claude in Chrome, with Mamu's consent) for those.
- Public Actions logs: never print secrets, the account ID, the workers.dev subdomain or customer data.
