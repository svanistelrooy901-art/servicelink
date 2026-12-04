-- Service Link core schema for Cloudflare D1 (SQLite).
-- Ported from supabase/migrations (provider foundation → event deposits/invoices).
-- Conventions:
--   * Timestamps are INTEGER milliseconds since the Unix epoch (UTC).
--   * JSON is TEXT with json_valid() checks; the Worker validates shape before writing.
--   * provider/owner ids are opaque TEXT user ids issued by the auth layer.
--   * There is no RLS: only the Worker reaches D1, and every query is scoped by the
--     verified session user id or a hashed customer token.

CREATE TABLE sl_geography (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  subdivisions TEXT NOT NULL CHECK (json_valid(subdivisions) AND json_type(subdivisions) = 'array')
) STRICT;

CREATE TABLE sl_workspaces (
  user_id TEXT PRIMARY KEY,
  draft TEXT NOT NULL CHECK (json_valid(draft) AND json_type(draft) = 'object' AND length(CAST(draft AS BLOB)) <= 65536),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  saved_at INTEGER NOT NULL
) STRICT;

CREATE TABLE sl_public_profiles (
  user_id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  profile TEXT NOT NULL CHECK (json_valid(profile) AND json_type(profile) = 'object' AND length(CAST(profile AS BLOB)) <= 65536),
  published_at INTEGER NOT NULL,
  CHECK (slug = json_extract(profile, '$.slug'))
) STRICT;
CREATE INDEX sl_public_profiles_published ON sl_public_profiles(published_at DESC);

CREATE TABLE sl_booking_settings (
  user_id TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  weekly TEXT NOT NULL CHECK (json_valid(weekly) AND json_type(weekly) = 'array' AND json_array_length(weekly) = 7),
  notice_minutes INTEGER NOT NULL DEFAULT 60 CHECK (notice_minutes BETWEEN 0 AND 43200),
  buffer_minutes INTEGER NOT NULL DEFAULT 0 CHECK (buffer_minutes BETWEEN 0 AND 180),
  service_modes TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(service_modes) AND json_type(service_modes) = 'object'),
  payment_details TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(payment_details) AND json_type(payment_details) = 'object' AND length(payment_details) < 200000),
  invoice_template TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(invoice_template) AND json_type(invoice_template) = 'object'),
  revision INTEGER NOT NULL DEFAULT 0
) STRICT;

CREATE TABLE sl_bookings (
  id TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  request_fingerprint TEXT NOT NULL CHECK (length(request_fingerprint) = 64),
  customer_token_hash TEXT NOT NULL CHECK (length(customer_token_hash) = 64),
  mode TEXT NOT NULL CHECK (mode IN ('appointment', 'date-range', 'event')),
  starts_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL,
  service_snapshot TEXT NOT NULL CHECK (json_valid(service_snapshot) AND json_type(service_snapshot) = 'object'),
  provider_snapshot TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(provider_snapshot)),
  customer_name TEXT NOT NULL CHECK (length(trim(customer_name)) BETWEEN 1 AND 80),
  customer_phone TEXT NOT NULL CHECK (customer_phone GLOB '601[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]' OR customer_phone GLOB '601[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]'),
  customer_email TEXT NOT NULL DEFAULT '' CHECK (length(customer_email) <= 254),
  state_id TEXT NOT NULL,
  subdivision_id TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 600),
  event_request TEXT CHECK (event_request IS NULL OR json_valid(event_request)),
  requested_date TEXT,
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'accepted', 'confirmed', 'completed', 'declined', 'cancelled', 'expired')),
  payment_status TEXT NOT NULL DEFAULT 'not_due' CHECK (payment_status IN ('not_due', 'unpaid', 'claimed', 'provider_verified')),
  amount_due_cents INTEGER CHECK (amount_due_cents BETWEEN 0 AND 10000000),
  total_price_cents INTEGER CHECK (total_price_cents BETWEEN 0 AND 10000000),
  agreed_scope TEXT NOT NULL DEFAULT '' CHECK (length(agreed_scope) <= 600),
  payment_deadline INTEGER,
  payment_snapshot TEXT CHECK (payment_snapshot IS NULL OR json_valid(payment_snapshot)),
  invoice_snapshot TEXT CHECK (invoice_snapshot IS NULL OR json_valid(invoice_snapshot)),
  buffer_minutes INTEGER NOT NULL DEFAULT 0,
  verified_at INTEGER,
  refund_follow_up INTEGER NOT NULL DEFAULT 0 CHECK (refund_follow_up IN (0, 1)),
  source TEXT NOT NULL DEFAULT 'customer' CHECK (source IN ('customer', 'provider')),
  created_at INTEGER NOT NULL,
  UNIQUE (provider_id, request_id),
  CHECK (ends_at > starts_at AND ends_at - starts_at <= 90 * 86400000),
  CHECK (payment_deadline IS NULL OR payment_deadline <= starts_at),
  CHECK (payment_status <> 'provider_verified' OR verified_at IS NOT NULL),
  CHECK (status <> 'accepted' OR (amount_due_cents > 0 AND payment_deadline IS NOT NULL AND payment_status IN ('unpaid', 'claimed'))),
  CHECK (status NOT IN ('confirmed', 'completed') OR ((amount_due_cents = 0 AND payment_status = 'not_due') OR payment_status = 'provider_verified')),
  CHECK (total_price_cents IS NULL OR amount_due_cents BETWEEN 0 AND total_price_cents),
  CHECK ((mode = 'event') = (event_request IS NOT NULL AND requested_date IS NOT NULL))
) STRICT;
CREATE INDEX sl_bookings_provider_start ON sl_bookings(provider_id, starts_at);
CREATE INDEX sl_bookings_provider_status ON sl_bookings(provider_id, status);

-- One provider calendar. Rows are accepted bookings (booking_id set) or private blocks.
-- reserved_end = ends_at + buffer. Overlap is half-open: [starts_at, reserved_end).
-- Postgres enforced no-overlap with an exclusion constraint; D1 enforces it inside the
-- same batch as the insert (see app/worker/d1/slots.ts). D1 executes one query at a
-- time per database and runs each batch as a transaction.
CREATE TABLE sl_capacity (
  id TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL,
  booking_id TEXT UNIQUE REFERENCES sl_bookings(id) ON DELETE CASCADE,
  starts_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL,
  buffer_minutes INTEGER NOT NULL DEFAULT 0 CHECK (buffer_minutes BETWEEN 0 AND 180),
  reserved_end INTEGER NOT NULL,
  expires_at INTEGER,
  private_note TEXT NOT NULL DEFAULT '' CHECK (length(private_note) <= 150),
  CHECK (ends_at > starts_at AND reserved_end >= ends_at)
) STRICT;
CREATE INDEX sl_capacity_provider_range ON sl_capacity(provider_id, starts_at, reserved_end);

CREATE TABLE sl_booking_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id TEXT NOT NULL REFERENCES sl_bookings(id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  occurred_at INTEGER NOT NULL
) STRICT;
CREATE INDEX sl_booking_events_booking ON sl_booking_events(booking_id, id);

-- Same behaviour as the Postgres sl_booking_revision trigger: any booking change
-- bumps the owner's revision so stale tabs get "changed in another tab".
CREATE TRIGGER sl_booking_revision_insert AFTER INSERT ON sl_bookings BEGIN
  UPDATE sl_booking_settings SET revision = revision + 1 WHERE user_id = NEW.provider_id;
END;
CREATE TRIGGER sl_booking_revision_update AFTER UPDATE ON sl_bookings BEGIN
  UPDATE sl_booking_settings SET revision = revision + 1 WHERE user_id = NEW.provider_id;
END;
CREATE TRIGGER sl_booking_revision_delete AFTER DELETE ON sl_bookings BEGIN
  UPDATE sl_booking_settings SET revision = revision + 1 WHERE user_id = OLD.provider_id;
END;

CREATE TABLE sl_api_limits (
  key TEXT NOT NULL CHECK (length(key) = 64),
  bucket INTEGER NOT NULL,
  hits INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (key, bucket)
) STRICT;
CREATE INDEX sl_api_limits_expiry ON sl_api_limits(expires_at);

CREATE TABLE sl_media_assets (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('portrait', 'banner', 'gallery', 'qr')),
  object_key TEXT NOT NULL UNIQUE,
  bytes INTEGER NOT NULL CHECK (bytes BETWEEN 1 AND 170000),
  state TEXT NOT NULL CHECK (state IN ('pending', 'ready', 'failed', 'deleting')),
  created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX sl_media_assets_owner ON sl_media_assets(owner_id, state);

-- Batch guard. A statement `INSERT INTO sl_guard(code) SELECT '<code>' WHERE <failure>`
-- inserts only when the failure condition holds; the trigger then aborts the whole
-- batch (rolling back every earlier statement) with a fixed, user-safe message.
-- Nothing is ever stored in this table.
CREATE TABLE sl_guard (code TEXT NOT NULL) STRICT;
CREATE TRIGGER sl_guard_time_unavailable BEFORE INSERT ON sl_guard WHEN NEW.code = 'time_unavailable'
BEGIN SELECT RAISE(ABORT, 'Time unavailable.'); END;
CREATE TRIGGER sl_guard_revision BEFORE INSERT ON sl_guard WHEN NEW.code = 'revision'
BEGIN SELECT RAISE(ABORT, 'Bookings changed in another tab. Refresh before trying again.'); END;
CREATE TRIGGER sl_guard_not_requested BEFORE INSERT ON sl_guard WHEN NEW.code = 'not_requested'
BEGIN SELECT RAISE(ABORT, 'Invalid acceptance or payment deadline.'); END;
CREATE TRIGGER sl_guard_payment_window BEFORE INSERT ON sl_guard WHEN NEW.code = 'payment_window'
BEGIN SELECT RAISE(ABORT, 'Booking is not in an active payment window.'); END;
CREATE TRIGGER sl_guard_reservation BEFORE INSERT ON sl_guard WHEN NEW.code = 'reservation'
BEGIN SELECT RAISE(ABORT, 'Reservation is no longer active.'); END;
CREATE TRIGGER sl_guard_request_key BEFORE INSERT ON sl_guard WHEN NEW.code = 'request_key'
BEGIN SELECT RAISE(ABORT, 'Request key already used.'); END;
CREATE TRIGGER sl_guard_no_payment_window BEFORE INSERT ON sl_guard WHEN NEW.code = 'no_payment_window'
BEGIN SELECT RAISE(ABORT, 'No active payment window. Contact the provider if already paid.'); END;
CREATE TRIGGER sl_guard_customer_cancel BEFORE INSERT ON sl_guard WHEN NEW.code = 'customer_cancel'
BEGIN SELECT RAISE(ABORT, 'Contact the provider to cancel this booking.'); END;
CREATE TRIGGER sl_guard_decline BEFORE INSERT ON sl_guard WHEN NEW.code = 'decline'
BEGIN SELECT RAISE(ABORT, 'Only pending requests can be declined.'); END;
CREATE TRIGGER sl_guard_closed BEFORE INSERT ON sl_guard WHEN NEW.code = 'closed'
BEGIN SELECT RAISE(ABORT, 'Booking is already closed.'); END;
CREATE TRIGGER sl_guard_complete BEFORE INSERT ON sl_guard WHEN NEW.code = 'complete'
BEGIN SELECT RAISE(ABORT, 'Complete a confirmed booking after it ends.'); END;
CREATE TRIGGER sl_guard_media_quota BEFORE INSERT ON sl_guard WHEN NEW.code = 'media_quota'
BEGIN SELECT RAISE(ABORT, 'Media quota reached.'); END;
CREATE TRIGGER sl_guard_media_upload BEFORE INSERT ON sl_guard WHEN NEW.code = 'media_upload'
BEGIN SELECT RAISE(ABORT, 'Media upload unavailable.'); END;
CREATE TRIGGER sl_guard_block_unavailable BEFORE INSERT ON sl_guard WHEN NEW.code = 'block_unavailable'
BEGIN SELECT RAISE(ABORT, 'Block unavailable.'); END;
CREATE TRIGGER sl_guard_not_enabled BEFORE INSERT ON sl_guard WHEN NEW.code = 'not_enabled'
BEGIN SELECT RAISE(ABORT, 'Booking requests are not enabled.'); END;
CREATE TRIGGER sl_guard_profile_revision BEFORE INSERT ON sl_guard WHEN NEW.code = 'profile_revision'
BEGIN SELECT RAISE(ABORT, 'This profile changed in another tab. Reload before saving.'); END;
CREATE TRIGGER sl_guard_own_images BEFORE INSERT ON sl_guard WHEN NEW.code = 'own_images'
BEGIN SELECT RAISE(ABORT, 'Use your own uploaded Service Link images.'); END;
CREATE TRIGGER sl_guard_own_gallery BEFORE INSERT ON sl_guard WHEN NEW.code = 'own_gallery'
BEGIN SELECT RAISE(ABORT, 'Use your own uploaded gallery pictures.'); END;
CREATE TRIGGER sl_guard_unknown BEFORE INSERT ON sl_guard
WHEN NEW.code NOT IN ('time_unavailable', 'revision', 'not_requested', 'payment_window', 'reservation', 'request_key', 'no_payment_window', 'customer_cancel', 'decline', 'closed', 'complete', 'media_quota', 'media_upload', 'block_unavailable', 'not_enabled', 'profile_revision', 'own_images', 'own_gallery')
BEGIN SELECT RAISE(ABORT, 'Unable to complete this request.'); END;
