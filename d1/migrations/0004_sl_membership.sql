-- Service Link provider membership on D1 (handover section 3, 13 Dec 2026).
-- Conventions follow 0001/0003: STRICT tables, INTEGER milliseconds since the Unix epoch (UTC).
--   * No membership status is stored. The Worker derives it (app/src/lib/membershipRules.ts):
--       trial end   = sl_users.email_verified_at + 45 days
--       paid until  = MAX(new_until) of the user's sl_membership_grants rows (no rows = never paid)
--       access end  = the later of the two; new work is refused 7 days (grace) after it.
--   * Payment is manual (bank/QR + WhatsApp). Each row records one extension an admin
--     granted by hand; rows are append-only history.
--   * Schema only: no accounts, emails or other user data are created here. Admin access
--     is given by setting is_admin = 1 on an existing account directly in D1.

ALTER TABLE sl_users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0 CHECK (is_admin IN (0, 1));

CREATE TABLE sl_membership_grants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES sl_users(id) ON DELETE CASCADE,
  -- The granting admin's sl_users id. Not a foreign key, so the history survives if that
  -- admin account is ever removed.
  admin_id TEXT NOT NULL,
  months INTEGER NOT NULL CHECK (months IN (3, 12)),
  -- Access end just before this grant (trial or paid), and the paid-until it set.
  previous_until INTEGER NOT NULL,
  new_until INTEGER NOT NULL,
  granted_at INTEGER NOT NULL,
  CHECK (new_until > previous_until)
) STRICT;
CREATE INDEX sl_membership_grants_user ON sl_membership_grants(user_id, new_until DESC);
