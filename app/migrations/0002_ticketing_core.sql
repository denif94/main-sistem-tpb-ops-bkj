-- PT TPB Operations Management System
-- Migration 0002: Ticketing Core & Ticket Lifecycle (Task 02)
-- Target: Cloudflare D1 / SQLite (local development only)
--
-- Notes:
--   * Canonical Ticket statuses: QUEUED, IN_PROGRESS, PENDING, AWAITING_VERIFICATION, REVISION, CLOSED, CANCELLED.
--   * Ticket reference format: TPB-TKT-YYYY-NNNNNN (WITA business year, server allocated).
--   * Claim, execution and submission history are preserved in separate append-oriented tables.
--   * No Ticket Group, Vehicle Master or Mobilization Batch tables are created here.
--   * Hard deletes of Tickets, claims, executions, submissions and events are blocked by triggers.

CREATE TABLE reference_sequences (
  seq_key    TEXT PRIMARY KEY,
  last_value INTEGER NOT NULL CHECK (last_value >= 0),
  updated_at INTEGER NOT NULL,
  CHECK (length(trim(seq_key)) > 0)
);

CREATE TABLE tickets (
  ticket_id            TEXT PRIMARY KEY,
  ticket_ref           TEXT NOT NULL COLLATE NOCASE UNIQUE,
  ticket_kind          TEXT NOT NULL CHECK (ticket_kind IN ('OPERATIONAL', 'REPORT')),
  ticket_type          TEXT NOT NULL CHECK (ticket_type IN (
                         'INSTALLATION',
                         'MAINTENANCE_PM',
                         'MAINTENANCE_UNPLANNED',
                         'DISMANTLE',
                         'DOWNLOAD_LOG_DATA',
                         'REPORT'
                       )),
  customer_id          TEXT NOT NULL,
  work_location_id     TEXT,
  vehicle_id           TEXT,
  priority             TEXT NOT NULL DEFAULT 'NORMAL' CHECK (priority IN ('NORMAL', 'URGENT')),
  summary              TEXT NOT NULL,
  status               TEXT NOT NULL DEFAULT 'QUEUED' CHECK (status IN (
                         'QUEUED',
                         'IN_PROGRESS',
                         'PENDING',
                         'AWAITING_VERIFICATION',
                         'REVISION',
                         'CLOSED',
                         'CANCELLED'
                       )),
  created_by           TEXT NOT NULL,
  verifier_user_id     TEXT NOT NULL,
  report_title         TEXT,
  report_category      TEXT CHECK (report_category IS NULL OR report_category IN ('DAILY', 'WEEKLY', 'MONTHLY', 'AD_HOC')),
  period_start         TEXT,
  period_end           TEXT,
  request_source       TEXT,
  requestor_name       TEXT,
  requestor_contact    TEXT,
  pending_reason_code  TEXT,
  revision_reason_code TEXT,
  submitted_at         INTEGER,
  submitted_by         TEXT,
  verified_at          INTEGER,
  verified_by          TEXT,
  closed_at            INTEGER,
  closed_by            TEXT,
  cancelled_at         INTEGER,
  cancelled_by         TEXT,
  cancellation_reason  TEXT,
  due_at               INTEGER,
  version              INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at           INTEGER NOT NULL,
  updated_at           INTEGER NOT NULL,
  FOREIGN KEY (customer_id) REFERENCES customers(customer_id)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  -- Composite FK guarantees the Work Location belongs to the same Customer.
  -- SQLite MATCH SIMPLE skips this FK when work_location_id is NULL (Report Ticket).
  FOREIGN KEY (work_location_id, customer_id) REFERENCES work_locations(work_location_id, customer_id)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  CHECK (length(trim(ticket_id)) > 0),
  CHECK (length(trim(ticket_ref)) > 0),
  CHECK (length(trim(summary)) > 0),
  CHECK (length(trim(created_by)) > 0),
  CHECK (length(trim(verifier_user_id)) > 0),
  CHECK (verifier_user_id <> created_by),
  CHECK (updated_at >= created_at),
  CHECK (
    (
      ticket_kind = 'OPERATIONAL'
      AND ticket_type IN ('INSTALLATION', 'MAINTENANCE_PM', 'MAINTENANCE_UNPLANNED', 'DISMANTLE', 'DOWNLOAD_LOG_DATA')
      AND work_location_id IS NOT NULL
      AND vehicle_id IS NOT NULL
      AND length(trim(vehicle_id)) > 0
    )
    OR
    (
      ticket_kind = 'REPORT'
      AND ticket_type = 'REPORT'
      AND work_location_id IS NULL
      AND vehicle_id IS NULL
      AND report_title IS NOT NULL
      AND length(trim(report_title)) > 0
      AND report_category IS NOT NULL
      AND period_start IS NOT NULL
      AND period_end IS NOT NULL
      AND period_start <= period_end
    )
  ),
  CHECK (
    ticket_kind = 'REPORT'
    OR (
      report_title IS NULL
      AND report_category IS NULL
      AND period_start IS NULL
      AND period_end IS NULL
      AND request_source IS NULL
      AND requestor_name IS NULL
      AND requestor_contact IS NULL
    )
  ),
  CHECK (status <> 'PENDING' OR (pending_reason_code IS NOT NULL AND length(trim(pending_reason_code)) > 0)),
  CHECK (status <> 'REVISION' OR (revision_reason_code IS NOT NULL AND length(trim(revision_reason_code)) > 0)),
  CHECK (status <> 'CLOSED' OR (closed_at IS NOT NULL AND verified_at IS NOT NULL)),
  CHECK (
    status <> 'CANCELLED'
    OR (cancelled_at IS NOT NULL AND cancellation_reason IS NOT NULL AND length(trim(cancellation_reason)) > 0)
  )
);

CREATE INDEX idx_tickets_queue
  ON tickets(status, created_at ASC, ticket_id ASC);

CREATE INDEX idx_tickets_customer_status
  ON tickets(customer_id, status, created_at ASC);

CREATE INDEX idx_tickets_verifier_status
  ON tickets(verifier_user_id, status);

CREATE INDEX idx_tickets_status_updated
  ON tickets(status, updated_at DESC);

CREATE TRIGGER trg_tickets_prevent_delete
BEFORE DELETE ON tickets
BEGIN
  SELECT RAISE(ABORT, 'TICKET_HARD_DELETE_FORBIDDEN');
END;

CREATE TRIGGER trg_tickets_ref_immutable
BEFORE UPDATE OF ticket_ref ON tickets
WHEN NEW.ticket_ref != OLD.ticket_ref
BEGIN
  SELECT RAISE(ABORT, 'TICKET_REF_IMMUTABLE');
END;

CREATE TRIGGER trg_tickets_identity_immutable
BEFORE UPDATE OF ticket_kind, ticket_type, customer_id, work_location_id, vehicle_id, created_by, created_at ON tickets
WHEN NEW.ticket_kind != OLD.ticket_kind
  OR NEW.ticket_type != OLD.ticket_type
  OR NEW.customer_id != OLD.customer_id
  OR COALESCE(NEW.work_location_id, '') != COALESCE(OLD.work_location_id, '')
  OR COALESCE(NEW.vehicle_id, '') != COALESCE(OLD.vehicle_id, '')
  OR NEW.created_by != OLD.created_by
  OR NEW.created_at != OLD.created_at
BEGIN
  SELECT RAISE(ABORT, 'TICKET_IDENTITY_IMMUTABLE');
END;

CREATE TABLE ticket_claims (
  claim_id        TEXT PRIMARY KEY,
  ticket_id       TEXT NOT NULL,
  claim_mode      TEXT NOT NULL DEFAULT 'SELF_CLAIM' CHECK (claim_mode IN ('SELF_CLAIM', 'SUPERVISOR_DISPATCH')),
  requested_by    TEXT NOT NULL,
  assigned_to     TEXT NOT NULL,
  assigned_by     TEXT,
  state           TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (state IN ('ACTIVE', 'RELEASED', 'SUPERSEDED')),
  created_at      INTEGER NOT NULL,
  ended_at        INTEGER,
  end_reason_code TEXT,
  version         INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  FOREIGN KEY (ticket_id) REFERENCES tickets(ticket_id)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  CHECK (length(trim(claim_id)) > 0),
  CHECK (length(trim(requested_by)) > 0),
  CHECK (length(trim(assigned_to)) > 0),
  CHECK (state = 'ACTIVE' OR ended_at IS NOT NULL)
);

CREATE UNIQUE INDEX idx_ticket_claims_one_active
  ON ticket_claims(ticket_id) WHERE state = 'ACTIVE';

CREATE INDEX idx_ticket_claims_ticket
  ON ticket_claims(ticket_id, created_at DESC);

CREATE TRIGGER trg_ticket_claims_prevent_delete
BEFORE DELETE ON ticket_claims
BEGIN
  SELECT RAISE(ABORT, 'TICKET_HISTORY_IMMUTABLE');
END;

CREATE TABLE ticket_executions (
  execution_id    TEXT PRIMARY KEY,
  ticket_id       TEXT NOT NULL,
  technician_id   TEXT NOT NULL,
  started_by      TEXT NOT NULL,
  started_at      INTEGER NOT NULL,
  ended_at        INTEGER,
  end_reason_code TEXT,
  version         INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  FOREIGN KEY (ticket_id) REFERENCES tickets(ticket_id)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  CHECK (length(trim(execution_id)) > 0),
  CHECK (length(trim(technician_id)) > 0),
  CHECK (length(trim(started_by)) > 0)
);

CREATE UNIQUE INDEX idx_ticket_executions_one_active
  ON ticket_executions(ticket_id) WHERE ended_at IS NULL;

CREATE INDEX idx_ticket_executions_ticket
  ON ticket_executions(ticket_id, started_at DESC);

CREATE TRIGGER trg_ticket_executions_prevent_delete
BEFORE DELETE ON ticket_executions
BEGIN
  SELECT RAISE(ABORT, 'TICKET_HISTORY_IMMUTABLE');
END;

CREATE TABLE ticket_submissions (
  submission_id       TEXT PRIMARY KEY,
  ticket_id           TEXT NOT NULL,
  submission_kind     TEXT NOT NULL DEFAULT 'COMPLETION' CHECK (submission_kind IN ('COMPLETION')),
  submitted_by        TEXT NOT NULL,
  submitted_at        INTEGER NOT NULL,
  note                TEXT,
  evidence_refs_json  TEXT NOT NULL CHECK (length(trim(evidence_refs_json)) > 2),
  final_output_ref    TEXT,
  FOREIGN KEY (ticket_id) REFERENCES tickets(ticket_id)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  CHECK (length(trim(submission_id)) > 0),
  CHECK (length(trim(submitted_by)) > 0)
);

CREATE INDEX idx_ticket_submissions_ticket
  ON ticket_submissions(ticket_id, submitted_at DESC);

CREATE TRIGGER trg_ticket_submissions_prevent_update
BEFORE UPDATE ON ticket_submissions
BEGIN
  SELECT RAISE(ABORT, 'TICKET_SUBMISSION_IMMUTABLE');
END;

CREATE TRIGGER trg_ticket_submissions_prevent_delete
BEFORE DELETE ON ticket_submissions
BEGIN
  SELECT RAISE(ABORT, 'TICKET_SUBMISSION_IMMUTABLE');
END;

CREATE TRIGGER trg_ticket_submissions_report_output
BEFORE INSERT ON ticket_submissions
WHEN (SELECT ticket_kind FROM tickets WHERE ticket_id = NEW.ticket_id) = 'REPORT'
  AND (NEW.final_output_ref IS NULL OR length(trim(NEW.final_output_ref)) = 0)
BEGIN
  SELECT RAISE(ABORT, 'REPORT_FINAL_OUTPUT_REQUIRED');
END;

CREATE TABLE ticket_events (
  ticket_event_id TEXT PRIMARY KEY,
  ticket_id       TEXT NOT NULL,
  event_type      TEXT NOT NULL,
  actor_user_id   TEXT NOT NULL,
  actor_role      TEXT NOT NULL CHECK (actor_role IN ('TECHNICIAN', 'SUPERVISOR', 'MANAGER', 'SUPERUSER', 'SYSTEM')),
  occurred_at     INTEGER NOT NULL,
  prior_status    TEXT,
  new_status      TEXT,
  ticket_version  INTEGER NOT NULL,
  command_id      TEXT,
  reason_code     TEXT,
  metadata_json   TEXT,
  FOREIGN KEY (ticket_id) REFERENCES tickets(ticket_id)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  CHECK (length(trim(ticket_event_id)) > 0),
  CHECK (length(trim(event_type)) > 0),
  CHECK (length(trim(actor_user_id)) > 0),
  CHECK (ticket_version >= 1)
);

CREATE INDEX idx_ticket_events_ticket
  ON ticket_events(ticket_id, occurred_at ASC);

CREATE TRIGGER trg_ticket_events_prevent_update
BEFORE UPDATE ON ticket_events
BEGIN
  SELECT RAISE(ABORT, 'TICKET_EVENT_IMMUTABLE');
END;

CREATE TRIGGER trg_ticket_events_prevent_delete
BEFORE DELETE ON ticket_events
BEGIN
  SELECT RAISE(ABORT, 'TICKET_EVENT_IMMUTABLE');
END;

CREATE TABLE command_receipts (
  command_id         TEXT PRIMARY KEY,
  actor_user_id      TEXT NOT NULL,
  actor_role         TEXT NOT NULL,
  command_type       TEXT NOT NULL,
  entity_type        TEXT NOT NULL,
  entity_id          TEXT,
  payload_hash       TEXT NOT NULL,
  result_status      INTEGER NOT NULL,
  result_json        TEXT NOT NULL,
  committed_at       INTEGER NOT NULL,
  detail_expires_at  INTEGER NOT NULL,
  permanent_tombstone INTEGER NOT NULL DEFAULT 1 CHECK (permanent_tombstone IN (0, 1)),
  CHECK (length(trim(command_id)) > 0),
  CHECK (length(trim(payload_hash)) > 0)
);

CREATE INDEX idx_command_receipts_entity
  ON command_receipts(entity_type, entity_id);

CREATE TABLE scheduler_runs (
  job_name      TEXT NOT NULL,
  business_date TEXT NOT NULL,
  started_at    INTEGER NOT NULL,
  completed_at  INTEGER,
  summary_json  TEXT,
  PRIMARY KEY (job_name, business_date)
);
