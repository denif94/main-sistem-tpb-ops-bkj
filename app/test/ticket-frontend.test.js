import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { ApiClientError, createApiClient } from "../public/js/api.js";
import { validateTicketForm } from "../public/js/ticket-validation.js";
import { renderTicketDetailHtml } from "../public/js/views/ticket-detail.js";
import { renderTicketFormHtml } from "../public/js/views/ticket-form.js";
import { renderTicketListHtml } from "../public/js/views/ticket-list.js";
import worker from "../src/index.js";

const SAMPLE_TICKET = {
  ticketId: "tkt-1",
  ticketRef: "TPB-TKT-2026-000001",
  ticketKind: "OPERATIONAL",
  ticketType: "INSTALLATION",
  ticketTypeLabel: "Installation",
  customerId: "cust-1",
  customerCode: "CUST-01",
  customerName: "PT Synthetic <Alpha>",
  workLocationId: "loc-1",
  workLocationCode: "SITE-01",
  workLocationName: "Synthetic Site",
  vehicleId: "DT-014",
  priority: "NORMAL",
  status: "QUEUED",
  summary: "Synthetic work <script>alert(1)</script>",
  createdBy: "tech-1",
  verifierUserId: "dev-supervisor-1",
  verifierDisplayName: "Dev Supervisor (Local)",
  version: 1,
  createdAt: 1766534400000,
  updatedAt: 1766534400000,
  activeClaim: null,
  activeExecution: null,
  claims: [],
  executions: [],
  submissions: [],
  events: [
    {
      ticketEventId: "evt-1",
      eventType: "TICKET_CREATED",
      actorUserId: "tech-1",
      actorRole: "TECHNICIAN",
      occurredAt: 1766534400000,
      priorStatus: null,
      newStatus: "QUEUED",
      ticketVersion: 1,
      reasonCode: null
    }
  ],
  allowedActions: ["CLAIM", "REQUEST_CANCELLATION"]
};

describe("Task 02 Frontend Validation, Views & API Client", () => {
  it("validates Operational and Report Ticket forms with separate schemas", () => {
    const opErrors = validateTicketForm({}, "OPERATIONAL");
    expect(opErrors.customerId).toBeTruthy();
    expect(opErrors.workLocationId).toBeTruthy();
    expect(opErrors.ticketType).toBeTruthy();
    expect(opErrors.vehicleId).toBeTruthy();
    expect(opErrors.summary).toBeTruthy();
    expect(opErrors.verifierUserId).toBeTruthy();

    const opOk = validateTicketForm(
      {
        customerId: "c1",
        workLocationId: "l1",
        ticketType: "DISMANTLE",
        vehicleId: "FREE TEXT 01",
        priority: "NORMAL",
        summary: "Dismantle work",
        verifierUserId: "dev-supervisor-1"
      },
      "OPERATIONAL"
    );
    expect(Object.keys(opOk)).toHaveLength(0);

    // Report Ticket does not require Vehicle ID or Work Location.
    const reportErrors = validateTicketForm({}, "REPORT");
    expect(reportErrors.vehicleId).toBeUndefined();
    expect(reportErrors.workLocationId).toBeUndefined();
    expect(reportErrors.customerId).toBeTruthy();
    expect(reportErrors.reportTitle).toBeTruthy();
    expect(reportErrors.reportCategory).toBeTruthy();
    expect(reportErrors.periodStart).toBeTruthy();
    expect(reportErrors.periodEnd).toBeTruthy();

    const badPeriod = validateTicketForm(
      {
        customerId: "c1",
        reportTitle: "Daily",
        reportCategory: "DAILY",
        periodStart: "2026-12-25",
        periodEnd: "2026-12-24",
        summary: "Report",
        verifierUserId: "dev-supervisor-1"
      },
      "REPORT"
    );
    expect(badPeriod.periodEnd).toBeTruthy();
  });

  it("renders Ticket list loading, error, empty and populated states with mobile cards", () => {
    const loading = renderTicketListHtml({ mode: "queue", loading: true, canCreate: true });
    expect(loading).toContain("ticket-loading-state");
    expect(loading).toContain("Loading Tickets");

    const error = renderTicketListHtml({
      mode: "queue",
      canCreate: true,
      error: { message: "Backend down", correlationId: "req-1" }
    });
    expect(error).toContain("ticket-error-state");
    expect(error).toContain("Backend down");
    expect(error).toContain("req-1");

    const empty = renderTicketListHtml({ mode: "queue", items: [], canCreate: true });
    expect(empty).toContain("ticket-empty-state");
    expect(empty).toContain("No actionable Tickets");
    expect(empty).toContain("btn-new-ticket");
    // Canonical queue uses Customer filter only (no search/status/type filters).
    expect(empty).toContain("ticket-filter-customer");
    expect(empty).not.toContain("history-search");

    const populated = renderTicketListHtml({
      mode: "queue",
      items: [
        SAMPLE_TICKET,
        {
          ...SAMPLE_TICKET,
          ticketId: "tkt-2",
          ticketRef: "TPB-TKT-2026-000002",
          ticketKind: "REPORT",
          ticketType: "REPORT",
          ticketTypeLabel: "Report Ticket",
          workLocationId: null,
          workLocationName: null,
          vehicleId: null,
          status: "REVISION"
        }
      ],
      nextCursor: "cursor-1",
      canCreate: true,
      customers: [{ customerId: "cust-1", customerCode: "CUST-01", customerName: "PT Synthetic Alpha" }]
    });
    expect(populated).toContain("TPB-TKT-2026-000001");
    expect(populated).toContain("PT Synthetic &lt;Alpha&gt;");
    expect(populated).not.toContain("PT Synthetic <Alpha>");
    expect(populated).toContain("desktop-table");
    expect(populated).toContain("mobile-cards");
    expect(populated).toContain("No work location");
    expect(populated).toContain("REVISION");
    expect(populated).toContain("btn-load-more-tickets");

    const history = renderTicketListHtml({
      mode: "history",
      items: [{ ...SAMPLE_TICKET, status: "CANCELLED" }],
      total: 1,
      nextOffset: null,
      filters: { status: "CANCELLED", ticketType: "INSTALLATION", customerId: "cust-1", q: "DT" },
      customers: [],
      canCreate: true
    });
    expect(history).toContain("history-status");
    expect(history).toContain("history-type");
    expect(history).toContain("history-search");
    expect(history).toContain("CANCELLED");
    expect(history).toContain("No hard delete exists");
  });

  it("renders separate Operational and Report create forms with required markers", () => {
    const customers = [{ customerId: "c1", customerCode: "CUST-01", customerName: "PT Synthetic" }];
    const supervisors = [{ userId: "dev-supervisor-1", displayName: "Dev Supervisor (Local)" }];
    const locations = [{ workLocationId: "l1", locationCode: "SITE-01", locationName: "Site One" }];

    const op = renderTicketFormHtml({
      kind: "OPERATIONAL",
      customers,
      supervisors,
      locations,
      actorUserId: "dev-supervisor-1"
    });
    expect(op).toContain("Operational Ticket");
    expect(op).toContain('name="workLocationId"');
    expect(op).toContain('name="vehicleId"');
    expect(op).toContain('name="ticketType"');
    expect(op).toContain("No Vehicle Master exists");
    expect(op).toContain("No self-verification");
    expect(op).toContain('class="req"');
    expect(op).toContain("disabled");
    // Self-verification option is disabled for the current supervisor.
    expect(op).toContain('value="dev-supervisor-1"');
    expect(op).toContain("disabled>");

    const report = renderTicketFormHtml({
      kind: "REPORT",
      customers,
      supervisors,
      locations,
      errors: { reportTitle: "Report Title is required." },
      formError: "Validation failed"
    });
    expect(report).toContain("Report Title");
    expect(report).toContain("Report Category");
    expect(report).toContain("Period Start");
    expect(report).toContain("Period End");
    expect(report).toContain("not required");
    expect(report).not.toContain('name="vehicleId"');
    expect(report).not.toContain('name="workLocationId"');
    expect(report).toContain("Report Title is required.");
    expect(report).toContain("ticket-form-error");
  });

  it("renders Ticket detail with lifecycle history and role/state-based action controls", () => {
    const html = renderTicketDetailHtml({ ticket: SAMPLE_TICKET });
    expect(html).toContain("TPB-TKT-2026-000001");
    expect(html).toContain("QUEUED");
    expect(html).toContain("Dev Supervisor (Local)");
    expect(html).toContain("btn-action-CLAIM");
    expect(html).toContain("btn-action-REQUEST_CANCELLATION");
    expect(html).not.toContain("btn-action-START");
    expect(html).not.toContain("btn-action-VERIFY_APPROVE");
    expect(html).not.toContain("btn-action-CANCEL");
    expect(html).toContain("TICKET_CREATED");
    expect(html).toContain("Lifecycle History");
    expect(html).toContain("PT Synthetic &lt;Alpha&gt;");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script>alert(1)</script>");

    const readOnly = renderTicketDetailHtml({
      ticket: { ...SAMPLE_TICKET, status: "CLOSED", allowedActions: [] }
    });
    expect(readOnly).toContain("ticket-no-actions");
    expect(readOnly).not.toContain("btn-action-CLAIM");

    const reportDetail = renderTicketDetailHtml({
      ticket: {
        ...SAMPLE_TICKET,
        ticketKind: "REPORT",
        ticketType: "REPORT",
        ticketTypeLabel: "Report Ticket",
        workLocationId: null,
        workLocationName: null,
        vehicleId: null,
        reportTitle: "Daily Report",
        reportCategory: "DAILY",
        periodStart: "2026-12-24",
        periodEnd: "2026-12-24",
        allowedActions: ["VERIFY_APPROVE", "VERIFY_RETURN"]
      }
    });
    expect(reportDetail).toContain("Report Details");
    expect(reportDetail).toContain("Daily Report");
    expect(reportDetail).toContain("btn-action-VERIFY_APPROVE");
    expect(reportDetail).toContain("btn-action-VERIFY_RETURN");
    expect(reportDetail).toContain("Not allowed for Report Tickets");
  });

  it("API client wraps Ticket commands in the command envelope and parses flat command errors", async () => {
    const seen = [];
    const client = createApiClient({
      isDevAdapter: () => false,
      fetchImpl: async (url, init) => {
        seen.push({ url, init });
        if (url.includes("/tickets/t1/claim")) {
          return new Response(
            JSON.stringify({
              ok: false,
              errorCode: "STALE_VERSION",
              message: "Stale version",
              retryable: false,
              commandId: "cmd-1",
              preserveLocalPayload: true
            }),
            { status: 409, headers: { "Content-Type": "application/json", "X-Correlation-Id": "req-9" } }
          );
        }
        return new Response(
          JSON.stringify({
            ok: true,
            commandId: "cmd-2",
            outcome: "ACCEPTED",
            entity: { id: "tkt-1", version: 1, status: "QUEUED" }
          }),
          { status: 201, headers: { "Content-Type": "application/json" } }
        );
      }
    });

    await client.createTicket({ ticketKind: "REPORT", customerId: "c1" });
    const createCall = seen[0];
    expect(createCall.url).toBe("/api/v1/tickets");
    const createBody = JSON.parse(createCall.init.body);
    expect(createBody.schemaVersion).toBe(1);
    expect(typeof createBody.commandId).toBe("string");
    expect(createBody.commandId.length).toBeGreaterThan(10);
    expect(createBody.expectedVersion).toBeUndefined();
    expect(createBody.payload.ticketKind).toBe("REPORT");
    expect(createCall.init.headers["X-Dev-User-Role"]).toBeUndefined();

    await expect(client.claimTicket("t1", 2)).rejects.toBeInstanceOf(ApiClientError);
    const claimCall = seen[1];
    const claimBody = JSON.parse(claimCall.init.body);
    expect(claimCall.url).toBe("/api/v1/tickets/t1/claim");
    expect(claimBody.expectedVersion).toBe(2);
    expect(claimBody.payload).toEqual({});

    try {
      await client.claimTicket("t1", 2);
    } catch (err) {
      expect(err.code).toBe("STALE_VERSION");
      expect(err.status).toBe(409);
      expect(err.correlationId).toBe("req-9");
    }
  });

  it("serves index.html with Tickets navigation and responsive Ticket styles", async () => {
    const htmlRes = await worker.fetch(new Request("http://localhost/"), env);
    expect(htmlRes.status).toBe(200);
    const html = await htmlRes.text();
    expect(html).toContain("nav-tickets");
    expect(html).toContain("#/tickets");
    expect(html).toContain("Ticketing Core");

    const cssRes = await worker.fetch(new Request("http://localhost/styles.css"), env);
    expect(cssRes.status).toBe(200);
    const css = await cssRes.text();
    expect(css).toContain("@media (max-width: 720px)");
    expect(css).toContain(".ticket-actions");
    expect(css).toContain(".mobile-cards");
    expect(css).toContain(".ticket-tabs");
  });
});
