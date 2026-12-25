import { env } from "cloudflare:workers";
import migration0001 from "../migrations/0001_customer_and_work_locations.sql?raw";
import migration0002 from "../migrations/0002_ticketing_core.sql?raw";
import migration0003 from "../migrations/0003_mobilization_batches.sql?raw";
import migration0004 from "../migrations/0004_auth_users_location_scopes.sql?raw";
import migration0005 from "../migrations/0005_evidence_work_stages_offline_sync.sql?raw";
import migration0006 from "../migrations/0006_task10_remediation.sql?raw";

function splitStatements(sql) {
  // Strip SQL line comments and split at statement terminators followed by CREATE or EOF,
  // preserving semicolons inside CREATE TRIGGER ... BEGIN ... END.
  const executableSql = sql.replace(/^\s*--.*$/gm, "");
  return executableSql
    .split(/;(?=\s*(?:CREATE\s|$))/i)
    .map((stmt) => stmt.trim())
    .filter(Boolean);
}

for (const migrationSql of [migration0001, migration0002, migration0003, migration0004, migration0005, migration0006]) {
  for (const statement of splitStatements(migrationSql)) {
    await env.DB.prepare(statement).run();
  }
}
