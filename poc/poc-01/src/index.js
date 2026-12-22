import {
  claimGroup, startWork, allocateTicket, createGroupWithFirstTicket, cancelGroup,
  registerIdentity, closeIdentityAndDeactivate, completeTicket, injectAtomicFailure
} from "./operations.js";

function json(data, status = 200) {
  return Response.json(data, { status });
}
const newId = (prefix) => prefix + "-" + crypto.randomUUID();

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      return json({ ok: true, poc: "POC-01", database: "D1" });
    }
    if (request.method !== "POST") return json({ error: "METHOD_NOT_ALLOWED" }, 405);
    if (!env.POC_SECRET || request.headers.get("x-poc-secret") !== env.POC_SECRET) {
      return json({ error: "UNAUTHORIZED_POC_RUNNER" }, 401);
    }
    let body;
    try { body = await request.json(); }
    catch { return json({ error: "INVALID_JSON" }, 400); }

    try {
      const path = url.pathname;
      if (path === "/poc/group/claim") return json(await claimGroup(env.DB, body), 201);
      if (path === "/poc/ticket/start") return json(await startWork(env.DB, body), 201);
      if (path === "/poc/group/cancel") {
        await cancelGroup(env.DB, body);
        return json({ ok: true });
      }
      if (path === "/poc/group/allocate") {
        return json(await createGroupWithFirstTicket(env.DB, {
          groupId: body.groupId, ticketId: body.firstTicketId
        }), 201);
      }
      if (path === "/poc/ticket/allocate") return json(await allocateTicket(env.DB, body), 201);
      if (path === "/poc/ticket/resolve-provisional") {
        const result = await env.DB.prepare(`
          UPDATE tickets
          SET provisional_customer_input = ?, resolved_customer_id = ?, resolved_location_id = ?
          WHERE ticket_id = ?
        `).bind(body.provisionalInput, body.customerId, body.locationId, body.ticketId).run();
        return json({ changes: result.meta?.changes ?? 0 });
      }
      if (path === "/poc/inspect/ticket") {
        const result = await env.DB.prepare(
          "SELECT ticket_id, ticket_number, provisional_customer_input, resolved_customer_id, resolved_location_id FROM tickets WHERE ticket_id = ?"
        ).bind(body.ticketId).first();
        return json(result);
      }
      if (path === "/poc/device/register") return json(await registerIdentity(env.DB, body), 201);
      if (path === "/poc/device/close") {
        await closeIdentityAndDeactivate(env.DB, body);
        return json({ ok: true });
      }
      if (path === "/poc/ticket/complete") {
        const result = await completeTicket(env.DB, body);
        return json({ changes: result.meta?.changes ?? 0 });
      }
      if (path === "/poc/group/fail-atomic") {
        try {
          await injectAtomicFailure(env.DB, body.groupId);
        } catch {
          // The intentional SQL failure is expected; HTTP 409 lets the remote
          // runner distinguish a verified rollback path from an unexpected error.
          return json({ error: "INJECTED_BATCH_FAILURE" }, 409);
        }
        return json({ error: "FAILURE_INJECTION_DID_NOT_FAIL" }, 500);
      }
      if (path === "/poc/seed/group") {
        const ticketCount = Math.max(1, Math.min(10, Number(body.ticketCount) || 1));
        const groupId = newId("group");
        const first = await createGroupWithFirstTicket(env.DB, {
          groupId, ticketId: newId("ticket")
        });
        const tickets = [first.ticket];
        for (let i = 1; i < ticketCount; i++) {
          tickets.push(await allocateTicket(env.DB, {
            ticketId: newId("ticket"), groupId
          }));
        }
        return json({ groupId, group: first.group, tickets }, 201);
      }
      if (path === "/poc/seed/status") {
        const result = await env.DB.prepare(
          "UPDATE tickets SET status = ? WHERE ticket_id = ?"
        ).bind(body.status, body.ticketId).run();
        return json({ changes: result.meta?.changes ?? 0 });
      }
      if (path === "/poc/inspect/group") {
        const group = await env.DB.prepare(
          "SELECT * FROM ticket_groups WHERE ticket_group_id = ?"
        ).bind(body.groupId).first();
        const tickets = await env.DB.prepare(
          "SELECT ticket_id, ticket_number, status FROM tickets WHERE ticket_group_id = ? ORDER BY ticket_id"
        ).bind(body.groupId).all();
        const claims = await env.DB.prepare(
          "SELECT claim_id, actor_id FROM group_claims WHERE ticket_group_id = ? AND released_at IS NULL"
        ).bind(body.groupId).all();
        const locks = await env.DB.prepare(
          "SELECT pl.ticket_id, pl.actor_id FROM processor_locks pl JOIN tickets t ON t.ticket_id = pl.ticket_id WHERE t.ticket_group_id = ? AND pl.released_at IS NULL"
        ).bind(body.groupId).all();
        const claimTicketCount = await env.DB.prepare(
          "SELECT COUNT(*) AS n FROM group_claim_tickets gct JOIN tickets t ON t.ticket_id = gct.ticket_id WHERE t.ticket_group_id = ? AND gct.released_at IS NULL"
        ).bind(body.groupId).first();
        return json({ group, tickets: tickets.results, claims: claims.results, locks: locks.results, claimTicketCount: claimTicketCount.n });
      }
      if (path === "/poc/inspect/sequences") {
        const result = await env.DB.prepare(
          "SELECT sequence_name, next_value FROM reference_sequences ORDER BY sequence_name"
        ).all();
        return json(result.results);
      }
      return json({ error: "NOT_FOUND" }, 404);
    } catch (error) {
      const message = String(error.message || "");
      const overloaded = /overload|too many|temporarily unavailable|timeout/i.test(message);
      const constraintConflict = /UNIQUE constraint failed|FOREIGN KEY constraint failed|CHECK constraint failed|NOT NULL constraint failed/i.test(message);
      const status = overloaded ? 503 :
        error.code === "INVALID_INPUT" ? 400 :
        (error.code === "CONFLICT" || constraintConflict) ? 409 : 500;
      return json(
        { error: error.code || (constraintConflict ? "DATABASE_CONSTRAINT_CONFLICT" : "POC_OPERATION_FAILED"), message },
        status
      );
    }
  }
};
