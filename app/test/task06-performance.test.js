import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { WORK_STAGE_DEFINITIONS } from "../src/lib/evidence-constants.js";
import {
  USERS,
  apiRequest,
  claim,
  commandBody,
  createCustomerWithLocation,
  createOperationalTicket,
  getTicket,
  start,
  uploadEvidence
} from "./ticket-helpers.js";

function devEnv() {
  return { ...env, ENVIRONMENT: "development", ALLOW_DEV_AUTH_ADAPTER: "true" };
}

async function timed(fn) {
  const startMs = performance.now();
  const result = await fn();
  return { result, ms: Number((performance.now() - startMs).toFixed(2)) };
}

describe("Task 06 Performance Baseline (local synthetic data)", () => {
  it("measures queue, search, pagination, batch detail, evidence upload, multi-op sync, query plans and frontend entry", async () => {
    const runtimeEnv = devEnv();
    const { customer, location } = await createCustomerWithLocation("PERF");
    const ticketIds = [];
    for (let i = 0; i < 30; i += 1) {
      const created = await createOperationalTicket(USERS.tech1, { summary: `Synthetic perf queue ticket ${i}` }, { customer, location });
      ticketIds.push(created.ticketId);
    }

    const batchCreate = await apiRequest("/api/v1/mobilization-batches", {
      method: "POST",
      actor: USERS.superuser,
      runtimeEnv,
      body: commandBody({
        customerId: customer.customerId,
        workLocationId: location.workLocationId,
        ticketIds: ticketIds.slice(0, 20)
      })
    });
    expect(batchCreate.status).toBe(201);
    const batchId = batchCreate.data.entity.id;

    // Synthetic closed history rows (150) for large history and search measurements.
    const now = Date.now();
    for (let i = 0; i < 150; i += 1) {
      const ts = now - (150 - i) * 1000;
      await env.DB.prepare(
        `INSERT INTO tickets (
           ticket_id, ticket_ref, ticket_kind, ticket_type, customer_id, work_location_id, vehicle_id,
           priority, summary, status, created_by, verifier_user_id,
           verified_at, verified_by, closed_at, closed_by, version, created_at, updated_at
         ) VALUES (?, ?, 'OPERATIONAL', 'INSTALLATION', ?, ?, ?, 'NORMAL', ?, 'CLOSED', 'perf-tech', 'perf-supervisor', ?, 'perf-supervisor', ?, 'perf-supervisor', 1, ?, ?)`
      )
        .bind(
          `tkt-perf-hist-${i}`,
          `TPB-TKT-2026-8${String(i).padStart(5, "0")}`,
          customer.customerId,
          location.workLocationId,
          `SYN-HIST-${i}`,
          `Synthetic perf Historical closed ticket ${i}`,
          ts,
          ts,
          ts,
          ts
        )
        .run();
    }

    const queue = await timed(() =>
      apiRequest("/api/v1/tickets", { actor: USERS.superuser, runtimeEnv })
    );
    expect(queue.result.status).toBe(200);
    expect(queue.result.data.items.length).toBeGreaterThanOrEqual(10);

    const historyLarge = await timed(() =>
      apiRequest("/api/v1/tickets/history?status=CLOSED&limit=50&offset=0", { actor: USERS.superuser, runtimeEnv })
    );
    expect(historyLarge.result.status).toBe(200);
    expect(historyLarge.result.data.items.length).toBe(50);

    const historySearch = await timed(() =>
      apiRequest(
        `/api/v1/tickets/history?status=CLOSED&customerId=${encodeURIComponent(customer.customerId)}&q=Historical&limit=20&offset=0`,
        { actor: USERS.superuser, runtimeEnv }
      )
    );
    expect(historySearch.result.status).toBe(200);
    expect(historySearch.result.data.items.length).toBe(20);

    const pagination = await timed(() =>
      apiRequest("/api/v1/tickets/history?status=CLOSED&limit=20&offset=100", { actor: USERS.superuser, runtimeEnv })
    );
    expect(pagination.result.status).toBe(200);
    expect(pagination.result.data.items.length).toBeGreaterThanOrEqual(20);

    const batchDetail = await timed(() =>
      apiRequest(`/api/v1/mobilization-batches/${batchId}`, { actor: USERS.superuser, runtimeEnv })
    );
    expect(batchDetail.result.status).toBe(200);

    // Prepare 10 started tickets with one verified evidence object each for multi-op sync measurement.
    const stage = WORK_STAGE_DEFINITIONS[0];
    const syncCommands = [];
    for (let i = 0; i < 10; i += 1) {
      const ticketId = ticketIds[i];
      let detail = await getTicket(ticketId, USERS.tech1);
      expect((await claim(ticketId, USERS.tech1)).status).toBe(200);
      detail = await getTicket(ticketId, USERS.tech1);
      expect((await start(ticketId, USERS.tech1)).status).toBe(200);
      detail = await getTicket(ticketId, USERS.tech1);
      const uploaded = await uploadEvidence({
        ticketId,
        actor: USERS.tech1,
        runtimeEnv,
        workflowStage: stage.code,
        category: stage.categories[0],
        mediaType: "image/jpeg"
      });
      syncCommands.push({
        commandId: crypto.randomUUID(),
        schemaVersion: 1,
        ticketId,
        expectedVersion: detail.version,
        commandType: "COMPLETE_WORK_STAGE",
        payload: {
          stageCode: stage.code,
          outcomeCode: stage.outcomeCode,
          checklist: Object.fromEntries(stage.checklist.map((item) => [item.key, true])),
          evidenceAttachmentIds: [uploaded.attachmentId]
        }
      });
    }

    const evidenceUpload = await timed(async () => {
      const probeId = ticketIds[10];
      await claim(probeId, USERS.tech1);
      await start(probeId, USERS.tech1);
      return uploadEvidence({
        ticketId: probeId,
        actor: USERS.tech1,
        runtimeEnv,
        workflowStage: WORK_STAGE_DEFINITIONS[1].code,
        category: WORK_STAGE_DEFINITIONS[1].categories[0],
        mediaType: "image/jpeg"
      });
    });

    const multiSync = await timed(() =>
      apiRequest("/api/v1/sync/commands", {
        method: "POST",
        actor: USERS.tech1,
        runtimeEnv,
        body: { commands: syncCommands }
      })
    );
    expect(multiSync.result.status).toBe(200);
    expect(multiSync.result.data.results).toHaveLength(10);
    for (const result of multiSync.result.data.results) {
      expect(result.outcome).toBe("ACCEPTED");
    }

    // Representative indexed query plans (verify indexes are usable for common access paths).
    const queuePlan = await env.DB.prepare(
      "EXPLAIN QUERY PLAN SELECT ticket_id FROM tickets WHERE customer_id = ? ORDER BY created_at ASC LIMIT 20"
    )
      .bind(customer.customerId)
      .all();
    const attachmentPlan = await env.DB.prepare(
      "EXPLAIN QUERY PLAN SELECT attachment_id FROM attachments WHERE ticket_id = ? AND upload_state = 'VERIFIED'"
    )
      .bind(ticketIds[0])
      .all();
    const planText = JSON.stringify([queuePlan.results, attachmentPlan.results]);

    const frontendEntry = await timed(() =>
      apiRequest("/", { headers: { Accept: "text/html" }, runtimeEnv })
    );

    const measurements = {
      environment: "local Vitest Workers runtime (D1/R2 local emulation), Node " + (globalThis.process?.version ?? "workerd"),
      syntheticData: {
        queuedTickets: 30,
        closedHistoryTicketsInserted: 150,
        batchMembers: 20,
        syncCommandsInOneRequest: 10,
        evidenceObjects: 12
      },
      method: "Server-side performance.now() around one API request each after synthetic data setup; includes JSON parsing/payload serialization inside local worker call. Not a production or mobile measurement.",
      resultsMs: {
        queueLoad: queue.ms,
        historyLargeLimit50: historyLarge.ms,
        historySearchAndFilter: historySearch.ms,
        historyPaginationOffset100: pagination.ms,
        batchDetail20Members: batchDetail.ms,
        evidenceUploadIntentPutConfirm: evidenceUpload.ms,
        sync10Commands: multiSync.ms,
        frontendEntryFetch: frontendEntry.ms
      },
      responseSizes: {
        queueItems: queue.result.data.items.length,
        historyLargeItems: historyLarge.result.data.items.length,
        historySearchItems: historySearch.result.data.items.length,
        paginationItems: pagination.result.data.items.length,
        syncResults: multiSync.result.data.results.length,
        frontendEntryBytes: frontendEntry.result.text?.length ?? 0
      },
      queryPlans: {
        ticketQueueByCustomerPlan: queuePlan.results,
        attachmentByTicketPlan: attachmentPlan.results,
        usesIndexForCustomerTickets: planText.includes("idx_tickets_customer_status") || planText.includes("USING INDEX"),
        usesIndexForAttachments: planText.includes("idx_attachments_ticket") || planText.includes("USING INDEX")
      }
    };
    console.log(`PERFORMANCE_TASK06 ${JSON.stringify(measurements)}`);

    for (const [name, ms] of Object.entries(measurements.resultsMs)) {
      expect(ms, `${name} took ${ms}ms`).toBeLessThan(5000);
    }
    expect(measurements.queryPlans.usesIndexForCustomerTickets).toBe(true);
    expect(measurements.queryPlans.usesIndexForAttachments).toBe(true);
    expect(measurements.responseSizes.frontendEntryBytes).toBeGreaterThan(100);
  }, 120000);
});
