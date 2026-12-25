/**
 * Local-only Node adapters for Cloudflare D1 and R2.
 * Used by Task 06 migration, backup/restore and integrity scripts.
 * Never connects to Cloudflare or any production resource.
 */
import { DatabaseSync } from "node:sqlite";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const APP_ROOT = path.resolve(__dirname, "../..");
export const MIGRATIONS_DIR = path.join(APP_ROOT, "migrations");

export const ALL_MIGRATIONS = [
  "0001_customer_and_work_locations.sql",
  "0002_ticketing_core.sql",
  "0003_mobilization_batches.sql",
  "0004_auth_users_location_scopes.sql",
  "0005_evidence_work_stages_offline_sync.sql",
  "0006_task10_remediation.sql"
];

export function splitStatements(sql) {
  const executableSql = sql.replace(/^\s*--.*$/gm, "");
  return executableSql
    .split(/;(?=\s*(?:CREATE\s|$))/i)
    .map((stmt) => stmt.trim())
    .filter(Boolean);
}

function normalizeBindValue(value) {
  if (value === undefined) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  return value;
}

class NodeStatement {
  constructor(d1, sql, args = []) {
    this.d1 = d1;
    this.sql = sql;
    this.args = args;
  }

  bind(...args) {
    return new NodeStatement(this.d1, this.sql, args.map(normalizeBindValue));
  }

  _isRead() {
    const first = this.sql.trim().split(/\s+/)[0]?.toUpperCase();
    return first === "SELECT" || first === "WITH" || (first === "PRAGMA" && !this.sql.includes("="));
  }

  _run() {
    const stmt = this.d1.db.prepare(this.sql);
    const result = stmt.run(...this.args);
    return { success: true, results: [], meta: { changes: Number(result.changes ?? 0) } };
  }

  _all() {
    const stmt = this.d1.db.prepare(this.sql);
    const rows = stmt.all(...this.args).map((row) => ({ ...row }));
    return { success: true, results: rows, meta: { changes: 0 } };
  }

  _first() {
    const stmt = this.d1.db.prepare(this.sql);
    const row = stmt.get(...this.args);
    return row ? { ...row } : null;
  }

  _executeForBatch() {
    return this._isRead() ? this._all() : this._run();
  }

  async run() {
    return this._run();
  }

  async all() {
    return this._all();
  }

  async first() {
    return this._first();
  }
}

export class NodeD1 {
  constructor(filename = ":memory:") {
    this.filename = filename;
    this.db = new DatabaseSync(filename);
    this.db.exec("PRAGMA foreign_keys = ON");
  }

  prepare(sql) {
    return new NodeStatement(this, sql, []);
  }

  async batch(statements) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const results = [];
      for (const stmt of statements) {
        if (!(stmt instanceof NodeStatement)) throw new Error("batch() requires NodeStatement objects");
        results.push(stmt._executeForBatch());
      }
      this.db.exec("COMMIT");
      return results;
    } catch (error) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // ignore rollback failure
      }
      throw error;
    }
  }

  async exec(sql) {
    this.db.exec(sql);
  }

  close() {
    this.db.close();
  }
}

export class NodeR2 {
  constructor() {
    this.objects = new Map();
    this.putCount = 0;
    this.getCount = 0;
  }

  _toBytes(value) {
    if (value instanceof Uint8Array) return new Uint8Array(value);
    if (value instanceof ArrayBuffer) return new Uint8Array(value.slice(0));
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
    if (typeof value === "string") return new TextEncoder().encode(value);
    throw new TypeError("Unsupported R2 value type");
  }

  async put(key, value, options = {}) {
    const bytes = this._toBytes(value);
    this.objects.set(key, {
      bytes,
      httpMetadata: options.httpMetadata ? { ...options.httpMetadata } : {},
      customMetadata: options.customMetadata ? { ...options.customMetadata } : {},
      uploaded: Date.now()
    });
    this.putCount += 1;
  }

  async get(key) {
    this.getCount += 1;
    const entry = this.objects.get(key);
    if (!entry) return null;
    return {
      key,
      size: entry.bytes.length,
      uploaded: new Date(entry.uploaded),
      httpMetadata: { ...entry.httpMetadata },
      customMetadata: { ...entry.customMetadata },
      arrayBuffer: async () => entry.bytes.slice().buffer,
      text: async () => new TextDecoder().decode(entry.bytes)
    };
  }

  async delete(key) {
    this.objects.delete(key);
  }

  async list({ prefix = "", cursor = undefined, limit = 1000 } = {}) {
    const keys = [...this.objects.keys()].filter((key) => key.startsWith(prefix)).sort();
    const start = cursor ? Number(cursor) : 0;
    const page = keys.slice(start, start + limit);
    const truncated = start + limit < keys.length;
    return {
      objects: page.map((key) => {
        const entry = this.objects.get(key);
        return {
          key,
          size: entry.bytes.length,
          etag: `local-${entry.bytes.length}`,
          uploaded: new Date(entry.uploaded),
          httpMetadata: { ...entry.httpMetadata },
          customMetadata: { ...entry.customMetadata }
        };
      }),
      truncated,
      cursor: truncated ? String(start + limit) : undefined
    };
  }
}

export async function migrationSql(name) {
  return await readFile(path.join(MIGRATIONS_DIR, name), "utf8");
}

export async function applyMigrationFiles(db, files = ALL_MIGRATIONS) {
  let statementsExecuted = 0;
  for (const file of files) {
    const sql = await migrationSql(file);
    for (const statement of splitStatements(sql)) {
      await db.prepare(statement).run();
      statementsExecuted += 1;
    }
  }
  return statementsExecuted;
}

export function createLocalEnv({ db, bucket, environment = "development" } = {}) {
  return {
    DB: db,
    ATTACHMENTS: bucket ?? new NodeR2(),
    ENVIRONMENT: environment,
    ALLOW_DEV_AUTH_ADAPTER: environment === "development" ? "true" : "false"
  };
}

let requestSerial = 0;
export async function callWorker(worker, pathname, { method = "GET", body, headers = {}, runtimeEnv, rawBody } = {}) {
  requestSerial += 1;
  const h = { ...headers };
  let requestBody;
  if (rawBody !== undefined && rawBody !== null) {
    requestBody = rawBody;
  } else if (body !== undefined) {
    requestBody = typeof body === "string" ? body : JSON.stringify(body);
    if (!h["Content-Type"] && !h["content-type"]) h["Content-Type"] = "application/json";
  }
  const req = new Request(`http://localhost${pathname}`, { method, headers: h, body: requestBody });
  const res = await worker.fetch(req, runtimeEnv);
  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  return { status: res.status, headers: res.headers, data, text, requestSerial };
}

export function extractSessionCookie(response) {
  const setCookie = response.headers.get("Set-Cookie") ?? "";
  const match = setCookie.match(/pttpb_session=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}

export function devHeaders(userId, role, displayName = "Synthetic Dev Actor") {
  return {
    "X-Dev-User-Id": userId,
    "X-Dev-User-Role": role,
    "X-Dev-User-Name": displayName
  };
}

export function parseArgs(argv = process.argv.slice(2)) {
  const args = {};
  for (const item of argv) {
    if (!item.startsWith("--")) continue;
    const eq = item.indexOf("=");
    if (eq === -1) args[item.slice(2)] = true;
    else args[item.slice(2, eq)] = item.slice(eq + 1);
  }
  return args;
}
