import { env } from "cloudflare:workers";
import baseSql from "../../../docs/architecture/PT-TPB-DDL-DRAFT-v0.1.sql?raw";
import workPacketSql from "../../../docs/architecture/PT-TPB-WORK-PACKET-DDL-EXPERIMENT-v0.1.sql?raw";

async function executeScript(database, source) {
  const executableSql = source.replace(/^\s*--.*$/gm, "");
  const statements = executableSql
    .split(/;(?=\s*(?:CREATE\s|$))/i)
    .map(statement => statement.trim())
    .filter(Boolean);
  for (const statement of statements) {
    await database.prepare(statement).run();
  }
}

await executeScript(env.WORK_PACKET_DB, baseSql);
await executeScript(env.WORK_PACKET_DB, workPacketSql);
