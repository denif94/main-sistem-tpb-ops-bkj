-- Task 05: Evidence, Work Stages and Offline Synchronization
-- Local-only schema. No existing Task 01-04 table columns are modified.

CREATE TABLE attachments (
  attachment_id           TEXT PRIMARY KEY,
  client_attachment_id    TEXT,
  entity_type             TEXT NOT NULL CHECK (entity_type IN ('TICKET')),
  entity_id               TEXT NOT NULL,
  ticket_id               TEXT NOT NULL,
  customer_id             TEXT NOT NULL,
  work_location_id        TEXT,
  workflow_stage          TEXT NOT NULL CHECK (workflow_stage IN ('PREPARE', 'ARRIVE_CHECK', 'BASELINE', 'EXECUTE', 'TEST', 'HANDOVER')),
  category                TEXT NOT NULL,
  other_description       TEXT,
  media_type              TEXT NOT NULL CHECK (media_type IN ('image/jpeg', 'application/pdf')),
  byte_size               INTEGER NOT NULL CHECK (byte_size > 0),
  sha256                  TEXT NOT NULL CHECK (length(sha256) = 64),
  upload_state            TEXT NOT NULL CHECK (upload_state IN ('UPLOAD_AUTHORIZED', 'UPLOADED', 'VERIFIED', 'UPLOAD_REJECTED', 'INTEGRITY_FAILED')),
  object_key              TEXT NOT NULL UNIQUE,
  upload_token_hash       TEXT NOT NULL,
  upload_token_expires_at INTEGER NOT NULL,
  uploaded_by             TEXT NOT NULL,
  uploaded_by_role        TEXT NOT NULL CHECK (uploaded_by_role IN ('TECHNICIAN', 'SUPERVISOR', 'MANAGER', 'SUPERUSER')),
  captured_by             TEXT NOT NULL,
  captured_at             INTEGER NOT NULL,
  source                  TEXT NOT NULL CHECK (source IN ('CAMERA', 'FILE', 'SYNC')),
  file_name               TEXT,
  width_px                INTEGER,
  height_px               INTEGER,
  uploaded_at             INTEGER,
  server_received_at      INTEGER,
  verified_at             INTEGER,
  failure_reason          TEXT,
  created_at              INTEGER NOT NULL,
  updated_at              INTEGER NOT NULL,
  FOREIGN KEY (ticket_id) REFERENCES tickets(ticket_id)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  CHECK (length(trim(category)) > 0),
  CHECK (captured_at > 0)
);

CREATE INDEX idx_attachments_ticket
  ON attachments(ticket_id, workflow_stage, created_at ASC);

CREATE INDEX idx_attachments_ticket_sha
  ON attachments(ticket_id, sha256);

CREATE UNIQUE INDEX idx_attachments_client_id
  ON attachments(uploaded_by, client_attachment_id)
  WHERE client_attachment_id IS NOT NULL;

CREATE UNIQUE INDEX idx_attachments_unique_content
  ON attachments(ticket_id, sha256)
  WHERE upload_state IN ('UPLOAD_AUTHORIZED', 'UPLOADED', 'VERIFIED');

CREATE INDEX idx_attachments_state
  ON attachments(upload_state, created_at ASC);

CREATE TRIGGER trg_attachments_no_delete
BEFORE DELETE ON attachments
BEGIN
  SELECT RAISE(ABORT, 'ATTACHMENT_HARD_DELETE_FORBIDDEN');
END;

CREATE TRIGGER trg_attachments_policy_limit
BEFORE INSERT ON attachments
WHEN NEW.upload_state IN ('UPLOAD_AUTHORIZED', 'UPLOADED', 'VERIFIED')
BEGIN
  SELECT CASE
    WHEN NEW.media_type = 'image/jpeg' AND (
      SELECT COUNT(*) FROM attachments
      WHERE ticket_id = NEW.ticket_id
        AND media_type = 'image/jpeg'
        AND upload_state IN ('UPLOAD_AUTHORIZED', 'UPLOADED', 'VERIFIED')
    ) >= 20
    THEN RAISE(ABORT, 'ATTACHMENT_POLICY_REJECTED')
  END;
  SELECT CASE
    WHEN NEW.media_type = 'application/pdf' AND (
      SELECT COUNT(*) FROM attachments
      WHERE ticket_id = NEW.ticket_id
        AND media_type = 'application/pdf'
        AND upload_state IN ('UPLOAD_AUTHORIZED', 'UPLOADED', 'VERIFIED')
    ) >= 5
    THEN RAISE(ABORT, 'ATTACHMENT_POLICY_REJECTED')
  END;
END;

CREATE TRIGGER trg_attachments_immutable
BEFORE UPDATE ON attachments
WHEN
  OLD.attachment_id <> NEW.attachment_id
  OR COALESCE(OLD.client_attachment_id, '') <> COALESCE(NEW.client_attachment_id, '')
  OR OLD.entity_type <> NEW.entity_type
  OR OLD.entity_id <> NEW.entity_id
  OR OLD.ticket_id <> NEW.ticket_id
  OR OLD.customer_id <> NEW.customer_id
  OR COALESCE(OLD.work_location_id, '') <> COALESCE(NEW.work_location_id, '')
  OR OLD.workflow_stage <> NEW.workflow_stage
  OR OLD.category <> NEW.category
  OR COALESCE(OLD.other_description, '') <> COALESCE(NEW.other_description, '')
  OR OLD.media_type <> NEW.media_type
  OR OLD.byte_size <> NEW.byte_size
  OR OLD.sha256 <> NEW.sha256
  OR OLD.object_key <> NEW.object_key
  OR OLD.upload_token_hash <> NEW.upload_token_hash
  OR OLD.upload_token_expires_at <> NEW.upload_token_expires_at
  OR OLD.uploaded_by <> NEW.uploaded_by
  OR OLD.uploaded_by_role <> NEW.uploaded_by_role
  OR OLD.captured_by <> NEW.captured_by
  OR OLD.captured_at <> NEW.captured_at
  OR OLD.source <> NEW.source
  OR COALESCE(OLD.file_name, '') <> COALESCE(NEW.file_name, '')
  OR OLD.created_at <> NEW.created_at
BEGIN
  SELECT RAISE(ABORT, 'ATTACHMENT_IMMUTABLE');
END;

CREATE TRIGGER trg_attachments_state_transition
BEFORE UPDATE OF upload_state ON attachments
WHEN NEW.upload_state <> OLD.upload_state
BEGIN
  SELECT CASE
    WHEN OLD.upload_state = 'UPLOAD_AUTHORIZED'
      AND NEW.upload_state IN ('UPLOADED', 'UPLOAD_REJECTED', 'INTEGRITY_FAILED') THEN NULL
    WHEN OLD.upload_state = 'UPLOADED'
      AND NEW.upload_state IN ('VERIFIED', 'INTEGRITY_FAILED') THEN NULL
    ELSE RAISE(ABORT, 'ATTACHMENT_INVALID_STATE_TRANSITION')
  END;
END;

CREATE TABLE ticket_work_stages (
  stage_record_id         TEXT PRIMARY KEY,
  ticket_id               TEXT NOT NULL,
  execution_id            TEXT NOT NULL,
  stage_code              TEXT NOT NULL CHECK (stage_code IN ('PREPARE', 'ARRIVE_CHECK', 'BASELINE', 'EXECUTE', 'TEST', 'HANDOVER')),
  stage_sequence          INTEGER NOT NULL CHECK (stage_sequence BETWEEN 1 AND 6),
  outcome_code            TEXT NOT NULL,
  checklist_json          TEXT NOT NULL,
  identity_changes_json   TEXT,
  evidence_ids_json       TEXT NOT NULL,
  note                    TEXT,
  completed_by            TEXT NOT NULL,
  completed_at            INTEGER NOT NULL,
  ticket_version          INTEGER NOT NULL,
  command_id              TEXT NOT NULL,
  FOREIGN KEY (ticket_id) REFERENCES tickets(ticket_id)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  FOREIGN KEY (execution_id) REFERENCES ticket_executions(execution_id)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  UNIQUE (execution_id, stage_code),
  CHECK (length(trim(outcome_code)) > 0),
  CHECK (ticket_version >= 1),
  CHECK (length(evidence_ids_json) > 2)
);

CREATE INDEX idx_ticket_work_stages_ticket
  ON ticket_work_stages(ticket_id, execution_id, stage_sequence ASC);

CREATE TRIGGER trg_ticket_work_stages_no_update
BEFORE UPDATE ON ticket_work_stages
BEGIN
  SELECT RAISE(ABORT, 'TICKET_WORK_STAGE_IMMUTABLE');
END;

CREATE TRIGGER trg_ticket_work_stages_no_delete
BEFORE DELETE ON ticket_work_stages
BEGIN
  SELECT RAISE(ABORT, 'TICKET_WORK_STAGE_IMMUTABLE');
END;
