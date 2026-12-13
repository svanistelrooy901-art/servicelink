# Service Link development

- Read `ServiceLink_MVP_Development_Handover.md`, `docs/SOURCE_ASSESSMENT.md` and `docs/INTEGRATION.md`.
- Implement only in this repository. AdvisorLink source and infrastructure remain read-only.
- Use dedicated feature branches. Preserve reviewed source provenance and third-party notices.
- Never copy AL environment files, data, credentials, deployment targets, gateway merchants or operational documents.
- One plan: 45-day trial (first-time providers, by signup email), RM49 first year, renewal RM29.70/quarter or RM99/year, no monthly plan. Membership payment is manual only (bank/QR + WhatsApp to Mamu), no gateway, no in-app payment claim — Mamu grants access by hand from an admin page. Membership billing and customer-to-provider payments (handover §7) are separate domains; the optional gateway there is unaffected.
  - Implementation defaults (not Mamu's decisions). These are builder/lead choices made in the phase 1 membership code (`app/src/lib/membershipRules.ts`, `app/worker/d1/membership.ts`, 13 Dec 2026). Change them if Mamu decides otherwise:
    - a. The trial counts from email-confirmation time (`sl_users.email_verified_at`), not signup time.
    - b. A payment made during the trial or grace period stacks onto the end of current access. For example, RM49 paid on day 5 of the trial gives the rest of the trial plus 12 months after it.
    - c. All boundaries (trial end, grace end) are inclusive. Expiry (blocked) starts at access-until + 7 days + 1 ms.
    - d. An admin can grant months to themselves, and to an account whose email is not yet confirmed.
    - e. The admin list is capped at 500 accounts, with no paging yet.
    - f. A lapsed provider's published profile stays live and keeps receiving customer requests, which they cannot accept until they pay. A lapsed provider cannot re-publish an edited profile (only save a draft or unpublish). **Pending Mamu's answer** (already asked): whether lapsed providers should be blocked from new customer requests, and whether their profile should stay listed.
- Keep preview/public presentation shared. Geography lives in `app/src/data/malaysia.json`; provider editing, search and comparison must all consume it. Update its SQL seed together and test parity.
- Local mode is a demonstration, never real auth, shared hosting or a payment sandbox. Keep that visible.
- Run `npm run lint`, `npm run build` and `npm test` in `app/`. Run the browser flow after UI/behavior changes.
- No production deployment, paid subscription, real payment or external messaging without a separate user instruction. Draft PRs and code pushes are authorized.
