import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { createGroupWithFirstTicket, allocateTicket } from "../src/operations.js";

const db = env.DB;
const id = (prefix) => prefix + "-" + crypto.randomUUID();

const groupClaimEligibilitySql = `
  INSERT INTO group_claims(claim_id, ticket_group_id, actor_id)
  SELECT ?, tg.ticket_group_id, ?
  FROM ticket_groups tg
  WHERE tg.ticket_group_id = ?
    AND tg.lifecycle_state = 'ACTIVE'
    AND EXISTS (
      SELECT 1 FROM tickets t
      WHERE t.ticket_group_id = tg.ticket_group_id
    )
    AND NOT EXISTS (
      SELECT 1 FROM tickets t
      WHERE t.ticket_group_id = tg.ticket_group_id
        AND t.status NOT IN ('QUEUED','PENDING')
    )
    AND NOT EXISTS (
      SELECT 1 FROM processor_locks pl
      JOIN tickets t ON t.ticket_id = pl.ticket_id
      WHERE t.ticket_group_id = tg.ticket_group_id
        AND pl.released_at IS NULL
    )
    AND NOT EXISTS (
      SELECT 1 FROM group_claims gc
      WHERE gc.ticket_group_id = tg.ticket_group_id
        AND gc.released_at IS NULL
    )
`;

async function measureEligibility(groupId) {
  const claimId = id("benchmark-claim");
  const result = await db.prepare(groupClaimEligibilitySql)
    .bind(claimId, "benchmark-actor", groupId).run();
  const rowsRead = Number(result.meta?.rows_read ?? NaN);
  const rowsWritten = Number(result.meta?.rows_written ?? NaN);
  await db.prepare("DELETE FROM group_claims WHERE claim_id = ?").bind(claimId).run();
  return { rowsRead, rowsWritten, durationMs: result.meta?.duration ?? null };
}

describe("POC-01 hosted-like D1 query-cost simulation", () => {
  it("compares the exact Group Claim eligibility statement with index OFF vs ON", async () => {
    // Isolated synthetic dataset: 20 groups x 50 tickets = 1,000 tickets.
    for (const table of ["audit_events", "processor_locks", "group_claim_tickets", "group_claims", "tickets", "ticket_groups"]) {
      await db.prepare("DELETE FROM " + table).run();
    }
    await db.prepare("INSERT OR IGNORE INTO reference_sequences(sequence_name, next_value) VALUES ('TICKET', 1), ('GROUP', 1)").run();
    await db.prepare("UPDATE reference_sequences SET next_value = 1").run();

    const groups = [];
    for (let g = 0; g < 20; g++) {
      const groupId = id("sim-group");
      const first = await createGroupWithFirstTicket(db, {
        groupId, ticketId: id("sim-ticket")
      });
      for (let t = 1; t < 50; t++) {
        await allocateTicket(db, { ticketId: id("sim-ticket"), groupId });
      }
      groups.push({ groupId, ticketCount: 50, firstTicket: first.ticket.ticket_id });
    }
    const target = groups[0];

    await db.prepare("DROP INDEX IF EXISTS idx_tickets_group_ticket_status").run();
    const before = await measureEligibility(target.groupId);

    await db.prepare(`
      CREATE INDEX idx_tickets_group_ticket_status
      ON tickets(ticket_group_id, ticket_id, status)
    `).run();
    const after = await measureEligibility(target.groupId);

    const reductionPct = Number.isFinite(before.rowsRead) &&
      before.rowsRead > 0 && Number.isFinite(after.rowsRead)
      ? ((before.rowsRead - after.rowsRead) / before.rowsRead) * 100
      : null;

    const report = {
      simulation: "local Workers D1-compatible runtime; not Cloudflare-hosted",
      fixture: { groups: groups.length, ticketsPerGroup: 50, totalTickets: 1000 },
      statement: "exact Group Claim eligibility INSERT ... SELECT with correlated predicates",
      index: "tickets(ticket_group_id, ticket_id, status)",
      beforeIndex: before,
      afterIndex: after,
      rowsReadReductionPercent: reductionPct,
      caveat: "Local runtime metadata is comparative evidence only; Cloudflare D1 hosted Query Insights is authoritative."
    };
    console.log("HOST_SIMULATION_RESULT " + JSON.stringify(report));
    expect(Number.isFinite(before.rowsRead)).toBe(true);
    expect(Number.isFinite(after.rowsRead)).toBe(true);
    expect(after.rowsRead).toBeLessThan(before.rowsRead);
  }, 300000);
});
