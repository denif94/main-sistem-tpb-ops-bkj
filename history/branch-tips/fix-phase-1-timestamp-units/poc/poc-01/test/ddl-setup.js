import { env } from "cloudflare:workers";
import ddlSql from "../../../docs/architecture/PT-TPB-DDL-DRAFT-v0.1.sql?raw";

// This binding is a dedicated local D1-compatible database. Never deploy this
// config or point it at a hosted database.
// D1's exec() path in the local runtime does not reliably accept this
// comment-heavy multi-statement draft. Strip SQL line comments, then split only
// at statement terminators followed by the next CREATE statement (or EOF).
// This preserves the semicolon inside each CREATE TRIGGER ... BEGIN ... END.
const executableSql = ddlSql.replace(/^\s*--.*$/gm, "");
const statements = executableSql
  .split(/;(?=\s*(?:CREATE\s|$))/i)
  .map((statement) => statement.trim())
  .filter(Boolean);

for (const statement of statements) {
  await env.DDL_DB.prepare(statement).run();
}
