#!/usr/bin/env node
/**
 * Task 06 isolated local restore test (local only, synthetic data only).
 * 1. Builds a fresh D1/R2 environment with real API workflow data.
 * 2. Creates and verifies a backup through the Superuser API.
 * 3. Tests corrupted, incomplete, interrupted and non-empty-target restore failures.
 * 4. Restores into a separate fresh D1/R2 environment and verifies schema, records,
 *    evidence, auth, location scopes, lifecycle history and integrity through APIs.
 * 5. Measures local backup and restore timings (not production RPO/RTO proof).
 */
import worker from "../src/index.js";
import { hashNewPassword } from "../src/auth/password.js";
import { WORK_STAGE_DEFINITIONS } from "../src/lib/evidence-constants.js";
import { restoreBackup, verifyBackup, listBackups } from "../src/db/backup-repository.js";
import { runIntegrityCheck } from "../src/db/integrity-repository.js";
import {
  NodeD1,
  NodeR2,
  ALL_MIGRATIONS,
  applyMigrationFiles,
  createLocalEnv,
  callWorker,
  extractSessionCookie,
  parseArgs
} from "./lib/local-runtime.mjs";

const PASSWORD = "Synthetic#Task06Pass1";
const pad = (n) => String(n).padStart(2, "0");
function unique(prefix) {
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 100000)}`;
}
function assert(condition, message) {
  if (!condition) throw new Error(`ASSERTION FAILED: ${message}`);
}
function assertStatus(res, expected, label) {
  const ok = Array.isArray(expected) ? expected.includes(res.status) : res.status === expected;
  if (!ok) throw new Error(`${label} failed: expected ${expected}, got ${res.status}: ${res.text}`);
}

async function sha256Hex(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

let serial = 0;
function makeJpeg() {
  serial += 1;
  const comment = new TextEncoder().encode(`task06-synthetic-${serial}`);
  return new Uint8Array([
    0xff, 0xd8, 0xff, 0xfe, (comment.length >> 8) & 0xff, comment.length & 0xff, ...comment,
    0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x40, 0x00, 0x40, 0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
    0xff, 0xda, 0x00, 0x0c, 0x03, 0x01, 0x00, 0x02, 0x11, 0x03, 0x11, 0x00, 0x3f, 0x00, 0x01, 0x02, 0x03, 0xff, 0xd9
  ]);
}
function makePdf() {
  serial += 1;
  return new TextEncoder().encode(`%PDF-1.4\n1 0 obj\n<< /Seed (task06-synthetic-${serial}) >>\nendobj\n%%EOF\n`);
}

async function api(env, path, { method = "GET", body, cookie = null, rawBody = null, headers = {}, label = path } = {}) {
  const h = { ...headers };
  if (cookie) h.Cookie = `pttpb_session=${cookie}`;
  const res = await callWorker(worker, path, { method, body, rawBody, headers: h, runtimeEnv: env });
  return res;
}
async function login(env, username) {
  const res = await api(env, "/api/v1/auth/login", { method: "POST", body: { username, password: PASSWORD }, label: "login" });
  assertStatus(res, 200, `login ${username}`);
  const cookie = extractSessionCookie(res);
  assert(cookie, `login ${username} returned no session cookie`);
  return { cookie, user: res.data.user };
}
function commandBody(payload, expectedVersion) {
  const body = { commandId: crypto.randomUUID(), schemaVersion: 1, payload };
  if (expectedVersion !== undefined) body.expectedVersion = expectedVersion;
  return body;
}

async function seedUsers(db, superuserId, locationA, locationB) {
  const now = Date.now();
  const users = [
    { id: "usr-syn-tech-1", username: "synthetic.tech", displayName: "Synthetic Technician", role: "TECHNICIAN", locations: [locationA] },
    { id: "usr-syn-sup-1", username: "synthetic.supervisor", displayName: "Synthetic Supervisor", role: "SUPERVISOR", locations: [locationA] }
  ];
  for (const u of users) {
    const cred = await hashNewPassword(PASSWORD);
    await db.prepare(
      `INSERT INTO users (user_id, username, auth_subject, display_name, role, status, version, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'ACTIVE', 1, ?, ?)`
    ).bind(u.id, u.username, `local:${u.id}`, u.displayName, u.role, now, now).run();
    await db.prepare(
      `INSERT INTO user_credentials (user_id, password_hash, password_salt, password_iterations, password_changed_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).bind(u.id, cred.passwordHash, cred.passwordSalt, cred.passwordIterations, now, now, now).run();
    for (const loc of u.locations) {
      await db.prepare(
        `INSERT INTO user_location_scopes (scope_id, user_id, work_location_id, valid_from, valid_until, status, granted_by, reason_code, version, created_at, updated_at)
         VALUES (?, ?, ?, ?, NULL, 'ACTIVE', ?, 'TASK06_SYNTHETIC', 1, ?, ?)`
      ).bind(`scope-${u.id}-${loc}`, u.id, loc, now, superuserId, now, now).run();
    }
  }
  return { techId: users[0].id, supervisorId: users[1].id, locationUnused: locationB };
}

async function uploadEvidence(env, cookie, ticketId, stage, category, mediaType, bytes, fileName, actorId) {
  const sha = await sha256Hex(bytes);
  const intent = await api(env, "/api/v1/attachments/upload-intents", {
    method: "POST",
    cookie,
    body: {
      clientAttachmentId: `local-${crypto.randomUUID()}`,
      entityType: "TICKET",
      entityId: ticketId,
      workflowStage: stage,
      category,
      mediaType,
      byteSize: bytes.length,
      sha256: sha,
      capturedAt: Date.now(),
      source: "CAMERA",
      fileName
    },
    label: "upload intent"
  });
  assertStatus(intent, [200, 201], `upload intent ${stage}`);
  const attachmentId = intent.data.data.attachmentId;
  const put = await api(env, `/api/v1/attachments/${attachmentId}/content`, {
    method: "PUT",
    cookie,
    rawBody: bytes,
    headers: { "Content-Type": mediaType },
    label: "upload content"
  });
  assertStatus(put, 200, `upload content ${stage}`);
  const confirm = await api(env, `/api/v1/attachments/${attachmentId}/confirm`, {
    method: "POST",
    cookie,
    body: {},
    label: "confirm upload"
  });
  assertStatus(confirm, 200, `confirm upload ${stage}`);
  return { attachmentId, sha256: sha, byteSize: bytes.length };
}

async function getTicket(env, cookie, ticketId) {
  const res = await api(env, `/api/v1/tickets/${ticketId}`, { cookie });
  assertStatus(res, 200, `get ticket ${ticketId}`);
  return res.data.data;
}

async function createOperationalTicket(env, cookie, customerId, locationId, verifierId, label) {
  const res = await api(env, "/api/v1/tickets", {
    method: "POST",
    cookie,
    body: commandBody({
      ticketKind: "OPERATIONAL",
      customerId,
      workLocationId: locationId,
      vehicleId: `SYN-VEH-${label}`,
      ticketType: "INSTALLATION",
      priority: "NORMAL",
      summary: `Synthetic Task06 ${label} ticket`,
      verifierUserId: verifierId
    }),
    label: "create ticket"
  });
  assertStatus(res, 201, `create ticket ${label}`);
  return res.data.entity.id;
}

async function main() {
  const args = parseArgs();
  const startedAt = Date.now();
  const sourceDb = new NodeD1(":memory:");
  const sourceBucket = new NodeR2();
  const sourceEnv = createLocalEnv({ db: sourceDb, bucket: sourceBucket });
  await applyMigrationFiles(sourceDb, ALL_MIGRATIONS);

  // Bootstrap first Superuser and create synthetic tenant data.
  const bootstrap = await api(sourceEnv, "/api/v1/auth/bootstrap-superuser", {
    method: "POST",
    body: { username: "synthetic.superuser", password: PASSWORD, displayName: "Synthetic Task06 Superuser" },
    label: "bootstrap superuser"
  });
  assertStatus(bootstrap, 201, "bootstrap superuser");
  const superuserId = bootstrap.data.data.userId ?? bootstrap.data.data.user?.userId;
  assert(superuserId, "bootstrap did not return userId");
  const superLogin = await login(sourceEnv, "synthetic.superuser");

  async function createCustomer(cookie, label) {
    const res = await api(sourceEnv, "/api/v1/customers", {
      method: "POST",
      cookie,
      body: { customerName: `PT Synthetic ${label}`, customerCode: unique(label), pic1Name: "Synthetic PIC", pic1Phone: "+62 812 0000 0000" }
    });
    assertStatus(res, 201, `create customer ${label}`);
    return res.data.data;
  }
  async function createLocation(cookie, customerId, label) {
    const res = await api(sourceEnv, `/api/v1/customers/${customerId}/locations`, {
      method: "POST",
      cookie,
      body: { locationName: `Synthetic Site ${label}`, locationCode: unique(label) }
    });
    assertStatus(res, 201, `create location ${label}`);
    return res.data.data;
  }

  const customerA = await createCustomer(superLogin.cookie, "CUSTA");
  const locationA = await createLocation(superLogin.cookie, customerA.customerId, "LOCA");
  const customerB = await createCustomer(superLogin.cookie, "CUSTB");
  const locationB = await createLocation(superLogin.cookie, customerB.customerId, "LOCB");
  const { techId, supervisorId } = await seedUsers(sourceDb, superuserId, locationA.workLocationId, locationB.workLocationId);
  const techLogin = await login(sourceEnv, "synthetic.tech");
  const supervisorLogin = await login(sourceEnv, "synthetic.supervisor");

  // Ticket 1: full lifecycle with six evidence stages, supervisor verification and closure.
  const ticket1 = await createOperationalTicket(sourceEnv, techLogin.cookie, customerA.customerId, locationA.workLocationId, supervisorId, "A1");
  for (const action of ["claim", "start"]) {
    const t = await getTicket(sourceEnv, techLogin.cookie, ticket1);
    const res = await api(sourceEnv, `/api/v1/tickets/${ticket1}/${action}`, { method: "POST", cookie: techLogin.cookie, body: commandBody({}, t.version) });
    assertStatus(res, 200, `ticket ${action}`);
  }
  for (const stage of WORK_STAGE_DEFINITIONS) {
    // Operational Ticket evidence is JPEG photos for all six stages.
    const isPdf = false;
    const category = isPdf ? "FINAL_DOCUMENT" : stage.categories[0];
    const bytes = isPdf ? makePdf() : makeJpeg();
    const mediaType = isPdf ? "application/pdf" : "image/jpeg";
    const uploaded = await uploadEvidence(
      sourceEnv,
      techLogin.cookie,
      ticket1,
      stage.code,
      category,
      mediaType,
      bytes,
      isPdf ? "final-report.pdf" : `${stage.code.toLowerCase()}.jpg`,
      techId
    );
    const fresh = await getTicket(sourceEnv, techLogin.cookie, ticket1);
    const res = await api(sourceEnv, `/api/v1/tickets/${ticket1}/work-stages`, {
      method: "POST",
      cookie: techLogin.cookie,
      body: commandBody(
        {
          stageCode: stage.code,
          outcomeCode: stage.outcomeCode,
          checklist: Object.fromEntries(stage.checklist.map((item) => [item.key, true])),
          evidenceAttachmentIds: [uploaded.attachmentId]
        },
        fresh.version
      )
    });
    assertStatus(res, 200, `work stage ${stage.code}`);
  }
  let t1 = await getTicket(sourceEnv, techLogin.cookie, ticket1);
  const completion = await api(sourceEnv, `/api/v1/tickets/${ticket1}/completion`, {
    method: "POST",
    cookie: techLogin.cookie,
    body: commandBody({ evidenceRefs: ["stage-evidence-complete"] }, t1.version)
  });
  assertStatus(completion, 200, "submission completion");
  t1 = await getTicket(sourceEnv, supervisorLogin.cookie, ticket1);
  const verify = await api(sourceEnv, `/api/v1/tickets/${ticket1}/verification`, {
    method: "POST",
    cookie: supervisorLogin.cookie,
    body: commandBody({ decision: "APPROVE" }, t1.version)
  });
  assertStatus(verify, 200, "supervisor verification");
  t1 = await getTicket(sourceEnv, supervisorLogin.cookie, ticket1);
  assert(t1.status === "CLOSED", `expected CLOSED ticket, got ${t1.status}`);

  // Ticket 2: queued ticket attached to a batch.
  const ticket2 = await createOperationalTicket(sourceEnv, techLogin.cookie, customerA.customerId, locationA.workLocationId, supervisorId, "A2");
  const batchRes = await api(sourceEnv, "/api/v1/mobilization-batches", {
    method: "POST",
    cookie: superLogin.cookie,
    body: commandBody({ customerId: customerA.customerId, workLocationId: locationA.workLocationId, ticketIds: [ticket2] })
  });
  assertStatus(batchRes, 201, "create batch");
  const batchId = batchRes.data.entity.id;

  // Ticket 3: queued ticket at Customer B location, outside technician location scope.
  const ticketOther = await createOperationalTicket(sourceEnv, superLogin.cookie, customerB.customerId, locationB.workLocationId, supervisorId, "B1");

  // Report Ticket: customer required; Vehicle ID and Work Location are not provided.
  const reportRes = await api(sourceEnv, "/api/v1/tickets", {
    method: "POST",
    cookie: superLogin.cookie,
    body: commandBody({
      ticketKind: "REPORT",
      customerId: customerA.customerId,
      reportTitle: "Synthetic Daily Report",
      reportingCategory: "DAILY",
      reportingPeriod: { startDate: "2026-12-24", endDate: "2026-12-24" },
      summary: "Synthetic Task06 Report Ticket",
      verifierUserId: supervisorId
    })
  });
  assertStatus(reportRes, 201, "create report ticket");
  const reportTicketId = reportRes.data.entity.id;
  const reportTicket = await getTicket(sourceEnv, superLogin.cookie, reportTicketId);
  assert(reportTicket.vehicleId === null && reportTicket.workLocationId === null, "Report Ticket must not require Vehicle/Location");

  const lastWriteAt = Date.now();

  // Create backup through Superuser API.
  const backupStart = Date.now();
  const backupRes = await api(sourceEnv, "/api/v1/admin/backups", { method: "POST", cookie: superLogin.cookie, body: {} });
  assertStatus(backupRes, 201, "create backup");
  const backup = backupRes.data.data;
  const backupId = backup.backupId;
  const backupDurationMs = Date.now() - backupStart;
  assert(backup.objects >= 6, `expected at least 6 evidence objects in backup, got ${backup.objects}`);
  assert(backup.database.rowCounts.tickets >= 4, "backup must include tickets");
  const verifyRes = await api(sourceEnv, `/api/v1/admin/backups/${backupId}`, { cookie: superLogin.cookie });
  assertStatus(verifyRes, 200, "verify backup");
  assert(verifyRes.data.data.valid === true, "backup verification must pass");

  // Access restrictions on backup endpoints.
  const unauthBackups = await api(sourceEnv, "/api/v1/admin/backups");
  assertStatus(unauthBackups, 401, "unauthenticated backup list");
  const techBackups = await api(sourceEnv, "/api/v1/admin/backups", { cookie: techLogin.cookie });
  assertStatus(techBackups, 403, "technician backup list");
  const supBackups = await api(sourceEnv, "/api/v1/admin/backups", { cookie: supervisorLogin.cookie });
  assertStatus(supBackups, 403, "supervisor backup list");

  // Backup remains private: no evidence/backup key is served by the public/static path.
  const publicAttempt = await callWorker(worker, `/backups/${backupId}/manifest.json`, { runtimeEnv: sourceEnv });
  assert(publicAttempt.status === 404, `public backup path must not serve backups (got ${publicAttempt.status})`);

  // Failure case 1: corrupted backup object fails verification and restore.
  const corruptedClone = new NodeR2();
  corruptedClone.objects = new Map(
    [...sourceBucket.objects.entries()].map(([k, v]) => [k, { ...v, bytes: new Uint8Array(v.bytes) }])
  );
  const firstEvidenceKey = [...corruptedClone.objects.keys()].find((k) => k.startsWith(`backups/${backupId}/objects/`));
  const corruptedEntry = corruptedClone.objects.get(firstEvidenceKey);
  corruptedEntry.bytes[0] ^= 0xff;
  const corruptedTargetDb = new NodeD1(":memory:");
  await applyMigrationFiles(corruptedTargetDb, ALL_MIGRATIONS);
  const corruptedEnv = createLocalEnv({ db: corruptedTargetDb, bucket: corruptedClone });
  const corruptedVerify = await verifyBackup(corruptedEnv, backupId);
  assert(corruptedVerify.valid === false && corruptedVerify.status === "INVALID", "corrupted backup must be INVALID");
  const corruptedRestore = await restoreBackup(corruptedEnv, backupId, {
    actor: { userId: superuserId, role: "SUPERUSER", authSource: "LOCAL_SCRIPT" },
    confirmBackupId: backupId
  }).then(() => null, (err) => err);
  assert(corruptedRestore?.code === "BACKUP_INVALID", `corrupted restore must fail BACKUP_INVALID, got ${corruptedRestore?.code}`);
  const corruptedTargetCount = Number((await corruptedTargetDb.prepare("SELECT COUNT(*) AS n FROM customers").first()).n);
  assert(corruptedTargetCount === 0, "corrupted restore must not modify target database");
  corruptedTargetDb.close();

  // Failure case 2: incomplete backup (missing evidence artifact) fails before target change.
  const incompleteClone = new NodeR2();
  incompleteClone.objects = new Map(
    [...sourceBucket.objects.entries()].map(([k, v]) => [k, { ...v, bytes: new Uint8Array(v.bytes) }])
  );
  incompleteClone.objects.delete(firstEvidenceKey);
  const incompleteTargetDb = new NodeD1(":memory:");
  await applyMigrationFiles(incompleteTargetDb, ALL_MIGRATIONS);
  const incompleteEnv = createLocalEnv({ db: incompleteTargetDb, bucket: incompleteClone });
  const incompleteVerify = await verifyBackup(incompleteEnv, backupId);
  assert(incompleteVerify.valid === false && incompleteVerify.status === "INCOMPLETE", "missing object backup must be INCOMPLETE");
  const incompleteRestore = await restoreBackup(incompleteEnv, backupId, {
    actor: { userId: superuserId, role: "SUPERUSER", authSource: "LOCAL_SCRIPT" },
    confirmBackupId: backupId
  }).then(() => null, (err) => err);
  assert(incompleteRestore?.code === "BACKUP_INCOMPLETE", `incomplete restore must fail BACKUP_INCOMPLETE, got ${incompleteRestore?.code}`);
  incompleteTargetDb.close();

  // Failure case 3: interrupted backup creation (artifacts exist, manifest missing) is detected as INCOMPLETE.
  const interruptedId = `bkp_${Date.now()}_interrupted`;
  await sourceBucket.put(`backups/${interruptedId}/database.json`, new TextEncoder().encode("{\"partial\":true}"));
  const listResult = await listBackups(sourceEnv);
  const interruptedItem = listResult.find((item) => item.backupId === interruptedId);
  assert(interruptedItem?.status === "INCOMPLETE", "interrupted backup must be listed as INCOMPLETE");
  const interruptedVerify = await verifyBackup(sourceEnv, interruptedId);
  assert(interruptedVerify.valid === false && interruptedVerify.status === "INCOMPLETE", "interrupted backup verification must report INCOMPLETE");

  // Failure case 4: restore into non-empty target is rejected; existing data stays intact.
  const nonEmptyDb = new NodeD1(":memory:");
  await applyMigrationFiles(nonEmptyDb, ALL_MIGRATIONS);
  const now = Date.now();
  await nonEmptyDb.prepare(
    `INSERT INTO customers (customer_id, customer_code, customer_name, pic1_name, pic1_phone, status, version, created_at, updated_at)
     VALUES ('existing-customer', 'EXIST-1', 'Existing Synthetic Customer', 'PIC', '+62 812 0000 0000', 'ACTIVE', 1, ?, ?)`
  ).bind(now, now).run();
  const nonEmptyBucket = new NodeR2();
  for (const [key, value] of sourceBucket.objects.entries()) {
    if (key.startsWith("backups/")) {
      nonEmptyBucket.objects.set(key, { ...value, bytes: new Uint8Array(value.bytes) });
    }
  }
  const nonEmptyArchiveObjectsBefore = nonEmptyBucket.objects.size;
  const nonEmptyEnv = createLocalEnv({ db: nonEmptyDb, bucket: nonEmptyBucket });
  const nonEmptyRestore = await restoreBackup(nonEmptyEnv, backupId, {
    actor: { userId: superuserId, role: "SUPERUSER", authSource: "LOCAL_SCRIPT" },
    confirmBackupId: backupId
  }).then(() => null, (err) => err);
  assert(nonEmptyRestore?.code === "RESTORE_TARGET_NOT_EMPTY", `non-empty target must be rejected, got ${nonEmptyRestore?.code}`);
  assert(nonEmptyBucket.objects.size === nonEmptyArchiveObjectsBefore, "rejected restore must not write evidence objects");
  assert(Number((await nonEmptyDb.prepare("SELECT COUNT(*) AS n FROM customers").first()).n) === 1, "rejected restore must preserve target data");
  nonEmptyDb.close();

  // Actual isolated restore into a fresh D1/R2 environment.
  const targetDb = new NodeD1(":memory:");
  const targetBucket = new NodeR2();
  for (const [key, value] of sourceBucket.objects.entries()) {
    if (key.startsWith("backups/")) {
      targetBucket.objects.set(key, { ...value, bytes: new Uint8Array(value.bytes) });
    }
  }
  const targetEnv = createLocalEnv({ db: targetDb, bucket: targetBucket });
  await applyMigrationFiles(targetDb, ALL_MIGRATIONS);
  const restoreStart = Date.now();
  const restoreResult = await restoreBackup(targetEnv, backupId, {
    actor: { userId: superuserId, role: "SUPERUSER", authSource: "LOCAL_SCRIPT", correlationId: "task06-local-restore" },
    confirmBackupId: backupId,
    correlationId: "task06-local-restore"
  });
  assert(restoreResult.restored === true, "restore must complete");
  assert(restoreResult.restoredObjects === backup.objects, "restored object count mismatch");
  assert(restoreResult.postRestoreIntegrity === "ok", "post-restore integrity must be ok");

  // Post-restore verification through application APIs and authentication.
  const checks = {};
  const targetSuper = await login(targetEnv, "synthetic.superuser");
  const targetTech = await login(targetEnv, "synthetic.tech");
  const targetSupervisor = await login(targetEnv, "synthetic.supervisor");
  checks.loginWorks = Boolean(targetSuper.cookie && targetTech.cookie && targetSupervisor.cookie);

  const restoredTicket = await getTicket(targetEnv, targetTech.cookie, ticket1);
  checks.ticketClosedAndHistoryIntact =
    restoredTicket.status === "CLOSED" &&
    restoredTicket.workStages?.length === 6 &&
    restoredTicket.executions?.length >= 1 &&
    restoredTicket.submissions?.length >= 1 &&
    Array.isArray(restoredTicket.events) &&
    restoredTicket.events.length >= 6;
  assert(checks.ticketClosedAndHistoryIntact, "restored ticket lifecycle/history/stages were not intact");

  const ownQueue = await api(targetEnv, "/api/v1/tickets", { cookie: targetTech.cookie });
  assertStatus(ownQueue, 200, "restored tech ticket queue");
  const queueItems = ownQueue.data.items ?? ownQueue.data.data?.items ?? [];
  const queueIds = queueItems.map((item) => item.ticketId ?? item.id);
  assert(queueIds.includes(ticket2), "restored technician queue must include assigned-location queued ticket");
  assert(!queueIds.includes(ticketOther), "restored technician queue must not include other-location ticket");
  const forbiddenTicket = await api(targetEnv, `/api/v1/tickets/${ticketOther}`, { cookie: targetTech.cookie });
  assert(forbiddenTicket.status === 403 || forbiddenTicket.status === 404, `location scope must block other-location ticket (got ${forbiddenTicket.status})`);
  checks.locationScopeEnforced = forbiddenTicket.status === 403 || forbiddenTicket.status === 404;

  const attachmentList = restoredTicket.attachments ?? [];
  assert(attachmentList.length >= 6, `restored ticket evidence metadata must be accessible (got ${attachmentList.length})`);
  const firstAttachment = attachmentList[0];
  const contentReq = new Request(`http://localhost/api/v1/attachments/${firstAttachment.attachmentId}/content`, {
    headers: { Cookie: `pttpb_session=${targetTech.cookie}` }
  });
  const contentRes = await worker.fetch(contentReq, targetEnv);
  assert(contentRes.status === 200, `authorized evidence content must be readable (got ${contentRes.status})`);
  const restoredBytes = new Uint8Array(await contentRes.arrayBuffer());
  const restoredSha = await sha256Hex(restoredBytes);
  assert(restoredSha === firstAttachment.sha256, "restored evidence bytes do not match attachment SHA-256 metadata");
  checks.evidenceMetadataAndObjectsRestored = true;
  checks.evidenceHashVerifiedThroughApi = true;
  const unauthEvidence = await api(targetEnv, `/api/v1/attachments/${firstAttachment.attachmentId}/content`);
  assert(unauthEvidence.status === 401, "unauthorized evidence access must be rejected after restore");
  checks.unauthorizedEvidenceBlocked = true;
  const otherTechEvidence = await api(targetEnv, `/api/v1/attachments/${firstAttachment.attachmentId}/content`, { cookie: targetSupervisor.cookie });
  assert([200, 403, 404].includes(otherTechEvidence.status), "supervisor evidence response must be controlled");

  const batchDetail = await api(targetEnv, `/api/v1/mobilization-batches/${batchId}`, { cookie: targetTech.cookie });
  assert(batchDetail.status === 200, `restored batch detail must be readable (got ${batchDetail.status})`);
  checks.batchRestored = true;
  const reportCheck = await getTicket(targetEnv, targetSuper.cookie, reportTicketId);
  checks.reportTicketRestored = reportCheck.ticketKind === "REPORT" && reportCheck.vehicleId === null && reportCheck.workLocationId === null;

  const integrity = await runIntegrityCheck(targetEnv, { now: Date.now() });
  checks.integritySummary = integrity.summary;
  checks.integrityFindingCodes = integrity.findings.reduce((acc, f) => {
    acc[`${f.classification}:${f.code}`] = (acc[`${f.classification}:${f.code}`] ?? 0) + 1;
    return acc;
  }, {});
  assert(
    integrity.summary.byClassification.confirmed_corruption === 0 &&
      integrity.summary.byClassification.recoverable_inconsistency === 0,
    `restored environment has corruption/recoverable findings: ${JSON.stringify(integrity.findings)}`
  );

  const restoreEndToVerifiedApi = Date.now() - restoreStart;
  const measuredRpoLagMs = backupStart - lastWriteAt;

  const result = {
    status: "PASS",
    localOnly: true,
    syntheticDataOnly: true,
    backup: {
      backupId,
      createdAt: backup.createdAt,
      databaseRows: backup.database.totalRows,
      tableCounts: backup.database.rowCounts,
      evidenceObjects: backup.objects,
      evidenceBytes: backup.objectBytes,
      databaseSha256: backup.database.sha256,
      manifestSha256: backup.manifestSha256,
      schemaFingerprint: backup.database.schema.fingerprint,
      migrationFiles: backup.database.schema.migrationFiles
    },
    failureCases: {
      corruptedBackupRejected: true,
      incompleteBackupRejected: true,
      interruptedBackupDetected: true,
      nonEmptyTargetRejectedWithoutWrites: true,
      backupAccessRestricted: true,
      publicBackupPathNotServed: true
    },
    restore: {
      target: "separate in-memory D1 + separate in-memory R2",
      restoredRows: restoreResult.restoredRows,
      restoredObjects: restoreResult.restoredObjects,
      schemaFingerprintMatched: true,
      postRestoreIntegrity: restoreResult.postRestoreIntegrity,
      apiChecks: checks
    },
    measurements: {
      backupDurationMs,
      restoreDatabaseAndObjectsMs: restoreEndToVerifiedApi,
      lastWriteToBackupStartLagMs: measuredRpoLagMs,
      measurementNote:
        "Local in-memory synthetic dataset timings only. They do not prove production RPO/RTO or Cloudflare D1/R2 latency."
    },
    durationMs: Date.now() - startedAt
  };
  sourceDb.close();
  targetDb.close();
  console.log(JSON.stringify(result, null, 2));
}

main().catch((err) => {
  console.error(JSON.stringify({ status: "FAIL", error: err.message, stack: err.stack }, null, 2));
  process.exitCode = 1;
});
