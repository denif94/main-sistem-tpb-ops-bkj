-- PT TPB Operations Management System
-- Migration 0001: Customer Master & Work Location (Task 01)
-- Target: Cloudflare D1 / SQLite (local development only)
--
-- Conventions:
--   * Opaque stable TEXT primary keys generated server-side with crypto.randomUUID().
--   * Timestamps are INTEGER Unix epoch milliseconds in UTC; UI formats in Asia/Makassar (WITA).
--   * No Vehicle Master, no GPS/Dashcam device tables, no manual device counts,
--     and no combined GPS/Dashcam dismantle-history fields are included here.
--   * Foreign keys use ON UPDATE RESTRICT ON DELETE RESTRICT to protect history.
--   * Hard deletes on customers and work_locations are blocked by triggers; use status = 'INACTIVE'.

CREATE TABLE customers (
  customer_id   TEXT PRIMARY KEY,
  customer_code TEXT NOT NULL COLLATE NOCASE UNIQUE,
  customer_name TEXT NOT NULL,
  pic1_name     TEXT NOT NULL,
  pic1_phone    TEXT NOT NULL,
  pic2_name     TEXT,
  pic2_phone    TEXT,
  status        TEXT NOT NULL DEFAULT 'ACTIVE'
                CHECK (status IN ('ACTIVE', 'INACTIVE')),
  version       INTEGER NOT NULL DEFAULT 1
                CHECK (version >= 1),
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  CHECK (length(trim(customer_id)) > 0),
  CHECK (length(trim(customer_code)) > 0),
  CHECK (length(trim(customer_name)) > 0),
  CHECK (length(trim(pic1_name)) > 0),
  CHECK (length(trim(pic1_phone)) > 0),
  CHECK (
    (pic2_name IS NULL AND pic2_phone IS NULL)
    OR (
      pic2_name IS NOT NULL AND length(trim(pic2_name)) > 0
      AND pic2_phone IS NOT NULL AND length(trim(pic2_phone)) > 0
    )
  ),
  CHECK (updated_at >= created_at)
);

CREATE INDEX idx_customers_status_name
  ON customers(status, customer_name COLLATE NOCASE);

CREATE TRIGGER trg_customers_immutable_code
BEFORE UPDATE OF customer_code ON customers
WHEN NEW.customer_code != OLD.customer_code
BEGIN
  SELECT RAISE(ABORT, 'CUSTOMER_CODE_IMMUTABLE');
END;

CREATE TRIGGER trg_customers_prevent_delete
BEFORE DELETE ON customers
BEGIN
  SELECT RAISE(ABORT, 'CUSTOMER_HARD_DELETE_FORBIDDEN');
END;

CREATE TABLE customer_pic_history (
  pic_history_id TEXT PRIMARY KEY,
  customer_id    TEXT NOT NULL,
  version        INTEGER NOT NULL CHECK (version >= 1),
  pic1_name      TEXT NOT NULL,
  pic1_phone     TEXT NOT NULL,
  pic2_name      TEXT,
  pic2_phone     TEXT,
  changed_by     TEXT NOT NULL,
  change_reason  TEXT,
  occurred_at    INTEGER NOT NULL,
  FOREIGN KEY (customer_id) REFERENCES customers(customer_id)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  CHECK (length(trim(pic1_name)) > 0),
  CHECK (length(trim(pic1_phone)) > 0),
  CHECK (
    (pic2_name IS NULL AND pic2_phone IS NULL)
    OR (
      pic2_name IS NOT NULL AND length(trim(pic2_name)) > 0
      AND pic2_phone IS NOT NULL AND length(trim(pic2_phone)) > 0
    )
  )
);

CREATE INDEX idx_customer_pic_history_customer
  ON customer_pic_history(customer_id, version DESC);

CREATE TRIGGER trg_customer_pic_history_no_update
BEFORE UPDATE ON customer_pic_history
BEGIN
  SELECT RAISE(ABORT, 'PIC_HISTORY_IMMUTABLE');
END;

CREATE TRIGGER trg_customer_pic_history_no_delete
BEFORE DELETE ON customer_pic_history
BEGIN
  SELECT RAISE(ABORT, 'PIC_HISTORY_IMMUTABLE');
END;

CREATE TABLE work_locations (
  work_location_id TEXT PRIMARY KEY,
  customer_id      TEXT NOT NULL,
  location_code    TEXT NOT NULL COLLATE NOCASE,
  location_name    TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'ACTIVE'
                   CHECK (status IN ('ACTIVE', 'INACTIVE')),
  version          INTEGER NOT NULL DEFAULT 1
                   CHECK (version >= 1),
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  UNIQUE (customer_id, location_code),
  -- Composite key supports future same-Customer foreign keys (e.g., Operational Tickets / Batches).
  UNIQUE (work_location_id, customer_id),
  FOREIGN KEY (customer_id) REFERENCES customers(customer_id)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  CHECK (length(trim(work_location_id)) > 0),
  CHECK (length(trim(location_code)) > 0),
  CHECK (length(trim(location_name)) > 0),
  CHECK (updated_at >= created_at)
);

CREATE INDEX idx_work_locations_customer_status
  ON work_locations(customer_id, status, location_name COLLATE NOCASE);

CREATE TRIGGER trg_work_locations_immutable_customer
BEFORE UPDATE OF customer_id ON work_locations
WHEN NEW.customer_id != OLD.customer_id
BEGIN
  SELECT RAISE(ABORT, 'CUSTOMER_REASSIGNMENT_FORBIDDEN');
END;

CREATE TRIGGER trg_work_locations_prevent_delete
BEFORE DELETE ON work_locations
BEGIN
  SELECT RAISE(ABORT, 'WORK_LOCATION_HARD_DELETE_FORBIDDEN');
END;

CREATE TABLE audit_events (
  audit_event_id TEXT PRIMARY KEY,
  actor_user_id  TEXT NOT NULL,
  actor_role     TEXT NOT NULL
                 CHECK (actor_role IN ('TECHNICIAN', 'SUPERVISOR', 'MANAGER', 'SUPERUSER', 'SYSTEM')),
  action_code    TEXT NOT NULL,
  entity_type    TEXT NOT NULL,
  entity_id      TEXT NOT NULL,
  prior_version  INTEGER,
  new_version    INTEGER,
  reason_text    TEXT,
  correlation_id TEXT,
  source         TEXT NOT NULL,
  metadata_json  TEXT,
  occurred_at    INTEGER NOT NULL,
  CHECK (length(trim(audit_event_id)) > 0),
  CHECK (length(trim(actor_user_id)) > 0),
  CHECK (length(trim(action_code)) > 0),
  CHECK (length(trim(entity_type)) > 0),
  CHECK (length(trim(entity_id)) > 0),
  CHECK (length(trim(source)) > 0)
);

CREATE INDEX idx_audit_events_entity
  ON audit_events(entity_type, entity_id, occurred_at DESC);

CREATE TRIGGER trg_audit_events_no_update
BEFORE UPDATE ON audit_events
BEGIN
  SELECT RAISE(ABORT, 'AUDIT_EVENT_IMMUTABLE');
END;

CREATE TRIGGER trg_audit_events_no_delete
BEFORE DELETE ON audit_events
BEGIN
  SELECT RAISE(ABORT, 'AUDIT_EVENT_IMMUTABLE');
END;
