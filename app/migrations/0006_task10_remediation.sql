-- Task 10 remediation:
-- 1) M-09: Execution-scoped evidence linkage on attachments.
-- 2) L-03: Bounded API rate-limit ledger for sensitive/resource-intensive endpoints.
ALTER TABLE attachments ADD COLUMN execution_id TEXT;

CREATE INDEX IF NOT EXISTS idx_attachments_execution
  ON attachments(execution_id);

CREATE TABLE IF NOT EXISTS api_rate_limits (
  limit_key          TEXT PRIMARY KEY,
  window_started_at  INTEGER NOT NULL,
  count              INTEGER NOT NULL CHECK (count >= 0),
  updated_at         INTEGER NOT NULL,
  CHECK (length(trim(limit_key)) > 0)
);
