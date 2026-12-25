import {
  AUTO_PENDING_DAY_BOUNDARY_REASON
} from "../lib/ticket-constants.js";
import { computeCommandHash, gatedReceiptStatement } from "../lib/commands.js";
import { generateId } from "../lib/ids.js";
import { logEvent } from "../lib/logger.js";
import { evaluateWitaBoundaryTime, getWitaBusinessDate } from "../lib/wita.js";

const JOB_NAME = "WITA_DAY_BOUNDARY_PENDING";
const STALE_CLAIM_JOB_NAME = "WITA_STALE_CLAIM_CLEANUP";
const DEFAULT_CHUNK_SIZE = 100;
const MAX_PASSES = 20;
const MAX_ERROR_LENGTH = 300;
const SYSTEM_ACTOR = Object.freeze({
  userId: "SYSTEM",
  role: "SYSTEM",
  displayName: "SYSTEM",
  status: "ACTIVE",
  authSource: "SYSTEM_SCHEDULER"
});

/**
 * Mandatory 00:00 Asia/Makassar (WITA) day-boundary transition.
 *
 * Canonical business rule (PRD v2.0 / Final Decisions v1.0 / State Machine v2.0):
 *   - IN_PROGRESS Tickets that are claimed or have an active execution -> PENDING,
 *     end the active execution, release the active claim.
 *   - QUEUED Tickets with an active claim but not started -> PENDING, release the claim.
 *   - AWAITING_VERIFICATION, CLOSED, CANCELLED, unclaimed QUEUED, PENDING and REVISION
 *     Tickets are not modified by this mandatory transition.
 *
 * Stale-claim cleanup for PENDING/REVISION Tickets is a separate explicit operation
 * (`runStaleClaimCleanup`) and is NOT invoked by the scheduled handler.
 *
 * Safety properties:
 *   - Time guard: only accepts timestamps in the 00:00-00:05 WITA delivery window,
 *     derived from the actual scheduled event timestamp.
 *   - Bounded keyset pagination (default 100 candidates per query), stable ordering
 *     by created_at ASC, ticket_id ASC.
 *   - Each Ticket transition is one DB.batch transaction with deterministic command
 *     receipt id `sys-wita-<businessDate>-pending-<ticketId>`.
 *   - Progress is stored in scheduler_runs.summary_json after each processed Ticket.
 *   - completed_at is set only when a recount confirms zero eligible candidates remain.
 *   - A failure leaves the run row incomplete with status FAILED, counts and reason,
 *     so a later retry with the same boundary timestamp safely continues.
 */
export async function runWitaBoundaryPending(
  db,
  { now = Date.now(), chunkSize = DEFAULT_CHUNK_SIZE } = {}
) {
  const executionId = generateId("wita");
  const executionTimestamp = Number(now);
  const guard = evaluateWitaBoundaryTime(executionTimestamp);

  if (guard.reason === "INVALID_TIMESTAMP") {
    const result = {
      jobName: JOB_NAME,
      executionId,
      businessDate: null,
      executionTimestamp: null,
      status: "SKIPPED_INVALID_TIMESTAMP",
      skipped: true,
      alreadyCompleted: false,
      completed: false,
      reason: "INVALID_TIMESTAMP",
      processedCount: 0,
      skippedCount: 0,
      remainingCount: null,
      processedTicketIds: [],
      releasedClaimTicketIds: [],
      error: null
    };
    logEvent("warn", "wita_boundary_run_skipped", diagnosticFields(result));
    return result;
  }

  const businessDate = guard.businessDate;
  const existingRun = await db
    .prepare(`SELECT * FROM scheduler_runs WHERE job_name = ? AND business_date = ?`)
    .bind(JOB_NAME, businessDate)
    .first();

  if (existingRun && existingRun.completed_at) {
    const prior = parseSummary(existingRun.summary_json);
    const result = {
      jobName: JOB_NAME,
      executionId,
      businessDate,
      executionTimestamp,
      status: "ALREADY_COMPLETED",
      skipped: true,
      alreadyCompleted: true,
      completed: true,
      reason: "ALREADY_COMPLETED",
      processedCount: Number(prior?.processedCount ?? 0),
      skippedCount: Number(prior?.skippedCount ?? 0),
      remainingCount: Number(prior?.remainingCount ?? 0),
      processedTicketIds: [],
      releasedClaimTicketIds: [],
      error: null
    };
    logEvent("info", "wita_boundary_run_skipped", diagnosticFields(result));
    return result;
  }

  if (!guard.ok) {
    const result = {
      jobName: JOB_NAME,
      executionId,
      businessDate,
      executionTimestamp,
      status: "SKIPPED_TIME_GUARD",
      skipped: true,
      alreadyCompleted: false,
      completed: false,
      reason: "TIME_GUARD_REJECTED",
      guardReason: guard.reason,
      boundaryUtcMs: guard.boundaryUtcMs,
      offsetMs: guard.offsetMs,
      processedCount: 0,
      skippedCount: 0,
      remainingCount: null,
      processedTicketIds: [],
      releasedClaimTicketIds: [],
      error: null
    };
    logEvent("warn", "wita_boundary_run_skipped", diagnosticFields(result));
    return result;
  }

  if (!existingRun) {
    await db
      .prepare(
        `INSERT OR IGNORE INTO scheduler_runs (job_name, business_date, started_at, completed_at, summary_json)
         VALUES (?, ?, ?, NULL, NULL)`
      )
      .bind(JOB_NAME, businessDate, executionTimestamp)
      .run();
  }
  const runRow = existingRun
    ? existingRun
    : await db
        .prepare(`SELECT * FROM scheduler_runs WHERE job_name = ? AND business_date = ?`)
        .bind(JOB_NAME, businessDate)
        .first();
  const prior = parseSummary(runRow?.summary_json);
  const processedTicketIds = Array.isArray(prior?.processedTicketIds)
    ? [...prior.processedTicketIds]
    : [];
  const releasedClaimTicketIds = Array.isArray(prior?.releasedClaimTicketIds)
    ? [...prior.releasedClaimTicketIds]
    : [];
  let skippedCount = Number(prior?.skippedCount ?? 0);
  let chunkCount = 0;
  let remainingCount = null;
  let status = "RUNNING";
  let error = null;
  let attempts = Number(prior?.attempts ?? 0) + 1;

  const summaryFor = (overrides = {}) => ({
    jobName: JOB_NAME,
    businessDate,
    executionId,
    executionTimestamp,
    boundaryUtcMs: guard.boundaryUtcMs,
    status,
    processedCount: processedTicketIds.length,
    skippedCount,
    remainingCount,
    processedTicketIds,
    releasedClaimTicketIds,
    chunkCount,
    attempts,
    error,
    ...overrides
  });

  const persistProgress = async (updates = {}) => {
    const summary = summaryFor(updates);
    await db
      .prepare(
        `UPDATE scheduler_runs
         SET summary_json = ?
         WHERE job_name = ? AND business_date = ? AND completed_at IS NULL`
      )
      .bind(JSON.stringify(summary), JOB_NAME, businessDate)
      .run();
    return summary;
  };

  try {
    await persistProgress();
    let cursorCreatedAt = -1;
    let cursorTicketId = "";
    const effectiveChunkSize = normalizeChunkSize(chunkSize);

    for (let pass = 0; pass < MAX_PASSES; pass += 1) {
      let processedInPass = 0;
      while (true) {
        const rowsRes = await db
          .prepare(
            `SELECT t.ticket_id, t.status, t.version, t.ticket_ref, t.created_at
             FROM tickets t
             WHERE ${ELIGIBLE_MANDATORY_WHERE}
               AND (t.created_at > ? OR (t.created_at = ? AND t.ticket_id > ?))
             ORDER BY t.created_at ASC, t.ticket_id ASC
             LIMIT ?`
          )
          .bind(cursorCreatedAt, cursorCreatedAt, cursorTicketId, effectiveChunkSize)
          .all();
        const rows = rowsRes.results ?? [];
        if (rows.length === 0) break;
        chunkCount += 1;

        for (const ticket of rows) {
          const outcome = await transitionTicketToPending(db, ticket, {
            businessDate,
            now: executionTimestamp
          });
          cursorCreatedAt = ticket.created_at;
          cursorTicketId = ticket.ticket_id;
          if (outcome === "PROCESSED") {
            processedTicketIds.push(ticket.ticket_id);
            processedInPass += 1;
          } else {
            skippedCount += 1;
          }
          await persistProgress({ remainingCount: null });
        }
      }

      remainingCount = await countMandatoryCandidates(db);
      if (remainingCount === 0) break;
      if (processedInPass === 0) {
        status = "PARTIAL";
        error = "REMAINING_CANDIDATES_NOT_PROGRESSING";
        await persistProgress({ status, remainingCount, error });
        logEvent("error", "wita_boundary_run_partial", diagnosticFields({ ...summaryFor(), status, remainingCount, error }));
        return buildResult(summaryFor({ status: "PARTIAL", remainingCount, error }), {
          jobName: JOB_NAME,
          executionId,
          businessDate,
          executionTimestamp,
          skipped: false,
          alreadyCompleted: false,
          completed: false,
          processedCount: processedTicketIds.length,
          skippedCount,
          remainingCount,
          processedTicketIds,
          releasedClaimTicketIds,
          error
        });
      }
      // A late candidate appeared behind the cursor: rescan from the start.
      cursorCreatedAt = -1;
      cursorTicketId = "";
    }

    if (remainingCount === null) remainingCount = await countMandatoryCandidates(db);
    if (remainingCount !== 0) {
      status = "PARTIAL";
      error = "MAX_PASSES_REACHED_WITH_REMAINING_CANDIDATES";
      await persistProgress({ status, remainingCount, error });
      logEvent("error", "wita_boundary_run_partial", diagnosticFields({ ...summaryFor(), status, remainingCount, error }));
      return {
        status,
        skipped: false,
        alreadyCompleted: false,
        completed: false,
        remainingCount,
        error,
        ...summaryFor({ status, remainingCount, error })
      };
    }

    status = "COMPLETED";
    error = null;
    const finalSummary = summaryFor({ status, remainingCount: 0, error: null });
    await db
      .prepare(
        `UPDATE scheduler_runs
         SET completed_at = ?, summary_json = ?
         WHERE job_name = ? AND business_date = ?`
      )
      .bind(executionTimestamp, JSON.stringify(finalSummary), JOB_NAME, businessDate)
      .run();
    logEvent("info", "wita_boundary_run_completed", diagnosticFields(finalSummary));
    return {
      jobName: JOB_NAME,
      executionId,
      businessDate,
      executionTimestamp,
      status,
      skipped: false,
      alreadyCompleted: false,
      completed: true,
      processedCount: processedTicketIds.length,
      skippedCount,
      remainingCount: 0,
      chunkCount,
      processedTicketIds,
      releasedClaimTicketIds,
      error: null
    };
  } catch (err) {
    error = sanitizeError(err);
    status = "FAILED";
    try {
      remainingCount = await countMandatoryCandidates(db);
    } catch {
      remainingCount = null;
    }
    try {
      await persistProgress({ status, remainingCount, error });
    } catch {
      // Preserve the original processing error even if progress storage also fails.
    }
    logEvent("error", "wita_boundary_run_failed", diagnosticFields({ ...summaryFor(), status, remainingCount, error }));
    throw err;
  }
}

/**
 * Optional, separate stale-claim cleanup for PENDING/REVISION Tickets with an active
 * unstarted claim. This preserves the previous conservative cleanup behavior, but it
 * is NOT part of the mandatory midnight transition and is NOT called by `scheduled()`.
 * It must only be invoked after explicit owner authorization.
 */
export async function runStaleClaimCleanup(
  db,
  { now = Date.now(), chunkSize = DEFAULT_CHUNK_SIZE } = {}
) {
  const executionId = generateId("wita");
  const executionTimestamp = Number(now);
  const guard = evaluateWitaBoundaryTime(executionTimestamp);
  if (!guard.ok) {
    const result = {
      jobName: STALE_CLAIM_JOB_NAME,
      executionId,
      businessDate: guard.businessDate,
      executionTimestamp: guard.businessDate === null ? null : executionTimestamp,
      status: "SKIPPED_TIME_GUARD",
      skipped: true,
      reason: guard.reason ?? "TIME_GUARD_REJECTED",
      processedCount: 0,
      skippedCount: 0,
      remainingCount: null,
      processedTicketIds: [],
      releasedClaimTicketIds: [],
      error: null
    };
    logEvent("warn", "wita_stale_claim_cleanup_skipped", diagnosticFields(result));
    return result;
  }

  const businessDate = guard.businessDate;
  if (!(await db.prepare(`SELECT 1 AS ok FROM scheduler_runs WHERE job_name = ? AND business_date = ? AND completed_at IS NOT NULL`).bind(STALE_CLAIM_JOB_NAME, businessDate).first())) {
    await db
      .prepare(
        `INSERT OR IGNORE INTO scheduler_runs (job_name, business_date, started_at, completed_at, summary_json)
         VALUES (?, ?, ?, NULL, NULL)`
      )
      .bind(STALE_CLAIM_JOB_NAME, businessDate, executionTimestamp)
      .run();
  } else {
    const result = {
      jobName: STALE_CLAIM_JOB_NAME,
      executionId,
      businessDate,
      executionTimestamp,
      status: "ALREADY_COMPLETED",
      skipped: true,
      alreadyCompleted: true,
      processedCount: 0,
      skippedCount: 0,
      remainingCount: 0,
      processedTicketIds: [],
      releasedClaimTicketIds: [],
      error: null
    };
    logEvent("info", "wita_stale_claim_cleanup_skipped", diagnosticFields(result));
    return result;
  }

  const releasedClaimTicketIds = [];
  let skippedCount = 0;
  const effectiveChunkSize = normalizeChunkSize(chunkSize);
  let cursorCreatedAt = -1;
  let cursorTicketId = "";
  const persist = async (extra = {}) => {
    const summary = {
      jobName: STALE_CLAIM_JOB_NAME,
      businessDate,
      executionId,
      executionTimestamp,
      status: "RUNNING",
      processedCount: releasedClaimTicketIds.length,
      skippedCount,
      remainingCount: null,
      processedTicketIds: [],
      releasedClaimTicketIds,
      error: null,
      ...extra
    };
    await db
      .prepare(
        `UPDATE scheduler_runs SET summary_json = ? WHERE job_name = ? AND business_date = ? AND completed_at IS NULL`
      )
      .bind(JSON.stringify(summary), STALE_CLAIM_JOB_NAME, businessDate)
      .run();
    return summary;
  };
  try {
    await persist();
    while (true) {
      const rowsRes = await db
        .prepare(
          `SELECT t.ticket_id, t.status, t.version, t.ticket_ref, t.created_at
           FROM tickets t
           WHERE t.status IN ('PENDING', 'REVISION')
             AND EXISTS (SELECT 1 FROM ticket_claims tc WHERE tc.ticket_id = t.ticket_id AND tc.state = 'ACTIVE')
             AND (t.created_at > ? OR (t.created_at = ? AND t.ticket_id > ?))
           ORDER BY t.created_at ASC, t.ticket_id ASC
           LIMIT ?`
        )
        .bind(cursorCreatedAt, cursorCreatedAt, cursorTicketId, effectiveChunkSize)
        .all();
      const rows = rowsRes.results ?? [];
      if (rows.length === 0) break;
      for (const ticket of rows) {
        const outcome = await releaseStaleClaim(db, ticket, { businessDate, now: executionTimestamp });
        cursorCreatedAt = ticket.created_at;
        cursorTicketId = ticket.ticket_id;
        if (outcome === "PROCESSED") releasedClaimTicketIds.push(ticket.ticket_id);
        else skippedCount += 1;
        await persist();
      }
    }
    const remaining = await db
      .prepare(
        `SELECT COUNT(*) AS total FROM tickets t
         WHERE t.status IN ('PENDING', 'REVISION')
           AND EXISTS (SELECT 1 FROM ticket_claims tc WHERE tc.ticket_id = t.ticket_id AND tc.state = 'ACTIVE')`
      )
      .first();
    const remainingCount = Number(remaining?.total ?? 0);
    if (remainingCount !== 0) {
      const summary = await persist({
        status: "PARTIAL",
        remainingCount,
        error: "REMAINING_CANDIDATES_NOT_PROGRESSING"
      });
      logEvent("error", "wita_stale_claim_cleanup_partial", diagnosticFields(summary));
      return { ...summary, skipped: false, completed: false };
    }
    const finalSummary = await persist({ status: "COMPLETED", remainingCount: 0 });
    await db
      .prepare(
        `UPDATE scheduler_runs SET completed_at = ?, summary_json = ? WHERE job_name = ? AND business_date = ?`
      )
      .bind(executionTimestamp, JSON.stringify(finalSummary), STALE_CLAIM_JOB_NAME, businessDate)
      .run();
    logEvent("info", "wita_stale_claim_cleanup_completed", diagnosticFields(finalSummary));
    return {
      ...finalSummary,
      skipped: false,
      alreadyCompleted: false,
      completed: true,
      processedCount: releasedClaimTicketIds.length,
      skippedCount,
      remainingCount: 0,
      error: null
    };
  } catch (err) {
    const error = sanitizeError(err);
    try {
      await persist({ status: "FAILED", error });
    } catch {
      // Preserve original error.
    }
    logEvent("error", "wita_stale_claim_cleanup_failed", diagnosticFields({
      jobName: STALE_CLAIM_JOB_NAME,
      executionId,
      businessDate,
      executionTimestamp,
      status: "FAILED",
      processedCount: releasedClaimTicketIds.length,
      skippedCount,
      remainingCount: null,
      error
    }));
    throw err;
  }
}

const ELIGIBLE_MANDATORY_WHERE = `
  (
    (
      t.status = 'IN_PROGRESS'
      AND (
        EXISTS (SELECT 1 FROM ticket_claims tc WHERE tc.ticket_id = t.ticket_id AND tc.state = 'ACTIVE')
        OR EXISTS (SELECT 1 FROM ticket_executions te WHERE te.ticket_id = t.ticket_id AND te.ended_at IS NULL)
      )
    )
    OR (
      t.status = 'QUEUED'
      AND EXISTS (SELECT 1 FROM ticket_claims tc WHERE tc.ticket_id = t.ticket_id AND tc.state = 'ACTIVE')
    )
  )
`;

async function countMandatoryCandidates(db) {
  const row = await db
    .prepare(`SELECT COUNT(*) AS total FROM tickets t WHERE ${ELIGIBLE_MANDATORY_WHERE}`)
    .first();
  return Number(row?.total ?? 0);
}

async function transitionTicketToPending(db, ticket, { businessDate, now }) {
  const commandId = `sys-wita-${businessDate}-pending-${ticket.ticket_id}`;
  const existingReceipt = await db
    .prepare(`SELECT command_id FROM command_receipts WHERE command_id = ?`)
    .bind(commandId)
    .first();
  if (existingReceipt) return "SKIPPED";

  const commandType = "SYSTEM_AUTO_PENDING_DAY_BOUNDARY";
  const nextVersion = ticket.version + 1;
  const payloadHash = await computeCommandHash({
    commandType,
    ticketId: ticket.ticket_id,
    expectedVersion: ticket.version,
    payload: { businessDate, priorStatus: ticket.status }
  });
  const responseBody = {
    ok: true,
    commandId,
    outcome: "ACCEPTED",
    entity: { id: ticket.ticket_id, version: nextVersion, status: "PENDING" }
  };
  const eventId = generateId("evt");
  const auditId = generateId("aud");
  const reasonCode = AUTO_PENDING_DAY_BOUNDARY_REASON;
  const metadata = {
    businessDate,
    priorStatus: ticket.status,
    reason: AUTO_PENDING_DAY_BOUNDARY_REASON
  };

  // QUEUED requires an active claim. IN_PROGRESS can be claimed or started (active execution).
  const eligibilityGuard = ticket.status === "IN_PROGRESS"
    ? `(EXISTS (SELECT 1 FROM ticket_claims WHERE ticket_id = ? AND state = 'ACTIVE')
        OR EXISTS (SELECT 1 FROM ticket_executions WHERE ticket_id = ? AND ended_at IS NULL))`
    : `EXISTS (SELECT 1 FROM ticket_claims WHERE ticket_id = ? AND state = 'ACTIVE')`;
  const guardBindings = ticket.status === "IN_PROGRESS"
    ? [ticket.ticket_id, ticket.ticket_id]
    : [ticket.ticket_id];

  const statements = [
    db
      .prepare(
        `UPDATE tickets
         SET status = 'PENDING', pending_reason_code = ?, version = version + 1, updated_at = ?
         WHERE ticket_id = ? AND version = ? AND status = ?
           AND ${eligibilityGuard}`
      )
      .bind(reasonCode, now, ticket.ticket_id, ticket.version, ticket.status, ...guardBindings),
    db
      .prepare(
        `UPDATE ticket_executions
         SET ended_at = ?, end_reason_code = ?, version = version + 1
         WHERE ticket_id = ? AND ended_at IS NULL
           AND EXISTS (SELECT 1 FROM tickets WHERE ticket_id = ? AND version = ?)`
      )
      .bind(now, reasonCode, ticket.ticket_id, ticket.ticket_id, nextVersion),
    db
      .prepare(
        `UPDATE ticket_claims
         SET state = 'RELEASED', ended_at = ?, end_reason_code = ?, version = version + 1
         WHERE ticket_id = ? AND state = 'ACTIVE'
           AND EXISTS (SELECT 1 FROM tickets WHERE ticket_id = ? AND version = ?)`
      )
      .bind(now, reasonCode, ticket.ticket_id, ticket.ticket_id, nextVersion),
    db
      .prepare(
        `INSERT INTO ticket_events (
           ticket_event_id, ticket_id, event_type, actor_user_id, actor_role,
           occurred_at, prior_status, new_status, ticket_version, command_id, reason_code, metadata_json
         )
         SELECT ?, ?, 'AUTO_PENDING_DAY_BOUNDARY', 'SYSTEM', 'SYSTEM', ?, ?, 'PENDING', ?, ?, ?, ?
         WHERE EXISTS (SELECT 1 FROM tickets WHERE ticket_id = ? AND version = ?)`
      )
      .bind(
        eventId,
        ticket.ticket_id,
        now,
        ticket.status,
        nextVersion,
        commandId,
        reasonCode,
        JSON.stringify(metadata),
        ticket.ticket_id,
        nextVersion
      ),
    db
      .prepare(
        `INSERT INTO audit_events (
           audit_event_id, actor_user_id, actor_role, action_code,
           entity_type, entity_id, prior_version, new_version,
           reason_text, correlation_id, source, metadata_json, occurred_at
         )
         SELECT ?, 'SYSTEM', 'SYSTEM', 'TICKET_AUTO_PENDING_DAY_BOUNDARY', 'TICKET', ?, ?, ?, ?, NULL, 'SYSTEM_SCHEDULER', ?, ?
         WHERE EXISTS (SELECT 1 FROM tickets WHERE ticket_id = ? AND version = ?)`
      )
      .bind(
        auditId,
        ticket.ticket_id,
        ticket.version,
        nextVersion,
        AUTO_PENDING_DAY_BOUNDARY_REASON,
        JSON.stringify({ ...metadata, ticketRef: ticket.ticket_ref }),
        now,
        ticket.ticket_id,
        nextVersion
      ),
    gatedReceiptStatement(db, {
      commandId,
      actor: SYSTEM_ACTOR,
      commandType,
      ticketId: ticket.ticket_id,
      payloadHash,
      resultStatus: 200,
      resultBody: responseBody,
      now,
      nextVersion
    })
  ];

  try {
    const results = await db.batch(statements);
    const changes = results?.[0]?.meta?.changes;
    return changes === 1 ? "PROCESSED" : "SKIPPED";
  } catch (err) {
    const msg = String(err?.message ?? "");
    if (msg.includes("UNIQUE constraint failed") && msg.includes("command_receipts.command_id")) {
      return "SKIPPED";
    }
    throw err;
  }
}

async function releaseStaleClaim(db, ticket, { businessDate, now }) {
  const commandId = `sys-wita-${businessDate}-release-${ticket.ticket_id}`;
  const existingReceipt = await db
    .prepare(`SELECT command_id FROM command_receipts WHERE command_id = ?`)
    .bind(commandId)
    .first();
  if (existingReceipt) return "SKIPPED";

  const commandType = "SYSTEM_AUTO_RELEASE_CLAIM";
  const nextVersion = ticket.version + 1;
  const payloadHash = await computeCommandHash({
    commandType,
    ticketId: ticket.ticket_id,
    expectedVersion: ticket.version,
    payload: { businessDate, priorStatus: ticket.status }
  });
  const responseBody = {
    ok: true,
    commandId,
    outcome: "ACCEPTED",
    entity: { id: ticket.ticket_id, version: nextVersion, status: ticket.status }
  };
  const reasonCode = AUTO_PENDING_DAY_BOUNDARY_REASON;
  const metadata = {
    businessDate,
    priorStatus: ticket.status,
    reason: AUTO_PENDING_DAY_BOUNDARY_REASON
  };
  const statements = [
    db
      .prepare(
        `UPDATE tickets
         SET version = version + 1, updated_at = ?
         WHERE ticket_id = ? AND version = ? AND status = ?
           AND EXISTS (SELECT 1 FROM ticket_claims WHERE ticket_id = ? AND state = 'ACTIVE')`
      )
      .bind(now, ticket.ticket_id, ticket.version, ticket.status, ticket.ticket_id),
    db
      .prepare(
        `UPDATE ticket_claims
         SET state = 'RELEASED', ended_at = ?, end_reason_code = ?, version = version + 1
         WHERE ticket_id = ? AND state = 'ACTIVE'
           AND EXISTS (SELECT 1 FROM tickets WHERE ticket_id = ? AND version = ?)`
      )
      .bind(now, reasonCode, ticket.ticket_id, ticket.ticket_id, nextVersion),
    db
      .prepare(
        `INSERT INTO ticket_events (
           ticket_event_id, ticket_id, event_type, actor_user_id, actor_role,
           occurred_at, prior_status, new_status, ticket_version, command_id, reason_code, metadata_json
         )
         SELECT ?, ?, 'AUTO_CLAIM_RELEASED', 'SYSTEM', 'SYSTEM', ?, ?, ?, ?, ?, ?, ?
         WHERE EXISTS (SELECT 1 FROM tickets WHERE ticket_id = ? AND version = ?)`
      )
      .bind(
        generateId("evt"),
        ticket.ticket_id,
        now,
        ticket.status,
        ticket.status,
        nextVersion,
        commandId,
        reasonCode,
        JSON.stringify(metadata),
        ticket.ticket_id,
        nextVersion
      ),
    db
      .prepare(
        `INSERT INTO audit_events (
           audit_event_id, actor_user_id, actor_role, action_code,
           entity_type, entity_id, prior_version, new_version,
           reason_text, correlation_id, source, metadata_json, occurred_at
         )
         SELECT ?, 'SYSTEM', 'SYSTEM', 'TICKET_CLAIM_AUTO_RELEASED', 'TICKET', ?, ?, ?, ?, NULL, 'SYSTEM_SCHEDULER', ?, ?
         WHERE EXISTS (SELECT 1 FROM tickets WHERE ticket_id = ? AND version = ?)`
      )
      .bind(
        generateId("aud"),
        ticket.ticket_id,
        ticket.version,
        nextVersion,
        AUTO_PENDING_DAY_BOUNDARY_REASON,
        JSON.stringify({ ...metadata, ticketRef: ticket.ticket_ref }),
        now,
        ticket.ticket_id,
        nextVersion
      ),
    gatedReceiptStatement(db, {
      commandId,
      actor: SYSTEM_ACTOR,
      commandType,
      ticketId: ticket.ticket_id,
      payloadHash,
      resultStatus: 200,
      resultBody: responseBody,
      now,
      nextVersion
    })
  ];
  try {
    const results = await db.batch(statements);
    const changes = results?.[0]?.meta?.changes;
    return changes === 1 ? "PROCESSED" : "SKIPPED";
  } catch (err) {
    const msg = String(err?.message ?? "");
    if (msg.includes("UNIQUE constraint failed") && msg.includes("command_receipts.command_id")) {
      return "SKIPPED";
    }
    throw err;
  }
}

function normalizeChunkSize(value) {
  const numeric = Number(value);
  if (!Number.isInteger(numeric) || numeric < 1) return DEFAULT_CHUNK_SIZE;
  return Math.min(numeric, 500);
}

function parseSummary(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function sanitizeError(err) {
  const message = String(err?.message ?? err ?? "Unknown error");
  return message.length > MAX_ERROR_LENGTH ? `${message.slice(0, MAX_ERROR_LENGTH)}…` : message;
}

function diagnosticFields(summary) {
  return {
    jobName: summary.jobName,
    executionId: summary.executionId,
    businessDate: summary.businessDate ?? null,
    executionTimestamp: summary.executionTimestamp ?? null,
    status: summary.status,
    processedCount: summary.processedCount ?? 0,
    skippedCount: summary.skippedCount ?? 0,
    remainingCount: summary.remainingCount ?? null,
    reason: summary.reason ?? null,
    guardReason: summary.guardReason ?? null,
    error: summary.error ?? null
  };
}

function buildResult(base, extra) {
  return { ...base, ...extra };
}

export { JOB_NAME as WITA_BOUNDARY_JOB_NAME, STALE_CLAIM_JOB_NAME };
