-- POC-01 query-efficiency indexes.
-- Additive only: no table rewrite, data deletion, or business-rule change.

-- Group-scoped claim, cancellation, and eligibility checks repeatedly filter tickets
-- by ticket_group_id and then inspect status.
CREATE INDEX IF NOT EXISTS idx_tickets_group_status
  ON tickets(ticket_group_id, status);

-- Device closure checks for active identity rows by device_id and valid_to.
CREATE INDEX IF NOT EXISTS idx_device_identity_device_valid_to
  ON device_identity_registry(device_id, valid_to);

-- Supports audit-history lookups by entity and event type.
CREATE INDEX IF NOT EXISTS idx_audit_events_entity_event
  ON audit_events(entity_id, event_type);
