-- Service Link provider sign-in on D1 (replaces Supabase Auth on the D1 backend).
-- Conventions follow 0001: INTEGER milliseconds since the Unix epoch (UTC).
--   * Passwords are stored only as PBKDF2 hashes (worker/password.ts).
--   * Email tokens and session tokens are stored only as SHA-256 hex of the raw token;
--     the raw token lives in the email link or the browser, never in the database.
--   * Signup stores no password. Confirming the email marks it verified and signs in;
--     the account has no password (password_hash NULL, login refused) until its owner
--     sets one on that fresh session.

CREATE TABLE sl_users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE CHECK (email = lower(email) AND length(email) BETWEEN 3 AND 254),
  password_hash TEXT,
  email_verified_at INTEGER,
  created_at INTEGER NOT NULL,
  password_changed_at INTEGER
) STRICT;

CREATE TABLE sl_auth_tokens (
  token_hash TEXT PRIMARY KEY CHECK (length(token_hash) = 64),
  user_id TEXT NOT NULL REFERENCES sl_users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('verify', 'reset')),
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX sl_auth_tokens_user ON sl_auth_tokens(user_id);
CREATE INDEX sl_auth_tokens_expiry ON sl_auth_tokens(expires_at);

CREATE TABLE sl_sessions (
  token_hash TEXT PRIMARY KEY CHECK (length(token_hash) = 64),
  user_id TEXT NOT NULL REFERENCES sl_users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT;
CREATE INDEX sl_sessions_user ON sl_sessions(user_id);
CREATE INDEX sl_sessions_expiry ON sl_sessions(expires_at);
