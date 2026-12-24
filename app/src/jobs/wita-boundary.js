import {
  AUTO_PENDING_DAY_BOUNDARY_REASON
} from "../lib/ticket-constants.js";
import { computeCommandHash, gatedReceiptStatement } from "../lib/commands.js";
import { generateId } from "../lib/ids.js";
import { getWitaBusinessDate } from "../lib/wita.js";

const JOB_NAME = "WITA_DAY_BOUNDARY_PENDING";
const SYSTEM_ACTOR = Object.freeze({
  userId: "SYSTEM",
  role: "SYSTEM",
  displayName: "SYSTEM",
  status: "ACTIVE",
  authSource: "SYSTEM_SCHEDULER"
});

/**
 * Processes the 00:00 Asia/Makassar (WITA) calendar-date boundary transition.
 *
 * Canonical rules (State Machine v2.0 section 5 / Binding Addendum):
 *   - IN_PROGRESS with active execution/claim -> PENDING, end execution, release claim.
 *   - QUEUED with an active claim but not started -> PENDING, release claim.
 *   - AWAITING_VERIFICATION, CLOSED, CANCELLED, PENDING without claim, REVISION without claim: unchanged.
 *
 * Extension for claim consistency (no hidden reservation):
 *   - PENDING/REVISION with an active unstarted claim: release the claim, leave status unchanged.
 *
 * The function is idempotent per WITA business date:
 *   - scheduler_runs prevents a second complete run on the same business date.
 *   - each Ticket uses a deterministic command receipt keyed by businessDate + ticketId.
 *
 * This module is invoked by the Worker `scheduled` export when a scheduler trigger is configured.
 * No Cloudflare scheduled trigger is deployed by this task.
 */
export async function runWitaBoundaryPending(db, { now = Date.now(), businessDate = null } = {}) {
  const effectiveBusinessDate = businessDate ?? getWitaBusinessDate(now);
  const existingRun = await db
    .prepare(`SELECT * FROM scheduler_runs WHERE job_name = ? AND business_date = ?`)
    .bind(JOB_NAME, effectiveBusinessDate)
    .first();

  if (existingRun && existingRun.completed_at) {
    return {
      jobName: JOB_NAME,
      businessDate: effectiveBusinessDate,
      skipped: true,
      alreadyCompleted: true,
      processedTicketIds: [],
      releasedClaimTicketIds: []
    };
  }

  if (!existingRun) {
    await db
      .prepare(
        `INSERT OR IGNORE INTO scheduler_runs (job_name, business_date, started_at, completed_at, summary_json)
         VALUES (?, ?, ?, NULL, NULL)`
      )
      .bind(JOB_NAME, effectiveBusinessDate, now)
      .run();
  }

  const candidatesRes = await db
    .prepare(
      `SELECT t.ticket_id, t.status, t.version, t.ticket_ref
       FROM tickets t
       WHERE
         (
           t.status = 'IN_PROGRESS'
           AND EXISTS (SELECT 1 FROM ticket_claims WHERE ticket_id = t.ticket_id AND state = 'ACTIVE')
         )
         OR (
           t.status = 'QUEUED'
           AND EXISTS (SELECT 1 FROM ticket_claims WHERE ticket_id = t.ticket_id AND state = 'ACTIVE')
         )
         OR (
           t.status IN ('PENDING', 'REVISION')
           AND EXISTS (SELECT 1 FROM ticket_claims WHERE ticket_id = t.ticket_id AND state = 'ACTIVE')
         )
       ORDER BY t.created_at ASC, t.ticket_id ASC
       LIMIT 500`
    )
    .all();
  const candidates = candidatesRes.results ?? [];

  const processedTicketIds = [];
  const releasedClaimTicketIds = [];

  for (const ticket of candidates) {
    const transitionsToPending = ticket.status === "IN_PROGRESS" || ticket.status === "QUEUED";
    const commandType = transitionsToPending ? "SYSTEM_AUTO_PENDING_DAY_BOUNDARY" : "SYSTEM_AUTO_RELEASE_CLAIM";
    const commandId = `sys-wita-${effectiveBusinessDate}-${transitionsToPending ? "pending" : "release"}-${ticket.ticket_id}`;

    const receipt = await db
      .prepare(`SELECT command_id FROM command_receipts WHERE command_id = ?`)
      .bind(commandId)
      .first();
    if (receipt) continue;

    const nextVersion = ticket.version + 1;
    const newStatus = transitionsToPending ? "PENDING" : ticket.status;
    const payloadHash = await computeCommandHash({
      commandType,
      ticketId: ticket.ticket_id,
      expectedVersion: ticket.version,
      payload: { businessDate: effectiveBusinessDate, priorStatus: ticket.status }
    });

    const responseBody = {
      ok: true,
      commandId,
      outcome: "ACCEPTED",
      entity: { id: ticket.ticket_id, version: nextVersion, status: newStatus }
    };

    const eventId = generateId("evt");
    const auditId = generateId("aud");
    const eventType = transitionsToPending ? "AUTO_PENDING_DAY_BOUNDARY" : "AUTO_CLAIM_RELEASED";
    const auditCode = transitionsToPending
      ? "TICKET_AUTO_PENDING_DAY_BOUNDARY"
      : "TICKET_CLAIM_AUTO_RELEASED";
    const reasonCode = AUTO_PENDING_DAY_BOUNDARY_REASON;
    const metadata = {
      businessDate: effectiveBusinessDate,
      priorStatus: ticket.status,
      reason: AUTO_PENDING_DAY_BOUNDARY_REASON
    };

    const updateStmt = transitionsToPending
      ? db
          .prepare(
            `UPDATE tickets
             SET status = 'PENDING', pending_reason_code = ?, version = version + 1, updated_at = ?
             WHERE ticket_id = ? AND version = ? AND status = ?
               AND EXISTS (SELECT 1 FROM ticket_claims WHERE ticket_id = ? AND state = 'ACTIVE')`
          )
          .bind(AUTO_PENDING_DAY_BOUNDARY_REASON, now, ticket.ticket_id, ticket.version, ticket.status, ticket.ticket_id)
      : db
          .prepare(
            `UPDATE tickets
             SET version = version + 1, updated_at = ?
             WHERE ticket_id = ? AND version = ? AND status = ?
               AND EXISTS (SELECT 1 FROM ticket_claims WHERE ticket_id = ? AND state = 'ACTIVE')`
          )
          .bind(now, ticket.ticket_id, ticket.version, ticket.status, ticket.ticket_id);

    const statements = [
      updateStmt,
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
           SELECT ?, ?, ?, 'SYSTEM', 'SYSTEM', ?, ?, ?, ?, ?, ?, ?
           WHERE EXISTS (SELECT 1 FROM tickets WHERE ticket_id = ? AND version = ?)`
        )
        .bind(
          eventId,
          ticket.ticket_id,
          eventType,
          now,
          ticket.status,
          newStatus,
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
           SELECT ?, 'SYSTEM', 'SYSTEM', ?, 'TICKET', ?, ?, ?, ?, NULL, 'SYSTEM_SCHEDULER', ?, ?
           WHERE EXISTS (SELECT 1 FROM tickets WHERE ticket_id = ? AND version = ?)`
        )
        .bind(
          auditId,
          auditCode,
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
      if (changes === 1) {
        if (transitionsToPending) processedTicketIds.push(ticket.ticket_id);
        else releasedClaimTicketIds.push(ticket.ticket_id);
      }
    } catch (err) {
      const msg = String(err?.message ?? "");
      if (msg.includes("UNIQUE constraint failed") && msg.includes("command_receipts.command_id")) {
        continue;
      }
      throw err;
    }
  }

  const summary = {
    jobName: JOB_NAME,
    businessDate: effectiveBusinessDate,
    skipped: false,
    processedTicketIds,
    releasedClaimTicketIds
  };

  await db
    .prepare(
      `UPDATE scheduler_runs
       SET completed_at = ?, summary_json = ?
       WHERE job_name = ? AND business_date = ?`
    )
    .bind(now, JSON.stringify(summary), JOB_NAME, effectiveBusinessDate)
    .run();

  return summary;
}
