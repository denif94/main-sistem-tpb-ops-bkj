import crypto from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";

const baseUrl = process.env.POC_BASE_URL?.replace(/\/$/, "");
const secret = process.env.AUTH_SESSION_SECRET;
if (!baseUrl || !secret || secret.length < 32) {
  throw new Error("POC_BASE_URL and a 32+ character AUTH_SESSION_SECRET are required");
}

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  }
  return value;
}
function b64url(value) {
  return Buffer.from(value).toString("base64url");
}
function token() {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = b64url(JSON.stringify({
    iss: "pttpb-auth", aud: "pttpb-api", sub: "smoke-auth-subject",
    device_id: "smoke-device", iat: now, exp: now + 600
  }));
  const input = header + "." + payload;
  return input + "." + crypto.createHmac("sha256", secret).update(input).digest("base64url");
}
async function hashCommand(command) {
  const value = JSON.stringify(stable({
    commandType: command.commandType,
    ticketId: command.ticketId,
    expectedVersion: command.expectedVersion,
    payload: command.payload
  }));
  return crypto.createHash("sha256").update(value).digest("hex");
}
async function request(path, body, bearer = token()) {
  const response = await fetch(baseUrl + path, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      ...(bearer ? { authorization: "Bearer " + bearer } : {}),
      ...(body === undefined ? {} : { "content-type": "application/json" })
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  const text = await response.text();
  let data;
  try { data = text ? JSON.parse(text) : {}; }
  catch { data = { raw: text.slice(0, 500) }; }
  return { status: response.status, data };
}
function assert(condition, message) {
  if (!condition) throw new Error(message);
}
function makeCommand(commandId, ticketId, expectedVersion, reasonCode) {
  const command = {
    commandId, commandType: "SUBMIT_PENDING", ticketId, expectedVersion,
    payload: { reasonCode }
  };
  command.payloadSha256 = crypto.createHash("sha256").update(JSON.stringify(stable({
    commandType: command.commandType, ticketId: command.ticketId,
    expectedVersion: command.expectedVersion, payload: command.payload
  }))).digest("hex");
  return command;
}

const summary = {
  suite: "PT TPB architecture hosted sync smoke",
  environment: "isolated Cloudflare Worker + fresh synthetic D1 database",
  safety: {
    syntheticRecordsOnly: true,
    seededTickets: 2,
    commandBatchMax: 2,
    stressTest: false,
    targetDailyRowsReadCeiling: 3500000,
    targetDailyRowsWrittenCeiling: 70000
  },
  checks: {},
  startedAt: new Date().toISOString()
};

try {
  const health = await request("/health");
  assert(health.status === 200 && health.data.service === "pttpb-architecture-sync", "Worker health check failed");
  summary.checks.health = "PASS";

  const authDiagnostic = await request("/api/v1/test/auth");
  const runnerSecretFingerprint = crypto.createHash("sha256").update(secret).digest("hex");
  assert(authDiagnostic.status === 200 && authDiagnostic.data.secretFingerprint === runnerSecretFingerprint && authDiagnostic.data.valid === true,
    "Hosted auth diagnostic failed (worker/runner secret fingerprint and signature check): " + JSON.stringify({ ...authDiagnostic, runnerSecretFingerprint }));
  summary.checks.sessionAuthentication = authDiagnostic.data.reason;

  const accepted = makeCommand("smoke-command-accepted", "smoke-ticket-accepted", 1, "WAITING_PARTS");
  const conflict = makeCommand("smoke-command-conflict", "smoke-ticket-conflict", 9, "WAITING_PARTS");
  const firstBatch = await request("/api/v1/sync/commands", { commands: [accepted, conflict] });
  assert(firstBatch.status === 200 && firstBatch.data.ok === true, "Sync batch HTTP response failed: " + JSON.stringify(firstBatch));
  const acceptedResult = firstBatch.data.results.find(item => item.commandId === accepted.commandId);
  const conflictResult = firstBatch.data.results.find(item => item.commandId === conflict.commandId);
  assert(acceptedResult?.outcome === "ACCEPTED" && acceptedResult.version === 2, "Valid command was not accepted");
  assert(conflictResult?.outcome === "CONFLICT" && conflictResult.code === "STALE_VERSION_OR_STATE", "Stale command did not conflict");
  summary.checks.independentTicketOutcomes = "PASS";

  const acceptedState = await request("/api/v1/test/inspect?ticketId=smoke-ticket-accepted");
  assert(acceptedState.status === 200 && acceptedState.data.ticket.status === "PENDING" &&
    acceptedState.data.ticket.version === 2 && acceptedState.data.ticket.active_claims === 0 &&
    acceptedState.data.ticket.active_executions === 0 && acceptedState.data.ticket.event_count === 1,
    "Accepted Ticket did not atomically release claim/execution and record one event");
  const conflictState = await request("/api/v1/test/inspect?ticketId=smoke-ticket-conflict");
  assert(conflictState.status === 200 && conflictState.data.ticket.status === "IN_PROGRESS" &&
    conflictState.data.ticket.version === 1 && conflictState.data.ticket.active_claims === 1 &&
    conflictState.data.ticket.active_executions === 1 && conflictState.data.ticket.event_count === 0,
    "Conflict changed canonical Ticket state");
  summary.checks.canonicalStateAndAtomicity = "PASS";

  const replay = await request("/api/v1/sync/commands", { commands: [accepted] });
  assert(replay.status === 200 && replay.data.results[0].outcome === "ACCEPTED" &&
    replay.data.results[0].replayed === true, "Same command retry did not replay original receipt");
  summary.checks.idempotentReplay = "PASS";

  const reused = makeCommand("smoke-command-accepted", "smoke-ticket-accepted", 1, "WEATHER_DELAY");
  const keyReuse = await request("/api/v1/sync/commands", { commands: [reused] });
  assert(keyReuse.status === 200 && keyReuse.data.results[0].outcome === "REJECTED" &&
    keyReuse.data.results[0].code === "IDEMPOTENCY_KEY_REUSED", "Command ID reuse was not rejected");
  summary.checks.idempotencyKeyReuse = "PASS";

  const unauthenticated = await request("/api/v1/sync/commands", { commands: [accepted] }, "");
  assert(unauthenticated.status === 401, "Unauthenticated command was not rejected");
  summary.checks.authenticationRequired = "PASS";

  const diagnostics = [acceptedResult.diagnostics, conflictResult.diagnostics].filter(Boolean);
  summary.commandTransactionMetrics = {
    rowsRead: diagnostics.reduce((sum, item) => sum + item.commandBatchRowsRead, 0),
    rowsWritten: diagnostics.reduce((sum, item) => sum + item.commandBatchRowsWritten, 0),
    note: "D1 metadata for the two command transaction batches only; excludes migration, seed, health, receipt lookup, replay, and inspection queries."
  };
  assert(summary.commandTransactionMetrics.rowsRead <= 10000, "Hosted command transaction exceeded 10,000 Rows Read safety cap");
  assert(summary.commandTransactionMetrics.rowsWritten <= 1000, "Hosted command transaction exceeded 1,000 Rows Written safety cap");
  summary.checks.commandTransactionBudget = "PASS";

  summary.overall = "PASS";
  summary.finishedAt = new Date().toISOString();
} catch (error) {
  summary.overall = "FAIL";
  summary.failure = error.message;
  summary.finishedAt = new Date().toISOString();
  await mkdir("test-results", { recursive: true });
  await writeFile("test-results/architecture-hosted-sync-smoke.json", JSON.stringify(summary, null, 2) + "\n");
  console.error(JSON.stringify(summary, null, 2));
  process.exitCode = 1;
}
if (summary.overall === "PASS") {
  await mkdir("test-results", { recursive: true });
  await writeFile("test-results/architecture-hosted-sync-smoke.json", JSON.stringify(summary, null, 2) + "\n");
  console.log(JSON.stringify(summary, null, 2));
}
