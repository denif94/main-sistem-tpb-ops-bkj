-- PT TPB Operations Management System
-- Migration 0004: Authentication, Users & Location Scopes (Task 04)
-- Target: Cloudflare D1 / SQLite (local development only)
--
-- Notes:
--   * Credentials are stored separately from the user profile as PBKDF2-HMAC-SHA256
--     hash + per-user salt. No plaintext password, token, or activation code is stored.
--   * Sessions use opaque random tokens; only a SHA-256 token hash is stored.
--   * user_location_scopes is effective-dated and history-preserving (no hard delete).
--   * Users with operational history are never hard-deleted; deactivate instead.
--   * Superuser accounts are ordinary rows; multiple Superusers are supported.

CREATE TABLE users (
  user_id           TEXT PRIMARY KEY,
  username          TEXT NOT NULL COLLATE NOCASE UNIQUE,
  auth_subject      TEXT NOT NULL UNIQUE,
  employee_number   TEXT COLLATE NOCASE UNIQUE,
  display_name      TEXT NOT NULL,
  role              TEXT NOT NULL CHECK (role IN ('TECHNICIAN', 'SUPERVISOR', 'MANAGER', 'SUPERUSER')),
  status            TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'INACTIVE', 'SUSPENDED')),
  profile_photo_ref TEXT,
  position_title    TEXT,
  join_date         TEXT,
  version           INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL,
  CHECK (length(trim(user_id)) > 0),
  CHECK (length(trim(username)) > 0),
  CHECK (length(trim(auth_subject)) > 0),
  CHECK (length(trim(display_name)) > 0),
  CHECK (employee_number IS NULL OR length(trim(employee_number)) > 0),
  CHECK (join_date IS NULL OR join_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  CHECK (updated_at >= created_at)
);

CREATE INDEX idx_users_role_status
  ON users(role, status, display_name COLLATE NOCASE);

CREATE TRIGGER trg_users_prevent_delete
BEFORE DELETE ON users
BEGIN
  SELECT RAISE(ABORT, 'USER_HARD_DELETE_FORBIDDEN');
END;

CREATE TRIGGER trg_users_identity_immutable
BEFORE UPDATE OF user_id, username, auth_subject, created_at ON users
WHEN NEW.user_id != OLD.user_id
  OR NEW.username != OLD.username
  OR NEW.auth_subject != OLD.auth_subject
  OR NEW.created_at != OLD.created_at
BEGIN
  SELECT RAISE(ABORT, 'USER_IDENTITY_IMMUTABLE');
END;

CREATE TABLE user_credentials (
  user_id             TEXT PRIMARY KEY,
  password_hash       TEXT NOT NULL,
  password_salt       TEXT NOT NULL,
  password_iterations INTEGER NOT NULL CHECK (password_iterations >= 10000),
  password_changed_at INTEGER NOT NULL,
  created_at          INTEGER NOT NULL,
  updated_at          INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(user_id)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  CHECK (length(trim(password_hash)) > 0),
  CHECK (length(trim(password_salt)) > 0),
  CHECK (updated_at >= created_at)
);

CREATE TRIGGER trg_user_credentials_prevent_delete
BEFORE DELETE ON user_credentials
BEGIN
  SELECT RAISE(ABORT, 'USER_CREDENTIAL_HISTORY_IMMUTABLE');
END;

CREATE TABLE user_activation_codes (
  code_id     TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL,
  code_hash   TEXT NOT NULL UNIQUE,
  expires_at  INTEGER NOT NULL,
  used_at     INTEGER,
  created_by  TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(user_id)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  CHECK (length(trim(code_hash)) > 0),
  CHECK (expires_at > created_at)
);

CREATE INDEX idx_user_activation_codes_user
  ON user_activation_codes(user_id, expires_at DESC);

CREATE TRIGGER trg_user_activation_codes_prevent_delete
BEFORE DELETE ON user_activation_codes
BEGIN
  SELECT RAISE(ABORT, 'ACTIVATION_CODE_HISTORY_IMMUTABLE');
END;

CREATE TRIGGER trg_user_activation_codes_immutable
BEFORE UPDATE OF code_id, user_id, code_hash, expires_at, created_by, created_at ON user_activation_codes
WHEN NEW.code_id != OLD.code_id
  OR NEW.user_id != OLD.user_id
  OR NEW.code_hash != OLD.code_hash
  OR NEW.expires_at != OLD.expires_at
  OR NEW.created_by != OLD.created_by
  OR NEW.created_at != OLD.created_at
BEGIN
  SELECT RAISE(ABORT, 'ACTIVATION_CODE_IMMUTABLE');
END;

CREATE TABLE user_sessions (
  session_id       TEXT PRIMARY KEY,
  user_id          TEXT NOT NULL,
  token_hash       TEXT NOT NULL UNIQUE,
  created_at       INTEGER NOT NULL,
  last_seen_at     INTEGER NOT NULL,
  expires_at       INTEGER NOT NULL,
  idle_expires_at  INTEGER NOT NULL,
  revoked_at       INTEGER,
  revoke_reason    TEXT,
  FOREIGN KEY (user_id) REFERENCES users(user_id)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  CHECK (length(trim(session_id)) > 0),
  CHECK (length(trim(token_hash)) > 0),
  CHECK (expires_at > created_at),
  CHECK (idle_expires_at >= created_at),
  CHECK (
    (revoked_at IS NULL AND revoke_reason IS NULL)
    OR (revoked_at IS NOT NULL AND revoke_reason IS NOT NULL AND length(trim(revoke_reason)) > 0)
  )
);

CREATE INDEX idx_user_sessions_user
  ON user_sessions(user_id, revoked_at, expires_at);

CREATE INDEX idx_user_sessions_token
  ON user_sessions(token_hash);

CREATE TRIGGER trg_user_sessions_prevent_delete
BEFORE DELETE ON user_sessions
BEGIN
  SELECT RAISE(ABORT, 'SESSION_HISTORY_IMMUTABLE');
END;

CREATE TRIGGER trg_user_sessions_identity_immutable
BEFORE UPDATE OF session_id, user_id, token_hash, created_at, expires_at ON user_sessions
WHEN NEW.session_id != OLD.session_id
  OR NEW.user_id != OLD.user_id
  OR NEW.token_hash != OLD.token_hash
  OR NEW.created_at != OLD.created_at
  OR NEW.expires_at != OLD.expires_at
BEGIN
  SELECT RAISE(ABORT, 'SESSION_IDENTITY_IMMUTABLE');
END;

CREATE TABLE user_location_scopes (
  scope_id         TEXT PRIMARY KEY,
  user_id          TEXT NOT NULL,
  work_location_id TEXT NOT NULL,
  valid_from       INTEGER NOT NULL,
  valid_until      INTEGER,
  status           TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'INACTIVE')),
  granted_by       TEXT NOT NULL,
  reason_code      TEXT NOT NULL,
  version          INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(user_id)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  FOREIGN KEY (work_location_id) REFERENCES work_locations(work_location_id)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  FOREIGN KEY (granted_by) REFERENCES users(user_id)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  CHECK (valid_until IS NULL OR valid_until > valid_from),
  CHECK (length(trim(reason_code)) > 0),
  CHECK (updated_at >= created_at)
);

CREATE UNIQUE INDEX idx_user_location_scopes_one_active
  ON user_location_scopes(user_id, work_location_id) WHERE status = 'ACTIVE';

CREATE INDEX idx_user_location_scopes_user
  ON user_location_scopes(user_id, status, valid_from, valid_until);

CREATE TRIGGER trg_user_location_scopes_prevent_delete
BEFORE DELETE ON user_location_scopes
BEGIN
  SELECT RAISE(ABORT, 'USER_SCOPE_HISTORY_IMMUTABLE');
END;

CREATE TRIGGER trg_user_location_scopes_identity_immutable
BEFORE UPDATE OF scope_id, user_id, work_location_id, valid_from, granted_by, created_at ON user_location_scopes
WHEN NEW.scope_id != OLD.scope_id
  OR NEW.user_id != OLD.user_id
  OR NEW.work_location_id != OLD.work_location_id
  OR NEW.valid_from != OLD.valid_from
  OR NEW.granted_by != OLD.granted_by
  OR NEW.created_at != OLD.created_at
BEGIN
  SELECT RAISE(ABORT, 'USER_SCOPE_IDENTITY_IMMUTABLE');
END;

CREATE TRIGGER trg_user_location_scopes_inactive_immutable
BEFORE UPDATE ON user_location_scopes
WHEN OLD.status = 'INACTIVE'
BEGIN
  SELECT RAISE(ABORT, 'USER_SCOPE_HISTORY_IMMUTABLE');
END;

CREATE TABLE login_rate_limits (
  limit_key         TEXT PRIMARY KEY,
  failed_count      INTEGER NOT NULL DEFAULT 0 CHECK (failed_count >= 0),
  window_started_at INTEGER NOT NULL,
  locked_until      INTEGER,
  updated_at        INTEGER NOT NULL,
  CHECK (length(trim(limit_key)) > 0)
);
