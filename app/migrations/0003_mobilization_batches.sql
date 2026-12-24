-- PT TPB Operations Management System
-- Migration 0003: Mobilization Batch (Task 03)
-- Target: Cloudflare D1 / SQLite (local development only)
--
-- Notes:
--   * A Batch is one physical trip for one Customer and one exact Work Location.
--   * Ticket claim/execution and Batch membership are separate lifecycles.
--   * Batch statuses: OPEN, IN_PROGRESS, RETURNING, CLOSED, CANCELLED.
--   * Report Tickets cannot join a Batch. A Ticket has at most one active membership.
--   * Batch close/cancel ends active memberships and never mutates Ticket status.
--   * Photo evidence is stored as interim reference strings until the attachment module.
--   * Hard deletes of batches, memberships and events are blocked by triggers.

CREATE TABLE mobilization_batches (
  batch_id              TEXT PRIMARY KEY,
  batch_ref             TEXT NOT NULL COLLATE NOCASE UNIQUE,
  customer_id           TEXT NOT NULL,
  work_location_id      TEXT NOT NULL,
  pic_user_id           TEXT NOT NULL,
  status                TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN (
                          'OPEN',
                          'IN_PROGRESS',
                          'RETURNING',
                          'CLOSED',
                          'CANCELLED'
                        )),
  created_by            TEXT NOT NULL,
  departure_photo_ref   TEXT,
  return_photo_ref      TEXT,
  started_at            INTEGER,
  returning_at          INTEGER,
  closed_at             INTEGER,
  cancelled_at          INTEGER,
  cancellation_reason   TEXT,
  version               INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at            INTEGER NOT NULL,
  updated_at            INTEGER NOT NULL,
  FOREIGN KEY (customer_id) REFERENCES customers(customer_id)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  FOREIGN KEY (work_location_id, customer_id) REFERENCES work_locations(work_location_id, customer_id)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  CHECK (length(trim(batch_id)) > 0),
  CHECK (length(trim(batch_ref)) > 0),
  CHECK (length(trim(pic_user_id)) > 0),
  CHECK (length(trim(created_by)) > 0),
  CHECK (updated_at >= created_at),
  CHECK (
    started_at IS NULL OR started_at >= created_at
  ),
  CHECK (
    returning_at IS NULL OR (started_at IS NOT NULL AND returning_at >= started_at)
  ),
  CHECK (
    closed_at IS NULL OR (returning_at IS NOT NULL AND closed_at >= returning_at)
  ),
  CHECK (
    cancelled_at IS NULL OR cancelled_at >= created_at
  ),
  CHECK (
    (status = 'OPEN'
      AND started_at IS NULL
      AND returning_at IS NULL
      AND closed_at IS NULL
      AND cancelled_at IS NULL
      AND departure_photo_ref IS NULL
      AND return_photo_ref IS NULL
      AND cancellation_reason IS NULL)
    OR
    (status = 'IN_PROGRESS'
      AND started_at IS NOT NULL
      AND returning_at IS NULL
      AND closed_at IS NULL
      AND cancelled_at IS NULL
      AND departure_photo_ref IS NOT NULL
      AND length(trim(departure_photo_ref)) > 0
      AND return_photo_ref IS NULL
      AND cancellation_reason IS NULL)
    OR
    (status = 'RETURNING'
      AND started_at IS NOT NULL
      AND returning_at IS NOT NULL
      AND closed_at IS NULL
      AND cancelled_at IS NULL
      AND departure_photo_ref IS NOT NULL
      AND length(trim(departure_photo_ref)) > 0
      AND return_photo_ref IS NOT NULL
      AND length(trim(return_photo_ref)) > 0
      AND cancellation_reason IS NULL)
    OR
    (status = 'CLOSED'
      AND started_at IS NOT NULL
      AND returning_at IS NOT NULL
      AND closed_at IS NOT NULL
      AND cancelled_at IS NULL
      AND departure_photo_ref IS NOT NULL
      AND length(trim(departure_photo_ref)) > 0
      AND return_photo_ref IS NOT NULL
      AND length(trim(return_photo_ref)) > 0
      AND cancellation_reason IS NULL)
    OR
    (status = 'CANCELLED'
      AND cancelled_at IS NOT NULL
      AND cancellation_reason IS NOT NULL
      AND length(trim(cancellation_reason)) > 0)
  )
);

CREATE INDEX idx_batches_status_updated
  ON mobilization_batches(status, updated_at DESC, batch_id DESC);

CREATE INDEX idx_batches_customer_updated
  ON mobilization_batches(customer_id, updated_at DESC, batch_id DESC);

CREATE INDEX idx_batches_location_updated
  ON mobilization_batches(work_location_id, updated_at DESC, batch_id DESC);

CREATE TRIGGER trg_batches_prevent_delete
BEFORE DELETE ON mobilization_batches
BEGIN
  SELECT RAISE(ABORT, 'BATCH_HARD_DELETE_FORBIDDEN');
END;

CREATE TRIGGER trg_batches_identity_immutable
BEFORE UPDATE OF batch_ref, customer_id, work_location_id, created_by, created_at ON mobilization_batches
WHEN NEW.batch_ref != OLD.batch_ref
  OR NEW.customer_id != OLD.customer_id
  OR NEW.work_location_id != OLD.work_location_id
  OR NEW.created_by != OLD.created_by
  OR NEW.created_at != OLD.created_at
BEGIN
  SELECT RAISE(ABORT, 'BATCH_IDENTITY_IMMUTABLE');
END;

CREATE TRIGGER trg_batches_photo_refs_immutable
BEFORE UPDATE OF departure_photo_ref, return_photo_ref ON mobilization_batches
WHEN (OLD.departure_photo_ref IS NOT NULL AND NEW.departure_photo_ref IS NOT OLD.departure_photo_ref)
  OR (OLD.return_photo_ref IS NOT NULL AND NEW.return_photo_ref IS NOT OLD.return_photo_ref)
BEGIN
  SELECT RAISE(ABORT, 'BATCH_EVIDENCE_IMMUTABLE');
END;

CREATE TRIGGER trg_batches_status_transition
BEFORE UPDATE OF status ON mobilization_batches
WHEN NEW.status <> OLD.status AND NOT (
  (OLD.status = 'OPEN' AND NEW.status IN ('IN_PROGRESS', 'CANCELLED'))
  OR (OLD.status = 'IN_PROGRESS' AND NEW.status IN ('RETURNING', 'CANCELLED'))
  OR (OLD.status = 'RETURNING' AND NEW.status IN ('CLOSED', 'CANCELLED'))
)
BEGIN
  SELECT RAISE(ABORT, 'BATCH_INVALID_STATE_TRANSITION');
END;

CREATE TRIGGER trg_batches_terminal_immutable
BEFORE UPDATE ON mobilization_batches
WHEN OLD.status IN ('CLOSED', 'CANCELLED')
BEGIN
  SELECT RAISE(ABORT, 'BATCH_TERMINAL_IMMUTABLE');
END;

CREATE TABLE mobilization_ticket_memberships (
  membership_id     TEXT PRIMARY KEY,
  batch_id          TEXT NOT NULL,
  ticket_id         TEXT NOT NULL,
  attached_by       TEXT NOT NULL,
  attached_at       INTEGER NOT NULL,
  ended_by          TEXT,
  ended_at          INTEGER,
  end_type          TEXT CHECK (end_type IS NULL OR end_type IN ('DETACHED', 'BATCH_CLOSED', 'BATCH_CANCELLED')),
  end_reason_code   TEXT,
  version           INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  FOREIGN KEY (batch_id) REFERENCES mobilization_batches(batch_id)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  FOREIGN KEY (ticket_id) REFERENCES tickets(ticket_id)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  CHECK (length(trim(membership_id)) > 0),
  CHECK (length(trim(attached_by)) > 0),
  CHECK (ended_at IS NULL OR ended_at >= attached_at),
  CHECK (
    (ended_at IS NULL AND ended_by IS NULL AND end_type IS NULL AND end_reason_code IS NULL)
    OR
    (ended_at IS NOT NULL AND ended_by IS NOT NULL AND end_type IS NOT NULL
      AND end_reason_code IS NOT NULL AND length(trim(end_reason_code)) > 0)
  )
);

CREATE UNIQUE INDEX idx_batch_memberships_one_active_ticket
  ON mobilization_ticket_memberships(ticket_id) WHERE ended_at IS NULL;

CREATE UNIQUE INDEX idx_batch_memberships_one_active_pair
  ON mobilization_ticket_memberships(batch_id, ticket_id) WHERE ended_at IS NULL;

CREATE INDEX idx_batch_memberships_batch
  ON mobilization_ticket_memberships(batch_id, ended_at, attached_at, membership_id);

CREATE INDEX idx_batch_memberships_ticket
  ON mobilization_ticket_memberships(ticket_id, attached_at DESC, membership_id DESC);

CREATE TRIGGER trg_memberships_prevent_delete
BEFORE DELETE ON mobilization_ticket_memberships
BEGIN
  SELECT RAISE(ABORT, 'BATCH_MEMBERSHIP_HISTORY_IMMUTABLE');
END;

CREATE TRIGGER trg_memberships_identity_immutable
BEFORE UPDATE OF membership_id, batch_id, ticket_id, attached_by, attached_at ON mobilization_ticket_memberships
WHEN NEW.membership_id != OLD.membership_id
  OR NEW.batch_id != OLD.batch_id
  OR NEW.ticket_id != OLD.ticket_id
  OR NEW.attached_by != OLD.attached_by
  OR NEW.attached_at != OLD.attached_at
BEGIN
  SELECT RAISE(ABORT, 'BATCH_MEMBERSHIP_IMMUTABLE');
END;

CREATE TRIGGER trg_memberships_ended_immutable
BEFORE UPDATE ON mobilization_ticket_memberships
WHEN OLD.ended_at IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'BATCH_MEMBERSHIP_IMMUTABLE');
END;

CREATE TRIGGER trg_memberships_eligibility_insert
BEFORE INSERT ON mobilization_ticket_memberships
WHEN NOT EXISTS (
  SELECT 1
  FROM mobilization_batches b
  INNER JOIN tickets t ON t.ticket_id = NEW.ticket_id
  WHERE b.batch_id = NEW.batch_id
    AND b.status IN ('OPEN', 'IN_PROGRESS')
    AND t.ticket_kind = 'OPERATIONAL'
    AND t.status IN ('REVISION', 'QUEUED', 'PENDING')
    AND t.customer_id = b.customer_id
    AND t.work_location_id = b.work_location_id
)
BEGIN
  SELECT RAISE(ABORT, 'BATCH_TICKET_INELIGIBLE');
END;

CREATE TABLE mobilization_events (
  mobilization_event_id TEXT PRIMARY KEY,
  batch_id              TEXT NOT NULL,
  event_type            TEXT NOT NULL CHECK (event_type IN (
                          'BATCH_CREATED',
                          'STARTED',
                          'RETURN_STARTED',
                          'CLOSED',
                          'CANCELLED',
                          'PIC_CHANGED',
                          'EXCEPTION'
                        )),
  actor_user_id         TEXT NOT NULL,
  actor_role            TEXT NOT NULL CHECK (actor_role IN ('TECHNICIAN', 'SUPERVISOR', 'MANAGER', 'SUPERUSER', 'SYSTEM')),
  occurred_at           INTEGER NOT NULL,
  batch_version         INTEGER NOT NULL CHECK (batch_version >= 1),
  reason_code           TEXT,
  metadata_json         TEXT,
  FOREIGN KEY (batch_id) REFERENCES mobilization_batches(batch_id)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  CHECK (length(trim(mobilization_event_id)) > 0),
  CHECK (length(trim(actor_user_id)) > 0)
);

CREATE INDEX idx_mobilization_events_batch
  ON mobilization_events(batch_id, occurred_at ASC, mobilization_event_id ASC);

CREATE UNIQUE INDEX idx_batch_single_start_event
  ON mobilization_events(batch_id) WHERE event_type = 'STARTED';

CREATE UNIQUE INDEX idx_batch_single_return_event
  ON mobilization_events(batch_id) WHERE event_type = 'RETURN_STARTED';

CREATE UNIQUE INDEX idx_batch_single_close_event
  ON mobilization_events(batch_id) WHERE event_type = 'CLOSED';

CREATE TRIGGER trg_mobilization_events_prevent_update
BEFORE UPDATE ON mobilization_events
BEGIN
  SELECT RAISE(ABORT, 'MOBILIZATION_EVENT_IMMUTABLE');
END;

CREATE TRIGGER trg_mobilization_events_prevent_delete
BEFORE DELETE ON mobilization_events
BEGIN
  SELECT RAISE(ABORT, 'MOBILIZATION_EVENT_IMMUTABLE');
END;
