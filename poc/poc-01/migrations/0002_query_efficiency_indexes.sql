-- POC-01 query-efficiency index candidate.
-- Evidence-driven: targets the dominant Group Claim eligibility query.
-- Additive only; no data rewrite or business-rule change.

-- Group Claim performs multiple correlated checks by ticket_group_id and
-- reads ticket_id/status. This index narrows each check to one ticket group
-- and preserves ticket_id ordering for group inspection.
CREATE INDEX IF NOT EXISTS idx_tickets_group_ticket_status
  ON tickets(ticket_group_id, ticket_id, status);
