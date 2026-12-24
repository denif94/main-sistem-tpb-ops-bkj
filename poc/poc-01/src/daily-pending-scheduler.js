import { getWitaDateKey, getWitaMidnightEpochMs } from "./wita-time.js";
export const AUTO_PENDING_REASON = "AUTO_PENDING_DAY_BOUNDARY";
export async function runDailyPendingTransitions(db, nowMs) {
  if (!db || !Number.isSafeInteger(nowMs) || nowMs < 0) throw new TypeError("D1 binding and valid epoch milliseconds are required");
  const businessDate = getWitaDateKey(nowMs);
  const boundaryAt = getWitaMidnightEpochMs(nowMs);
  const candidates = await db.prepare(`
    SELECT t.ticket_id,t.status,t.version FROM tickets t
    WHERE t.status IN ('QUEUED','IN_PROGRESS')
      AND EXISTS (SELECT 1 FROM ticket_claims c WHERE c.ticket_id=t.ticket_id AND c.state='ACTIVE')
      AND ((t.status='QUEUED' AND NOT EXISTS (SELECT 1 FROM ticket_executions e WHERE e.ticket_id=t.ticket_id AND e.ended_at IS NULL))
        OR (t.status='IN_PROGRESS' AND EXISTS (SELECT 1 FROM ticket_executions e WHERE e.ticket_id=t.ticket_id AND e.ended_at IS NULL)))
    ORDER BY t.ticket_id
  `).all();
  let transitioned = 0;
  for (const ticket of candidates.results || []) {
    const jobKey = "AUTO_PENDING_DAY_BOUNDARY:" + businessDate + ":" + ticket.ticket_id;
    const eventId = "evt:" + jobKey;
    const nextVersion = Number(ticket.version) + 1;
    const statements = [
      db.prepare(`INSERT OR IGNORE INTO system_job_receipts (job_key,job_type,entity_type,entity_id,executed_at,outcome)
        SELECT ?, 'AUTO_PENDING_DAY_BOUNDARY', 'TICKET', t.ticket_id, ?, 'APPLIED' FROM tickets t
        WHERE t.ticket_id=? AND t.status=? AND t.version=?
          AND EXISTS (SELECT 1 FROM ticket_claims c WHERE c.ticket_id=t.ticket_id AND c.state='ACTIVE')
          AND ((t.status='QUEUED' AND NOT EXISTS (SELECT 1 FROM ticket_executions e WHERE e.ticket_id=t.ticket_id AND e.ended_at IS NULL))
            OR (t.status='IN_PROGRESS' AND EXISTS (SELECT 1 FROM ticket_executions e WHERE e.ticket_id=t.ticket_id AND e.ended_at IS NULL)))`)
        .bind(jobKey,nowMs,ticket.ticket_id,ticket.status,ticket.version),
      db.prepare(`UPDATE tickets SET status='PENDING',pending_reason_code=?,updated_at=?,version=version+1
        WHERE ticket_id=? AND status=? AND version=? AND changes()=1`)
        .bind(AUTO_PENDING_REASON,nowMs,ticket.ticket_id,ticket.status,ticket.version),
      db.prepare(`UPDATE ticket_executions SET ended_at=?,end_reason_code=?,version=version+1
        WHERE ticket_id=? AND ended_at IS NULL AND changes()=1
          AND EXISTS (SELECT 1 FROM tickets t WHERE t.ticket_id=? AND t.status='PENDING' AND t.version=?)`)
        .bind(nowMs,AUTO_PENDING_REASON,ticket.ticket_id,ticket.ticket_id,nextVersion),
      db.prepare(`UPDATE ticket_claims SET state='RELEASED',ended_at=?,end_reason_code=?,version=version+1
        WHERE ticket_id=? AND state='ACTIVE'
          AND EXISTS (SELECT 1 FROM tickets t WHERE t.ticket_id=? AND t.status='PENDING' AND t.version=?)
          AND NOT EXISTS (SELECT 1 FROM ticket_executions e WHERE e.ticket_id=ticket_claims.ticket_id AND e.ended_at IS NULL)`)
        .bind(nowMs,AUTO_PENDING_REASON,ticket.ticket_id,ticket.ticket_id,nextVersion),
      db.prepare(`INSERT OR IGNORE INTO ticket_events (ticket_event_id,ticket_id,event_type,actor_user_id,actor_kind,occurred_at,prior_status,new_status,ticket_version,command_id,reason_code,metadata_json)
        SELECT ?,t.ticket_id,'AUTO_PENDING_DAY_BOUNDARY',NULL,'SYSTEM',?,?,'PENDING',t.version,?,?,?
        FROM tickets t WHERE t.ticket_id=? AND t.status='PENDING' AND t.version=? AND t.pending_reason_code=?
          AND NOT EXISTS (SELECT 1 FROM ticket_claims c WHERE c.ticket_id=t.ticket_id AND c.state='ACTIVE')
          AND NOT EXISTS (SELECT 1 FROM ticket_executions e WHERE e.ticket_id=t.ticket_id AND e.ended_at IS NULL)
          AND EXISTS (SELECT 1 FROM system_job_receipts r WHERE r.job_key=?)`)
        .bind(eventId,nowMs,ticket.status,jobKey,AUTO_PENDING_REASON,JSON.stringify({businessTimezone:"Asia/Makassar",businessDate,boundaryAt}),ticket.ticket_id,nextVersion,AUTO_PENDING_REASON,jobKey)
    ];
    const results = await db.batch(statements);
    transitioned += Number(results[1]?.meta?.changes ?? 0);
  }
  return { businessTimezone:"Asia/Makassar",businessDate,boundaryAt,eligible:candidates.results?.length ?? 0,transitioned };
}