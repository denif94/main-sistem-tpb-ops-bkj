-- HISTORICAL / NON-CANONICAL — NOT A PRODUCTION MIGRATION.
-- Retained for audit trail and POC context only. Do not deploy.
-- Follow AI-START-HERE.md and docs/readiness/FINAL-DECISIONS-AND-ASSUMPTIONS-v1.0.md.
-- PT TPB Work Packet DDL experiment v0.1
-- EXPERIMENT ONLY: apply after the base PT-TPB-DDL-DRAFT-v0.1.sql in a local D1-compatible test DB.
-- Do not deploy or merge without review. Synthetic test data only.

-- Composite parent keys ensure a Work Packet cannot pair a Ticket with another Ticket's execution.
CREATE UNIQUE INDEX ux_ticket_executions_pair
  ON ticket_executions(execution_id, ticket_id);

-- Composite parent key ensures evidence links cannot cross Ticket boundaries.
CREATE UNIQUE INDEX ux_attachments_id_ticket
  ON attachments(attachment_id, ticket_id);

CREATE UNIQUE INDEX ux_tickets_id_type
  ON tickets(ticket_id, ticket_type_id);

CREATE TABLE ticket_work_packet_templates (
  template_id       TEXT PRIMARY KEY,
  ticket_type_id    TEXT NOT NULL,
  template_code     TEXT NOT NULL,
  template_version  INTEGER NOT NULL CHECK (template_version >= 1),
  status            TEXT NOT NULL CHECK (status IN ('DRAFT', 'ACTIVE', 'RETIRED')),
  schema_json       TEXT NOT NULL CHECK (json_valid(schema_json)),
  schema_sha256     TEXT NOT NULL CHECK (length(schema_sha256) = 64),
  created_by        TEXT NOT NULL,
  created_at        INTEGER NOT NULL,
  activated_at      INTEGER,
  retired_at        INTEGER,
  FOREIGN KEY (ticket_type_id) REFERENCES ticket_types(ticket_type_id)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  FOREIGN KEY (created_by) REFERENCES users(user_id)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  UNIQUE (ticket_type_id, template_code, template_version),
  UNIQUE (template_id, template_version),
  UNIQUE (template_id, template_version, ticket_type_id),
  CHECK (length(trim(template_code)) > 0),
  CHECK (
    (status = 'DRAFT' AND activated_at IS NULL AND retired_at IS NULL)
    OR
    (status = 'ACTIVE' AND activated_at IS NOT NULL AND retired_at IS NULL)
    OR
    (status = 'RETIRED' AND activated_at IS NOT NULL AND retired_at IS NOT NULL)
  )
);

CREATE UNIQUE INDEX ux_work_packet_template_one_active
  ON ticket_work_packet_templates(ticket_type_id, template_code)
  WHERE status = 'ACTIVE';

CREATE TABLE ticket_work_packets (
  work_packet_id    TEXT PRIMARY KEY,
  ticket_id         TEXT NOT NULL,
  ticket_type_id    TEXT NOT NULL,
  execution_id      TEXT NOT NULL,
  template_id       TEXT NOT NULL,
  template_version  INTEGER NOT NULL,
  payload_json      TEXT NOT NULL
                    CHECK (json_valid(payload_json))
                    CHECK (length(CAST(payload_json AS BLOB)) <= 262144),
  payload_sha256    TEXT NOT NULL CHECK (length(payload_sha256) = 64),
  status            TEXT NOT NULL CHECK (status IN ('DRAFT', 'SUBMITTED')),
  created_by        TEXT NOT NULL,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL,
  submitted_at      INTEGER,
  version           INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  FOREIGN KEY (ticket_id, ticket_type_id)
    REFERENCES tickets(ticket_id, ticket_type_id)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  FOREIGN KEY (execution_id, ticket_id)
    REFERENCES ticket_executions(execution_id, ticket_id)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  FOREIGN KEY (template_id, template_version, ticket_type_id)
    REFERENCES ticket_work_packet_templates(template_id, template_version, ticket_type_id)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  FOREIGN KEY (created_by) REFERENCES users(user_id)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  UNIQUE (execution_id),
  UNIQUE (work_packet_id, ticket_id),
  CHECK (submitted_at IS NULL OR submitted_at >= created_at),
  CHECK (
    (status = 'DRAFT' AND submitted_at IS NULL)
    OR
    (status = 'SUBMITTED' AND submitted_at IS NOT NULL)
  )
);

CREATE INDEX ix_work_packets_ticket_created
  ON ticket_work_packets(ticket_id, created_at DESC, work_packet_id);

CREATE TABLE ticket_work_packet_attachments (
  work_packet_attachment_id TEXT PRIMARY KEY,
  work_packet_id            TEXT NOT NULL,
  ticket_id                 TEXT NOT NULL,
  attachment_id             TEXT NOT NULL,
  stage_code                TEXT NOT NULL,
  item_code                 TEXT,
  evidence_role             TEXT NOT NULL
                            CHECK (evidence_role IN (
                              'STEP_PHOTO', 'FINDING_PHOTO',
                              'IDENTITY_OLD', 'IDENTITY_NEW',
                              'COMPLETION_PHOTO', 'OTHER'
                            )),
  created_at                INTEGER NOT NULL,
  FOREIGN KEY (work_packet_id, ticket_id)
    REFERENCES ticket_work_packets(work_packet_id, ticket_id)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  FOREIGN KEY (attachment_id, ticket_id)
    REFERENCES attachments(attachment_id, ticket_id)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  UNIQUE (work_packet_id, attachment_id),
  CHECK (length(trim(stage_code)) > 0),
  CHECK (item_code IS NULL OR length(trim(item_code)) > 0)
);

CREATE INDEX ix_work_packet_attachments_packet
  ON ticket_work_packet_attachments(work_packet_id, created_at, work_packet_attachment_id);

CREATE TRIGGER trg_work_packet_submitted_immutable
BEFORE UPDATE ON ticket_work_packets
WHEN OLD.status = 'SUBMITTED'
BEGIN
  SELECT RAISE(ABORT, 'SUBMITTED_WORK_PACKET_IMMUTABLE');
END;

CREATE TRIGGER trg_work_packet_attachment_insert_draft
BEFORE INSERT ON ticket_work_packet_attachments
WHEN NOT EXISTS (
  SELECT 1 FROM ticket_work_packets
  WHERE work_packet_id = NEW.work_packet_id
    AND ticket_id = NEW.ticket_id
    AND status = 'DRAFT'
)
BEGIN
  SELECT RAISE(ABORT, 'WORK_PACKET_NOT_DRAFT');
END;

CREATE TRIGGER trg_work_packet_attachment_update_draft
BEFORE UPDATE ON ticket_work_packet_attachments
WHEN EXISTS (
  SELECT 1 FROM ticket_work_packets
  WHERE work_packet_id = OLD.work_packet_id
    AND status = 'SUBMITTED'
)
BEGIN
  SELECT RAISE(ABORT, 'SUBMITTED_WORK_PACKET_ATTACHMENTS_IMMUTABLE');
END;

CREATE TRIGGER trg_work_packet_attachment_delete_draft
BEFORE DELETE ON ticket_work_packet_attachments
WHEN EXISTS (
  SELECT 1 FROM ticket_work_packets
  WHERE work_packet_id = OLD.work_packet_id
    AND status = 'SUBMITTED'
)
BEGIN
  SELECT RAISE(ABORT, 'SUBMITTED_WORK_PACKET_ATTACHMENTS_IMMUTABLE');
END;
