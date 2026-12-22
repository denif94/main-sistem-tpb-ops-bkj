import { env } from "cloudflare:workers";
import ddlSql from "../../../docs/architecture/PT-TPB-DDL-DRAFT-v0.1.sql?raw";

// This binding is a dedicated local D1-compatible database. Never deploy this
// config or point it at a hosted database.
await env.DDL_DB.exec(ddlSql);
