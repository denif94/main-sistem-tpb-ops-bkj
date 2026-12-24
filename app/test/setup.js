import { env } from "cloudflare:workers";
import migrationSql from "../migrations/0001_customer_and_work_locations.sql?raw";

// Strip SQL line comments and split at statement terminators followed by CREATE or EOF,
// preserving semicolons inside CREATE TRIGGER ... BEGIN ... END.
const executableSql = migrationSql.replace(/^\s*--.*$/gm, "");
const statements = executableSql
  .split(/;(?=\s*(?:CREATE\s|$))/i)
  .map((stmt) => stmt.trim())
  .filter(Boolean);

for (const statement of statements) {
  await env.DB.prepare(statement).run();
}
