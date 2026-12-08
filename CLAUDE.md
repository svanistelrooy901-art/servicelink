# ServiceLink (Mamu)

Booking and discovery SaaS for Malaysian freelancers, built from the AdvisorLink backbone. Product and technical source of truth: `ServiceLink_MVP_Development_Handover.md`.

## Working agreement
- Mamu is learning: explain each step in plain words. Casual tone; Malay or English both fine.
- For code work, use the dev team in `.claude/agents/` and follow `docs/dev-team.md` (handoff blocks, max 3 builder attempts, then ask Mamu).
- The handover separates confirmed decisions from suggested defaults. Keep that split: never present a default as Mamu's decision. Open questions are under "Not yet decided" and the other "still to be decided" notes in the handover; ask Mamu, don't settle them yourself.

## Hard rules
- This repo is PUBLIC. Never commit secrets, tokens, credentials or real user data.
- AdvisorLink is private and read-only. Do not copy its source here without Mamu's explicit approval; when porting, follow handover sections 10-11 (record the source SHA, never reuse AL users, secrets, data or infrastructure).
- Do not change repo visibility.
- No deployment, hosting or paid subscription, payment gateway connection, live payments or real customer messages without Mamu.
- Only Mamu merges to `main`.
- Pricing and plan facts come only from handover section 3. Never invent or "update" them; the old lifetime and gateway add-on offers are superseded.
