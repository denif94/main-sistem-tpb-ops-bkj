-- POC-01 query-efficiency indexes.
-- Additive only: no table rewrite, data deletion, or business-rule change.

-- Group-scoped claim, cancellation, inspection, and eligibility checks filter by
-- ticket_group_id. ticket_id is second to preserve the existing inspection order.
CREATE INDEX IF NOT EXISTS idx_tickets_group_ticket_status
  ON tickets(ticket_group_id, ticket_id, status);

-- Device closure checks for identity rows by device_id and valid_to.
CREATE INDEX IF NOT EXISTS idx_device_identity_device_valid_to
  ON device_identity_registry(device_id, valid_to);

-- Supports entity-scoped audit-history lookups.
CREATE INDEX IF NOT EXISTS idx_audit_events_entity_event
  ON audit_events(entity_id, event_type);
