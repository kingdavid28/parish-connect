-- Parish Connect Database Schema — PostgreSQL / CockroachDB edition
-- Idempotent: safe to run multiple times (all CREATE IF NOT EXISTS / ON CONFLICT).

-- ─────────────────────────────────────────────────────────────────────────────
-- Core tables
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS users (
  id            VARCHAR(36)  NOT NULL PRIMARY KEY,
  name          VARCHAR(100) NOT NULL,
  email         VARCHAR(255) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  role          VARCHAR(20)  NOT NULL DEFAULT 'parishioner'
                CHECK (role IN ('superadmin','admin','parishioner')),
  parish_id     VARCHAR(100) NOT NULL DEFAULT 'parish',
  avatar        VARCHAR(500) NULL,
  bio           TEXT         NULL,
  baptism_date  DATE         NULL,
  member_since  DATE         NULL,
  created_by    VARCHAR(36)  NULL REFERENCES users(id) ON DELETE SET NULL,
  last_login    TIMESTAMP    NULL,
  is_active     SMALLINT     NOT NULL DEFAULT 1,
  created_at    TIMESTAMP    DEFAULT CURRENT_TIMESTAMP,
  updated_at    TIMESTAMP    DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE users ADD COLUMN IF NOT EXISTS bio TEXT NULL;

CREATE TABLE IF NOT EXISTS posts (
  id             VARCHAR(36)  NOT NULL PRIMARY KEY,
  user_id        VARCHAR(36)  NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content        TEXT         NOT NULL,
  type           VARCHAR(30)  NOT NULL DEFAULT 'community'
                 CHECK (type IN ('community','baptism_anniversary','parish_event','research')),
  image_url      VARCHAR(500) NULL,
  event_date     VARCHAR(100) NULL,
  event_location VARCHAR(255) NULL,
  baptism_year   INT          NULL,
  is_pinned      SMALLINT     DEFAULT 0,
  is_approved    SMALLINT     DEFAULT 1,
  created_at     TIMESTAMP    DEFAULT CURRENT_TIMESTAMP,
  updated_at     TIMESTAMP    DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_posts_user_id    ON posts(user_id);
CREATE INDEX IF NOT EXISTS idx_posts_created_at ON posts(created_at);

CREATE TABLE IF NOT EXISTS post_likes (
  post_id    VARCHAR(36) NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id    VARCHAR(36) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMP   DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (post_id, user_id)
);

CREATE TABLE IF NOT EXISTS comments (
  id         VARCHAR(36) NOT NULL PRIMARY KEY,
  post_id    VARCHAR(36) NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id    VARCHAR(36) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content    TEXT        NOT NULL,
  created_at TIMESTAMP   DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_comments_post_id ON comments(post_id);

CREATE TABLE IF NOT EXISTS baptism_records (
  id             VARCHAR(36)  NOT NULL PRIMARY KEY,
  full_name      VARCHAR(200) NOT NULL,
  baptism_date   DATE         NOT NULL,
  birth_date     DATE         NOT NULL,
  father_name    VARCHAR(200) NOT NULL,
  mother_name    VARCHAR(200) NOT NULL,
  godfather_name VARCHAR(200) NOT NULL,
  godmother_name VARCHAR(200) NULL,
  priest         VARCHAR(200) NOT NULL,
  location       VARCHAR(255) NOT NULL DEFAULT '',
  record_number  VARCHAR(50)  NOT NULL UNIQUE,
  parish_id      VARCHAR(100) NOT NULL DEFAULT 'parish',
  verified       SMALLINT     DEFAULT 0,
  notes          TEXT         NULL,
  created_by     VARCHAR(36)  NULL REFERENCES users(id) ON DELETE SET NULL,
  created_at     TIMESTAMP    DEFAULT CURRENT_TIMESTAMP,
  updated_at     TIMESTAMP    DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_baptism_records_full_name    ON baptism_records(full_name);
CREATE INDEX IF NOT EXISTS idx_baptism_records_baptism_date ON baptism_records(baptism_date);

-- Internal sacramental records (replaces the external per-parish DB).
-- Matches the SVF external table's columns so the frontend is unchanged.
CREATE TABLE IF NOT EXISTS sacramental_records (
  id               VARCHAR(36)  NOT NULL PRIMARY KEY,
  name             VARCHAR(200) NOT NULL,
  birthday         VARCHAR(100) NULL,           -- kept as text: "September 24, 1995"
  parents_name     VARCHAR(300) NULL,
  baptized_by      VARCHAR(200) NULL,
  canonical_book   VARCHAR(100) NULL,
  baptismal_date   VARCHAR(100) NULL,
  godparents_name  VARCHAR(300) NULL,
  confirmed_by     VARCHAR(200) NULL,
  confirmbook_no   VARCHAR(100) NULL,
  confirmed_date   VARCHAR(100) NULL,
  confirm_sponsor  VARCHAR(300) NULL,
  created_by       VARCHAR(36)  NULL REFERENCES users(id) ON DELETE SET NULL,
  created_at       TIMESTAMP    DEFAULT CURRENT_TIMESTAMP,
  updated_at       TIMESTAMP    DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_sacramental_records_name ON sacramental_records(name);

-- Marriage registry (church certificate + civil contract numbers on one entry).
CREATE TABLE IF NOT EXISTS marriage_records (
  id                VARCHAR(36)  NOT NULL PRIMARY KEY,
  groom_name        VARCHAR(200) NOT NULL,
  bride_name        VARCHAR(200) NOT NULL,
  marriage_date     DATE         NOT NULL,
  groom_father_name VARCHAR(200) NULL,
  groom_mother_name VARCHAR(200) NULL,
  bride_father_name VARCHAR(200) NULL,
  bride_mother_name VARCHAR(200) NULL,
  sponsors_names    VARCHAR(400) NULL,  -- principal sponsors / witnesses
  priest            VARCHAR(200) NOT NULL,
  location          VARCHAR(255) NOT NULL DEFAULT '',
  record_number     VARCHAR(50)  NOT NULL UNIQUE,  -- church registry no.
  contract_no       VARCHAR(100) NULL,             -- civil marriage contract no.
  parish_id         VARCHAR(100) NOT NULL DEFAULT 'parish',
  notes             TEXT         NULL,
  created_by        VARCHAR(36)  NULL REFERENCES users(id) ON DELETE SET NULL,
  created_at        TIMESTAMP    DEFAULT CURRENT_TIMESTAMP,
  updated_at        TIMESTAMP    DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_marriage_groom ON marriage_records(groom_name);
CREATE INDEX IF NOT EXISTS idx_marriage_bride ON marriage_records(bride_name);
CREATE INDEX IF NOT EXISTS idx_marriage_date  ON marriage_records(marriage_date);

-- Death / funeral registry.
CREATE TABLE IF NOT EXISTS death_records (
  id             VARCHAR(36)  NOT NULL PRIMARY KEY,
  full_name      VARCHAR(200) NOT NULL,
  death_date     DATE         NOT NULL,
  birth_date     DATE         NULL,
  age            SMALLINT     NULL,
  residence      VARCHAR(255) NULL,
  spouse_name    VARCHAR(200) NULL,
  informant_name VARCHAR(200) NULL,  -- next of kin / informant
  cause_of_death VARCHAR(255) NULL,
  cemetery       VARCHAR(255) NULL,
  priest         VARCHAR(200) NULL,
  record_number  VARCHAR(50)  NOT NULL UNIQUE,
  parish_id      VARCHAR(100) NOT NULL DEFAULT 'parish',
  notes          TEXT         NULL,
  created_by     VARCHAR(36)  NULL REFERENCES users(id) ON DELETE SET NULL,
  created_at     TIMESTAMP    DEFAULT CURRENT_TIMESTAMP,
  updated_at     TIMESTAMP    DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_death_name ON death_records(full_name);
CREATE INDEX IF NOT EXISTS idx_death_date ON death_records(death_date);

-- BEC (Basic Ecclesial Community) monthly dues ledger.
CREATE TABLE IF NOT EXISTS becs (
  id              VARCHAR(36)   NOT NULL PRIMARY KEY,
  name            VARCHAR(150)  NOT NULL UNIQUE,
  expected_amount NUMERIC(12,2) NULL,          -- default monthly dues for its donors
  created_at      TIMESTAMP     DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE becs ADD COLUMN IF NOT EXISTS expected_amount NUMERIC(12,2) NULL;

CREATE TABLE IF NOT EXISTS donors (
  id              VARCHAR(36)   NOT NULL PRIMARY KEY,
  name            VARCHAR(200)  NOT NULL,
  address         VARCHAR(300)  NULL,
  bec_id          VARCHAR(36)   NULL REFERENCES becs(id) ON DELETE SET NULL,
  gcash_number    VARCHAR(20)   NULL,
  user_id         VARCHAR(36)   NULL REFERENCES users(id) ON DELETE SET NULL,
  expected_amount NUMERIC(12,2) NULL,          -- overrides BEC default; NULL = inherit
  is_active       SMALLINT      DEFAULT 1,
  notes           TEXT          NULL,
  created_by      VARCHAR(36)   NULL REFERENCES users(id) ON DELETE SET NULL,
  created_at      TIMESTAMP     DEFAULT CURRENT_TIMESTAMP,
  updated_at      TIMESTAMP     DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE donors ADD COLUMN IF NOT EXISTS expected_amount NUMERIC(12,2) NULL;
CREATE INDEX IF NOT EXISTS idx_donors_name ON donors(name);
CREATE INDEX IF NOT EXISTS idx_donors_bec  ON donors(bec_id);

-- Payments ledger — multiple payments per donor per month (partials).
-- Paid status = SUM(payments) vs expected_amount (donor, else BEC).
CREATE TABLE IF NOT EXISTS contribution_payments (
  id          VARCHAR(36)    NOT NULL PRIMARY KEY,
  -- NULL while a member-reported payment waits for admin to match a donor
  donor_id    VARCHAR(36)    NULL REFERENCES donors(id) ON DELETE CASCADE,
  year        SMALLINT       NOT NULL,
  month       SMALLINT       NOT NULL,
  amount      NUMERIC(12,2)  NOT NULL,
  method      VARCHAR(20)    NOT NULL DEFAULT 'cash',
  reference   VARCHAR(120)   NULL,
  gcash_sender VARCHAR(100)  NULL,
  receipt_url VARCHAR(500)   NULL,
  status      VARCHAR(10)    NOT NULL DEFAULT 'confirmed', -- confirmed|pending|rejected|voided
  voided_at   TIMESTAMP      NULL,            -- set when a confirmed/pending payment is voided (soft delete)
  void_reason TEXT           NULL,            -- reason code / note for the void
  voided_by   VARCHAR(36)    NULL REFERENCES users(id) ON DELETE SET NULL,
  -- reversal_of links a replacement/correction payment back to the payment it voids/replaces,
  -- preserving an immutable audit trail instead of overwriting or deleting.
  reversal_of VARCHAR(36)    NULL REFERENCES contribution_payments(id) ON DELETE SET NULL,
  submitted_by VARCHAR(36)   NULL REFERENCES users(id) ON DELETE SET NULL,
  recorded_by VARCHAR(36)    NULL REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMP      DEFAULT CURRENT_TIMESTAMP,
  updated_at  TIMESTAMP      DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_payments_donor_month ON contribution_payments(donor_id, year, month);
CREATE INDEX IF NOT EXISTS idx_payments_year_month  ON contribution_payments(year, month);
-- Idempotent upgrades for databases created before the approval workflow:
ALTER TABLE contribution_payments ADD COLUMN IF NOT EXISTS status VARCHAR(10) NOT NULL DEFAULT 'confirmed';
ALTER TABLE contribution_payments ADD COLUMN IF NOT EXISTS submitted_by VARCHAR(36) NULL;
ALTER TABLE contribution_payments ALTER COLUMN donor_id DROP NOT NULL;
CREATE INDEX IF NOT EXISTS idx_payments_status ON contribution_payments(status);
-- Idempotent upgrades for immutability / audit trail (this change):
ALTER TABLE contribution_payments ADD COLUMN IF NOT EXISTS voided_at TIMESTAMP NULL;
ALTER TABLE contribution_payments ADD COLUMN IF NOT EXISTS void_reason TEXT NULL;
ALTER TABLE contribution_payments ADD COLUMN IF NOT EXISTS voided_by VARCHAR(36) NULL;
ALTER TABLE contribution_payments ADD COLUMN IF NOT EXISTS reversal_of VARCHAR(36) NULL;
CREATE INDEX IF NOT EXISTS idx_payments_reversal ON contribution_payments(reversal_of);
CREATE INDEX IF NOT EXISTS idx_payments_voided_at ON contribution_payments(voided_at);
-- Unique formatted transaction reference for confirmed payments (receipt number).
-- Partially unique: multiple NULLs allowed, but no two confirmed payments share a receipt_no.
ALTER TABLE contribution_payments ADD COLUMN IF NOT EXISTS receipt_no VARCHAR(50) NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_payments_receipt_no
  ON contribution_payments(receipt_no) WHERE receipt_no IS NOT NULL;

-- Pre-numbered blank receipt stock: numbers allocated server-side when the
-- office prints blank receipt sheets; consumed when a manual payment entry
-- references the physical slip's number. Never auto-released on void —
-- mirrors paper booklet control.
CREATE TABLE IF NOT EXISTS receipt_blanks (
  id               VARCHAR(36) PRIMARY KEY,
  receipt_no       VARCHAR(50) NOT NULL UNIQUE,
  printed_by       VARCHAR(36) NULL REFERENCES users(id) ON DELETE SET NULL,
  printed_at       TIMESTAMP   NOT NULL DEFAULT NOW(),
  used_payment_id  VARCHAR(36) NULL REFERENCES contribution_payments(id) ON DELETE SET NULL,
  created_at       TIMESTAMP   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_receipt_blanks_unused
  ON receipt_blanks(receipt_no) WHERE used_payment_id IS NULL;

-- Dedup log so the reminder cron never double-notifies a donor/month.
CREATE TABLE IF NOT EXISTS contribution_reminders (
  donor_id VARCHAR(36) NOT NULL REFERENCES donors(id) ON DELETE CASCADE,
  year     SMALLINT    NOT NULL,
  month    SMALLINT    NOT NULL,
  sent_at  TIMESTAMP   DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (donor_id, year, month)
);

-- Legacy single-row table from the first finance release. Migrated into
-- contribution_payments and dropped by scripts/migrate.js — kept here only
-- so fresh installs that never had it still validate.
CREATE TABLE IF NOT EXISTS contributions (
  id          VARCHAR(36)    NOT NULL PRIMARY KEY,
  donor_id    VARCHAR(36)    NOT NULL REFERENCES donors(id) ON DELETE CASCADE,
  year        SMALLINT       NOT NULL,
  month       SMALLINT       NOT NULL,
  amount      NUMERIC(12,2)  NOT NULL,
  method      VARCHAR(20)    NOT NULL DEFAULT 'cash',
  reference   VARCHAR(120)   NULL,
  receipt_url VARCHAR(500)   NULL,
  recorded_by VARCHAR(36)    NULL REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMP      DEFAULT CURRENT_TIMESTAMP,
  updated_at  TIMESTAMP      DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (donor_id, year, month)
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id          VARCHAR(36)  NOT NULL PRIMARY KEY,
  user_id     VARCHAR(36)  NULL REFERENCES users(id) ON DELETE SET NULL,
  action      VARCHAR(100) NOT NULL,
  target_type VARCHAR(50)  NULL,
  target_id   VARCHAR(36)  NULL,
  details     JSONB        NULL,
  ip_address  VARCHAR(45)  NULL,
  created_at  TIMESTAMP    DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_user_id    ON audit_logs(user_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at);

CREATE TABLE IF NOT EXISTS follows (
  follower_id  VARCHAR(36) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  following_id VARCHAR(36) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at   TIMESTAMP   DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (follower_id, following_id)
);
CREATE INDEX IF NOT EXISTS idx_follows_follower  ON follows(follower_id);
CREATE INDEX IF NOT EXISTS idx_follows_following ON follows(following_id);

CREATE TABLE IF NOT EXISTS messages (
  id          VARCHAR(36)  NOT NULL PRIMARY KEY,
  sender_id   VARCHAR(36)  NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  receiver_id VARCHAR(36)  NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content     TEXT         NOT NULL DEFAULT '',
  image_url   VARCHAR(500) NULL,
  is_read     SMALLINT     NOT NULL DEFAULT 0,
  created_at  TIMESTAMP    DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_messages_sender       ON messages(sender_id);
CREATE INDEX IF NOT EXISTS idx_messages_receiver     ON messages(receiver_id);
CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(sender_id, receiver_id);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id         BIGINT       GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    VARCHAR(36)  NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint   VARCHAR(500) NOT NULL,
  p256dh     VARCHAR(255) NOT NULL,
  auth       VARCHAR(100) NOT NULL,
  created_at TIMESTAMP    DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP    DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_user_endpoint ON push_subscriptions(user_id, endpoint);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user ON push_subscriptions(user_id);

-- ─────────────────────────────────────────────────────────────────────────────
-- Group chats
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS group_chats (
  id         VARCHAR(36)  NOT NULL PRIMARY KEY,
  name       VARCHAR(100) NOT NULL,
  avatar     VARCHAR(500) NULL,
  created_by VARCHAR(36)  NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMP    DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS group_members (
  group_id  VARCHAR(36) NOT NULL REFERENCES group_chats(id) ON DELETE CASCADE,
  user_id   VARCHAR(36) NOT NULL REFERENCES users(id)      ON DELETE CASCADE,
  role      VARCHAR(10) NOT NULL DEFAULT 'member' CHECK (role IN ('admin','member')),
  joined_at TIMESTAMP   DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (group_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_group_members_group ON group_members(group_id);
CREATE INDEX IF NOT EXISTS idx_group_members_user  ON group_members(user_id);

CREATE TABLE IF NOT EXISTS group_messages (
  id         VARCHAR(36)  NOT NULL PRIMARY KEY,
  group_id   VARCHAR(36)  NOT NULL REFERENCES group_chats(id) ON DELETE CASCADE,
  sender_id  VARCHAR(36)  NOT NULL REFERENCES users(id)       ON DELETE CASCADE,
  content    TEXT         NOT NULL DEFAULT '',
  image_url  VARCHAR(500) NULL,
  created_at TIMESTAMP    DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_group_messages_group ON group_messages(group_id);
CREATE INDEX IF NOT EXISTS idx_group_messages_time  ON group_messages(group_id, created_at);

-- ─────────────────────────────────────────────────────────────────────────────
-- Rewards & wallet
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS user_points (
  user_id          VARCHAR(36) NOT NULL PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  total_points     BIGINT      NOT NULL DEFAULT 0,
  purchased_points BIGINT      NOT NULL DEFAULT 0,
  gifted_points    BIGINT      NOT NULL DEFAULT 0,
  updated_at       TIMESTAMP   DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS point_transactions (
  id         VARCHAR(36) NOT NULL PRIMARY KEY,
  user_id    VARCHAR(36) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  action     VARCHAR(50) NOT NULL,
  points     BIGINT      NOT NULL,
  ref_id     VARCHAR(36) NULL,
  created_at TIMESTAMP   DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_pt_user       ON point_transactions(user_id);
CREATE INDEX IF NOT EXISTS idx_pt_action     ON point_transactions(action);
CREATE INDEX IF NOT EXISTS idx_pt_created_at ON point_transactions(created_at);

CREATE TABLE IF NOT EXISTS app_notifications (
  id         VARCHAR(36)  NOT NULL PRIMARY KEY,
  user_id    VARCHAR(36)  NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category   VARCHAR(50)  NOT NULL DEFAULT 'activity',
  title      VARCHAR(180) NOT NULL,
  body       VARCHAR(500) NOT NULL DEFAULT '',
  url        VARCHAR(500) NOT NULL DEFAULT '/',
  read_at    TIMESTAMP    NULL,
  created_at TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_app_notifications_user_created
  ON app_notifications(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_app_notifications_user_unread
  ON app_notifications(user_id, read_at);

CREATE TABLE IF NOT EXISTS user_badges (
  id         VARCHAR(36) NOT NULL PRIMARY KEY,
  user_id    VARCHAR(36) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  badge_slug VARCHAR(50) NOT NULL,
  earned_at  TIMESTAMP   DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_user_badge ON user_badges(user_id, badge_slug);
CREATE INDEX IF NOT EXISTS idx_ub_user ON user_badges(user_id);

CREATE TABLE IF NOT EXISTS gbless_topup_requests (
  id            VARCHAR(36)    NOT NULL PRIMARY KEY,
  user_id       VARCHAR(36)    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  gcash_ref     VARCHAR(100)   NOT NULL,
  gcash_sender  VARCHAR(100)   NOT NULL,
  amount_php    DECIMAL(10,2)  NOT NULL,
  gbless_amount BIGINT         NOT NULL,
  receipt_url   VARCHAR(500)   NULL,
  status        VARCHAR(20)    NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending','approved','rejected')),
  admin_note    TEXT           NULL,
  reviewed_by   VARCHAR(36)    NULL REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at   TIMESTAMP      NULL,
  created_at    TIMESTAMP      DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_topup_user   ON gbless_topup_requests(user_id);
CREATE INDEX IF NOT EXISTS idx_topup_status ON gbless_topup_requests(status);

CREATE TABLE IF NOT EXISTS gcash_reference_claims (
  gcash_ref    VARCHAR(120) NOT NULL PRIMARY KEY,
  source_type  VARCHAR(20)  NOT NULL CHECK (source_type IN ('topup', 'contribution')),
  source_id    VARCHAR(36)  NOT NULL,
  created_at   TIMESTAMP    DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (source_type, source_id)
);
INSERT INTO gcash_reference_claims (gcash_ref, source_type, source_id)
SELECT UPPER(TRIM(gcash_ref)), 'topup', id
FROM gbless_topup_requests
WHERE status <> 'rejected' AND TRIM(gcash_ref) <> ''
ON CONFLICT DO NOTHING;
INSERT INTO gcash_reference_claims (gcash_ref, source_type, source_id)
SELECT UPPER(TRIM(reference)), 'contribution', id
FROM contribution_payments
WHERE status IN ('pending', 'confirmed') AND method = 'gcash'
  AND reference IS NOT NULL AND TRIM(reference) <> ''
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS gbless_cashout_requests (
  id            VARCHAR(36)    NOT NULL PRIMARY KEY,
  user_id       VARCHAR(36)    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  gbless_amount BIGINT         NOT NULL,
  amount_php    DECIMAL(10,2)  NOT NULL,
  gcash_number  VARCHAR(20)    NOT NULL,
  gcash_name    VARCHAR(100)   NOT NULL,
  status        VARCHAR(20)    NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending','approved','rejected')),
  admin_note    TEXT           NULL,
  reviewed_by   VARCHAR(36)    NULL REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at   TIMESTAMP      NULL,
  created_at    TIMESTAMP      DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_cashout_user   ON gbless_cashout_requests(user_id);
CREATE INDEX IF NOT EXISTS idx_cashout_status ON gbless_cashout_requests(status);

CREATE TABLE IF NOT EXISTS gbless_gifts (
  id            VARCHAR(36)  NOT NULL PRIMARY KEY,
  sender_id     VARCHAR(36)  NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  receiver_id   VARCHAR(36)  NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  gbless_amount BIGINT       NOT NULL,
  message       VARCHAR(255) NULL,
  created_at    TIMESTAMP    DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_gifts_sender   ON gbless_gifts(sender_id);
CREATE INDEX IF NOT EXISTS idx_gifts_receiver ON gbless_gifts(receiver_id);

-- ─────────────────────────────────────────────────────────────────────────────
-- Family groups & ministries
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS family_groups (
  id          VARCHAR(36)  NOT NULL PRIMARY KEY,
  name        VARCHAR(100) NOT NULL,
  description TEXT         NULL,
  created_by  VARCHAR(36)  NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TIMESTAMP    DEFAULT CURRENT_TIMESTAMP,
  updated_at  TIMESTAMP    DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS family_group_members (
  group_id     VARCHAR(36) NOT NULL REFERENCES family_groups(id) ON DELETE CASCADE,
  user_id      VARCHAR(36) NOT NULL REFERENCES users(id)         ON DELETE CASCADE,
  relationship VARCHAR(20) NOT NULL DEFAULT 'other'
               CHECK (relationship IN ('parent','child','spouse','sibling','grandparent','grandchild','relative','other')),
  joined_at    TIMESTAMP   DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (group_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_fgm_group ON family_group_members(group_id);
CREATE INDEX IF NOT EXISTS idx_fgm_user  ON family_group_members(user_id);

CREATE TABLE IF NOT EXISTS ministries (
  id            VARCHAR(36)  NOT NULL PRIMARY KEY,
  name          VARCHAR(100) NOT NULL,
  description   TEXT         NULL,
  schedule      VARCHAR(255) NULL,
  contact_name  VARCHAR(100) NULL,
  contact_email VARCHAR(255) NULL,
  created_by    VARCHAR(36)  NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at    TIMESTAMP    DEFAULT CURRENT_TIMESTAMP,
  updated_at    TIMESTAMP    DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS ministry_members (
  ministry_id VARCHAR(36) NOT NULL REFERENCES ministries(id) ON DELETE CASCADE,
  user_id     VARCHAR(36) NOT NULL REFERENCES users(id)      ON DELETE CASCADE,
  joined_at   TIMESTAMP   DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (ministry_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_mm_ministry ON ministry_members(ministry_id);
CREATE INDEX IF NOT EXISTS idx_mm_user     ON ministry_members(user_id);

-- Link sacramental records to the member's user account so members can see
-- their own registries and admins can match reports without name guessing.
ALTER TABLE baptism_records     ADD COLUMN IF NOT EXISTS user_id        VARCHAR(36) NULL REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE sacramental_records ADD COLUMN IF NOT EXISTS user_id        VARCHAR(36) NULL REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE marriage_records    ADD COLUMN IF NOT EXISTS user_id        VARCHAR(36) NULL REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE marriage_records    ADD COLUMN IF NOT EXISTS spouse_user_id VARCHAR(36) NULL REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE death_records       ADD COLUMN IF NOT EXISTS user_id        VARCHAR(36) NULL REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_baptism_records_user     ON baptism_records(user_id);
CREATE INDEX IF NOT EXISTS idx_sacramental_records_user ON sacramental_records(user_id);
CREATE INDEX IF NOT EXISTS idx_marriage_user            ON marriage_records(user_id);
CREATE INDEX IF NOT EXISTS idx_marriage_spouse_user     ON marriage_records(spouse_user_id);
CREATE INDEX IF NOT EXISTS idx_death_user               ON death_records(user_id);

CREATE TABLE IF NOT EXISTS parish_events (
  id          VARCHAR(36) PRIMARY KEY,
  parish_id   VARCHAR(64) NOT NULL,
  title       VARCHAR(200) NOT NULL,
  description TEXT,
  event_type  VARCHAR(32) NOT NULL DEFAULT 'other',
  event_date  DATE NOT NULL,
  start_time  VARCHAR(8),
  end_time    VARCHAR(8),
  location    VARCHAR(200),
  is_all_day  BOOLEAN NOT NULL DEFAULT TRUE,
  created_by  VARCHAR(36) REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_parish_events_date ON parish_events (parish_id, event_date);

ALTER TABLE parish_events ADD COLUMN IF NOT EXISTS recurrence VARCHAR(16) NOT NULL DEFAULT 'none';
ALTER TABLE parish_events ADD COLUMN IF NOT EXISTS recurrence_end DATE;

CREATE TABLE IF NOT EXISTS service_requests (
  id                 VARCHAR(36) PRIMARY KEY,
  parish_id          VARCHAR(64) NOT NULL,
  user_id            VARCHAR(36) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type               VARCHAR(32) NOT NULL,
  status             VARCHAR(16) NOT NULL DEFAULT 'pending',
  intention_category VARCHAR(32),
  person_name        VARCHAR(200),
  intention_text     TEXT,
  preferred_date     DATE,
  preferred_time     VARCHAR(8),
  contact_phone      VARCHAR(32),
  notes              TEXT,
  admin_notes        TEXT,
  reviewed_by        VARCHAR(36) REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at        TIMESTAMPTZ,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_service_requests_parish_status ON service_requests (parish_id, status, created_at);
CREATE INDEX IF NOT EXISTS idx_service_requests_user ON service_requests (user_id, created_at);
