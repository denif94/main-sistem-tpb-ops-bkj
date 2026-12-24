PRAGMA foreign_keys = ON;

CREATE TABLE ticket_groups (
  ticket_group_id TEXT PRIMARY KEY,
  ticket_group_number TEXT NOT NULL UNIQUE,
  lifecycle_state TEXT NOT NULL CHECK (lifecycle_state IN ('ACTIVE','CANCELLED','CLOSED'))
);

CREATE TABLE tickets (
  ticket_id TEXT PRIMARY KEY,
  ticket_group_id TEXT NOT NULL REFERENCES ticket_groups(ticket_group_id),
  ticket_number TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('QUEUED','PENDING','IN_PROGRESS','AWAITING_VERIFICATION','CLOSED','CANCELLED')),
  provisional_customer_input TEXT,
  resolved_customer_id TEXT,
  resolved_location_id TEXT
);

CREATE TABLE group_claims (
  claim_id TEXT PRIMARY KEY,
  ticket_group_id TEXT NOT NULL REFERENCES ticket_groups(ticket_group_id),
  actor_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  released_at TEXT
);
CREATE UNIQUE INDEX ux_group_claim_active
  ON group_claims(ticket_group_id) WHERE released_at IS NULL;

CREATE TABLE group_claim_tickets (
  claim_id TEXT NOT NULL REFERENCES group_claims(claim_id),
  ticket_id TEXT NOT NULL REFERENCES tickets(ticket_id),
  released_at TEXT,
  PRIMARY KEY (claim_id, ticket_id)
);
CREATE UNIQUE INDEX ux_group_claim_ticket_active
  ON group_claim_tickets(ticket_id) WHERE released_at IS NULL;

CREATE TABLE processor_locks (
  lock_id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES tickets(ticket_id),
  actor_id TEXT NOT NULL,
  acquired_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  released_at TEXT
);
CREATE UNIQUE INDEX ux_processor_lock_active
  ON processor_locks(ticket_id) WHERE released_at IS NULL;

CREATE TABLE devices (
  device_id TEXT PRIMARY KEY,
  device_category TEXT NOT NULL CHECK (device_category IN ('GPS','DASHCAM')),
  status TEXT NOT NULL CHECK (status IN ('ACTIVE','NONACTIVE'))
);

CREATE TABLE device_identity_registry (
  identity_id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL REFERENCES devices(device_id),
  identity_type TEXT NOT NULL CHECK (identity_type IN ('IMEI','SN','UNIT_ID','GSM')),
  normalized_identity_value TEXT NOT NULL,
  valid_from TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  valid_to TEXT
);
CREATE UNIQUE INDEX ux_device_identity_active
  ON device_identity_registry(identity_type, normalized_identity_value)
  WHERE valid_to IS NULL;

CREATE TABLE reference_sequences (
  sequence_name TEXT PRIMARY KEY CHECK (sequence_name IN ('TICKET','GROUP')),
  next_value INTEGER NOT NULL CHECK (next_value > 0)
);
INSERT INTO reference_sequences(sequence_name, next_value) VALUES ('TICKET', 1), ('GROUP', 1);

CREATE TABLE audit_events (
  audit_id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  actor_id TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TRIGGER trg_ticket_number_sequence
AFTER INSERT ON tickets
BEGIN
  UPDATE reference_sequences
  SET next_value = next_value + 1
  WHERE sequence_name = 'TICKET';
END;

CREATE TRIGGER trg_group_number_sequence
AFTER INSERT ON ticket_groups
BEGIN
  UPDATE reference_sequences
  SET next_value = next_value + 1
  WHERE sequence_name = 'GROUP';
END;

CREATE TRIGGER trg_group_cancel_audit
AFTER UPDATE OF lifecycle_state ON ticket_groups
WHEN OLD.lifecycle_state = 'ACTIVE' AND NEW.lifecycle_state = 'CANCELLED'
BEGIN
  INSERT INTO audit_events(audit_id, entity_type, entity_id, event_type)
  VALUES (lower(hex(randomblob(16))), 'TICKET_GROUP', NEW.ticket_group_id, 'GROUP_CANCELLED');
END;

CREATE TRIGGER trg_ticket_cancel_audit
AFTER UPDATE OF status ON tickets
WHEN OLD.status <> 'CANCELLED' AND NEW.status = 'CANCELLED'
BEGIN
  INSERT INTO audit_events(audit_id, entity_type, entity_id, event_type)
  VALUES (lower(hex(randomblob(16))), 'TICKET', NEW.ticket_id, 'TICKET_CANCELLED');
END;
