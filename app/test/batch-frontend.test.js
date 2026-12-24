import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { ApiClientError, createApiClient } from "../public/js/api.js";
import { validateBatchCreateForm, validatePhotoReference } from "../public/js/batch-validation.js";
import { renderBatchDetailHtml } from "../public/js/views/batch-detail.js";
import { renderBatchFormHtml } from "../public/js/views/batch-form.js";
import { renderBatchListHtml } from "../public/js/views/batch-list.js";
import worker from "../src/index.js";

const SAMPLE_BATCH = {
  batchId: "bat-1",
  batchRef: "TPB-BAT-2026-000001",
  customerId: "cust-1",
  customerCode: "CUST-01",
  customerName: "PT Synthetic <Alpha>",
  workLocationId: "loc-1",
  workLocationCode: "SITE-01",
  workLocationName: "Synthetic Site",
  picUserId: "test-tech-1",
  status: "OPEN",
  createdBy: "test-tech-1",
  departurePhotoRef: null,
  returnPhotoRef: null,
  startedAt: null,
  returningAt: null,
  closedAt: null,
  cancelledAt: null,
  cancellationReason: null,
  version: 2,
  createdAt: 1766534400000,
  updatedAt: 1766535000000,
  membershipCount: 1,
  activeMemberCount: 1,
  closedTicketCount: 0,
  cancelledTicketCount: 0,
  progress: { activeMembers: 1, totalMemberships: 1, closedTickets: 0, cancelledTickets: 0 },
  allowedActions: ["ADD_TICKET", "START", "CANCEL", "REASSIGN_PIC"],
  activeMembers: [
    {
      membershipId: "mem-1",
      ticketId: "tkt-1",
      ticketRef: "TPB-TKT-2026-000001",
      ticketType: "INSTALLATION",
      ticketTypeLabel: "Installation",
      vehicleId: "DT-014",
      ticketStatus: "QUEUED",
      ticketSummary: "Synthetic work <script>alert(1)</script>",
      activeClaimUserId: null,
      activeExecutionUserId: null,
      attachedBy: "test-tech-1",
      attachedAt: 1766534400000,
      endedAt: null,
      canDetach: true
    }
  ],
  memberships: [
    {
      membershipId: "mem-1",
      ticketId: "tkt-1",
      ticketRef: "TPB-TKT-2026-000001",
      ticketStatus: "QUEUED",
      attachedBy: "test-tech-1",
      attachedAt: 1766534400000,
      endedBy: null,
      endedAt: null,
      endType: null,
      endReasonCode: null,
      version: 1
    }
  ],
  events: [
    {
      mobilizationEventId: "bevt-1",
      batchId: "bat-1",
      eventType: "BATCH_CREATED",
      actorUserId: "test-tech-1",
      actorRole: "TECHNICIAN",
      occurredAt: 1766534400000,
      batchVersion: 1,
      reasonCode: null,
      metadata: { batchRef: "TPB-BAT-2026-000001", initialTicketIds: ["tkt-1"] }
    }
  ]
};

const SAMPLE_SUGGESTION = {
  ticketId: "tkt-2",
  ticketRef: "TPB-TKT-2026-000002",
  ticketType: "MAINTENANCE_PM",
  ticketTypeLabel: "Maintenance (PM)",
  customerId: "cust-1",
  workLocationId: "loc-1",
  workLocationName: "Synthetic Site",
  vehicleId: "DT-099",
  status: "QUEUED",
  summary: "Other <script>alert(2)</script> work"
};

describe("Task 03 Batch Frontend, Validation & API Client", () => {
  it("validates Batch form and photo reference inputs", () => {
    const errs = validateBatchCreateForm({});
    expect(errs.customerId).toBeTruthy();
    expect(errs.workLocationId).toBeTruthy();
    expect(Object.keys(validateBatchCreateForm({ customerId: "c1", workLocationId: "l1" }))).toHaveLength(0);

    expect(validatePhotoReference("", "Departure photo reference")).toMatch(/required/i);
    expect(validatePhotoReference("outbound.jpg")).toBeNull();
    expect(validatePhotoReference("x".repeat(501))).toMatch(/at most 500/i);
  });

  it("renders Batch list loading, error, empty and populated responsive states safely", () => {
    const loading = renderBatchListHtml({ loading: true, canCreate: true });
    expect(loading).toContain("batch-list-loading");

    const error = renderBatchListHtml({ canCreate: true, error: { message: "Down", correlationId: "req-1" } });
    expect(error).toContain("batch-list-error");
    expect(error).toContain("Down");
    expect(error).toContain("req-1");

    const empty = renderBatchListHtml({ items: [], canCreate: false });
    expect(empty).toContain("batch-empty-state");
    expect(empty).toContain("Read-only monitoring role");
    expect(empty).not.toContain("btn-new-batch");

    const populated = renderBatchListHtml({
      items: [SAMPLE_BATCH, { ...SAMPLE_BATCH, batchId: "bat-2", batchRef: "TPB-BAT-2026-000002", status: "CLOSED" }],
      total: 2,
      nextOffset: 2,
      filters: { status: "ALL", customerId: "cust-1" },
      customers: [{ customerId: "cust-1", customerCode: "CUST-01", customerName: "PT Synthetic Alpha" }],
      canCreate: true
    });
    expect(populated).toContain("TPB-BAT-2026-000001");
    expect(populated).toContain("PT Synthetic &lt;Alpha&gt;");
    expect(populated).not.toContain("PT Synthetic <Alpha>");
    expect(populated).toContain("desktop-table");
    expect(populated).toContain("mobile-cards");
    expect(populated).toContain("btn-load-more-batches");
    expect(populated).toContain("CLOSED");
    expect(populated).toContain("btn-new-batch");
  });

  it("renders create form with original Ticket, optional suggestions and no auto-claim behavior", () => {
    const customers = [{ customerId: "cust-1", customerCode: "CUST-01", customerName: "PT Synthetic" }];
    const locations = [{ workLocationId: "loc-1", locationCode: "SITE-01", locationName: "Site One" }];
    const sourceTicket = {
      ticketId: "tkt-1",
      ticketRef: "TPB-TKT-2026-000001",
      ticketType: "INSTALLATION",
      ticketTypeLabel: "Installation",
      customerId: "cust-1",
      workLocationId: "loc-1",
      vehicleId: "DT-014",
      status: "QUEUED",
      summary: "Synthetic source"
    };

    const html = renderBatchFormHtml({
      values: { customerId: "cust-1", workLocationId: "loc-1" },
      customers,
      locations,
      sourceTicket,
      suggestions: [SAMPLE_SUGGESTION],
      selectedTicketIds: ["tkt-1"],
      actorUserId: "test-tech-1"
    });
    expect(html).toContain("Selected Ticket for Mobilization");
    expect(html).toContain("Original Ticket");
    expect(html).toContain("TPB-TKT-2026-000002");
    expect(html).toContain("Other Eligible Queued Tickets");
    expect(html).toContain("does not claim Tickets");
    expect(html).toContain("only the original Ticket");
    expect(html).toContain("btn-select-all-suggestions");
    expect(html).toContain("btn-submit-batch");
    expect(html).toContain("Creator is the default PIC");

    // Selected source checkbox is checked; suggestion starts unchecked.
    expect(html).toMatch(/id="batch-ticket-tkt-1"[^>]*checked/);
    expect(html).not.toMatch(/id="batch-ticket-tkt-2"[^>]*checked/);

    const noSuggestions = renderBatchFormHtml({
      values: { customerId: "cust-1", workLocationId: "loc-1" },
      customers,
      locations,
      sourceTicket,
      suggestions: []
    });
    expect(noSuggestions).toContain("batch-no-suggestions");

    const withError = renderBatchFormHtml({
      values: {},
      errors: { customerId: "Customer is required." },
      formError: "Mobilization Batch validation failed.",
      suggestionError: "Ticket not eligible.",
      customers,
      locations
    });
    expect(withError).toContain("batch-form-error");
    expect(withError).toContain("batch-suggestion-error");
    expect(withError).toContain("Customer is required.");
  });

  it("renders Batch detail with progress, membership history, events and permission-based actions", () => {
    const html = renderBatchDetailHtml({
      batch: SAMPLE_BATCH,
      suggestions: [SAMPLE_SUGGESTION]
    });
    expect(html).toContain("TPB-BAT-2026-000001");
    expect(html).toContain("OPEN");
    expect(html).toContain("Batch Progress");
    expect(html).toContain("Active Member Tickets (1)");
    expect(html).toContain("Membership History (1)");
    expect(html).toContain("Lifecycle Events (1)");
    expect(html).toContain("BATCH_CREATED");
    expect(html).toContain("Add Eligible Tickets");
    expect(html).toContain("TPB-TKT-2026-000002");
    expect(html).toContain("btn-batch-START");
    expect(html).toContain("btn-batch-CANCEL");
    expect(html).toContain("btn-batch-REASSIGN_PIC");
    expect(html).toContain("btn-detach-tkt-1");
    expect(html).toContain("PT Synthetic &lt;Alpha&gt;");
    expect(html).not.toContain("PT Synthetic <Alpha>");
    expect(html).toContain("&lt;script&gt;alert(2)&lt;/script&gt;");
    expect(html).not.toContain("<script>alert(2)</script>");
    expect(html).toContain("does not close, cancel, verify, or change any member Ticket status");
    expect(html).toContain("No GPS tracking or odometer");

    const readOnly = renderBatchDetailHtml({
      batch: { ...SAMPLE_BATCH, status: "CLOSED", allowedActions: [], activeMembers: [], tickets: [] }
    });
    expect(readOnly).toContain("batch-no-actions");
    expect(readOnly).not.toContain("btn-batch-START");
    expect(readOnly).not.toContain("batch-add-tickets-section");

    const returning = renderBatchDetailHtml({
      batch: { ...SAMPLE_BATCH, status: "RETURNING", allowedActions: ["CLOSE", "CANCEL"] }
    });
    expect(returning).toContain("btn-batch-CLOSE");
    expect(returning).toContain("btn-batch-CANCEL");

    const withActionError = renderBatchDetailHtml({
      batch: SAMPLE_BATCH,
      actionError: "Batch cannot be closed while a member Ticket has active work."
    });
    expect(withActionError).toContain("batch-action-error");
    expect(withActionError).toContain("active work");
  });

  it("API client wraps Batch commands in envelopes including DELETE detach and parses flat errors", async () => {
    const seen = [];
    const client = createApiClient({
      isDevAdapter: () => false,
      fetchImpl: async (url, init) => {
        seen.push({ url, init });
        if (url.includes("/close")) {
          return new Response(
            JSON.stringify({
              ok: false,
              errorCode: "BATCH_CLOSE_BLOCKED",
              message: "Blocked",
              retryable: false,
              commandId: "cmd-close",
              preserveLocalPayload: true
            }),
            { status: 409, headers: { "Content-Type": "application/json", "X-Correlation-Id": "req-b" } }
          );
        }
        return new Response(
          JSON.stringify({
            ok: true,
            commandId: "cmd-1",
            outcome: "ACCEPTED",
            entity: { id: "bat-1", version: 3, status: "IN_PROGRESS" }
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
    });

    await client.createBatch({ customerId: "c1", workLocationId: "l1", ticketIds: ["t1", "t2"] });
    const createBody = JSON.parse(seen[0].init.body);
    expect(seen[0].url).toBe("/api/v1/mobilization-batches");
    expect(seen[0].init.method).toBe("POST");
    expect(createBody.schemaVersion).toBe(1);
    expect(createBody.expectedVersion).toBeUndefined();
    expect(createBody.payload.ticketIds).toEqual(["t1", "t2"]);

    await client.attachTicketToBatch("bat-1", "tkt-2", 2);
    expect(seen[1].url).toBe("/api/v1/mobilization-batches/bat-1/tickets");
    expect(JSON.parse(seen[1].init.body).expectedVersion).toBe(2);

    await client.detachTicketFromBatch("bat-1", "tkt-2", 3, "NO_LONGER_NEEDED");
    expect(seen[2].url).toBe("/api/v1/mobilization-batches/bat-1/tickets/tkt-2");
    expect(seen[2].init.method).toBe("DELETE");
    expect(JSON.parse(seen[2].init.body).payload).toEqual({ reasonCode: "NO_LONGER_NEEDED" });

    await client.startBatch("bat-1", 4, "departure.jpg");
    const startBody = JSON.parse(seen[3].init.body);
    expect(seen[3].url).toBe("/api/v1/mobilization-batches/bat-1/start");
    expect(startBody.payload).toEqual({ departurePhotoRef: "departure.jpg" });

    await client.startBatchReturn("bat-1", 5, "return.jpg");
    expect(JSON.parse(seen[4].init.body).payload).toEqual({ returnPhotoRef: "return.jpg" });

    await client.reassignBatchPic("bat-1", 6, "tech-2", "SHIFT_CHANGE");
    expect(JSON.parse(seen[5].init.body).payload).toEqual({ picUserId: "tech-2", reason: "SHIFT_CHANGE" });

    await expect(client.closeBatch("bat-1", 7, "Override")).rejects.toBeInstanceOf(ApiClientError);
    const closeBody = JSON.parse(seen[6].init.body);
    expect(closeBody.payload).toEqual({ reason: "Override" });
    try {
      await client.closeBatch("bat-1", 7, "Override");
    } catch (err) {
      expect(err.code).toBe("BATCH_CLOSE_BLOCKED");
      expect(err.status).toBe(409);
      expect(err.correlationId).toBe("req-b");
    }

    await client.cancelBatch("bat-1", 8, "Trip cancelled");
    const cancelCall = seen[seen.length - 1];
    expect(cancelCall.url).toBe("/api/v1/mobilization-batches/bat-1/cancel");
    expect(JSON.parse(cancelCall.init.body).payload).toEqual({ reason: "Trip cancelled" });

    await client.getBatchSuggestionsForTicket("tkt-1");
    expect(seen[seen.length - 1].url).toBe("/api/v1/mobilization-batches/suggestions?ticketId=tkt-1");
  });

  it("serves Batches navigation and responsive Batch styles", async () => {
    const htmlRes = await worker.fetch(new Request("http://localhost/"), env);
    expect(htmlRes.status).toBe(200);
    const html = await htmlRes.text();
    expect(html).toContain("nav-batches");
    expect(html).toContain("#/batches");
    expect(html).toContain("Mobilization Batch");

    const cssRes = await worker.fetch(new Request("http://localhost/styles.css"), env);
    expect(cssRes.status).toBe(200);
    const css = await cssRes.text();
    expect(css).toContain(".badge-batch-open");
    expect(css).toContain(".suggestion-row");
    expect(css).toContain(".suggestion-list");
  });
});
