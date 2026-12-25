import { escapeHtml, formatWita } from "../validation.js";
import { bindEvidencePanel, renderEvidenceSectionHtml } from "./evidence-panel.js";
import {
  cacheTicket,
  getCachedTicket,
  listEvidenceForOwner,
  listOperationsForOwner,
  openOfflineDatabase
} from "../offline-store.js";
import {
  OPERATIONAL_TYPES,
  PENDING_REASONS,
  REVISION_REASONS,
  REPORT_CATEGORIES,
  TICKET_STATUS_LABELS
} from "../ticket-validation.js";

function statusBadge(status) {
  const cls = {
    QUEUED: "badge-ticket-queued",
    IN_PROGRESS: "badge-ticket-progress",
    PENDING: "badge-ticket-pending",
    AWAITING_VERIFICATION: "badge-ticket-awaiting",
    REVISION: "badge-ticket-revision",
    CLOSED: "badge-ticket-closed",
    CANCELLED: "badge-ticket-cancelled"
  }[status] ?? "badge-inactive";
  return `<span class="badge ${cls}">${escapeHtml(TICKET_STATUS_LABELS[status] ?? status)}</span>`;
}

function detailItem(label, value) {
  return `
    <div class="detail-item">
      <span class="detail-label">${escapeHtml(label)}</span>
      <span class="detail-value">${value ?? "—"}</span>
    </div>
  `;
}

function labelFor(list, value) {
  return list.find(([code]) => code === value)?.[1] ?? value ?? "—";
}

const ACTION_BUTTONS = [
  { action: "CLAIM", label: "Claim Ticket", cls: "btn-primary" },
  { action: "START", label: "Start Work", cls: "btn-primary" },
  { action: "RELEASE", label: "Release Claim", cls: "btn-secondary" },
  { action: "SUBMIT_PENDING", label: "Submit Pending", cls: "btn-secondary" },
  { action: "SUBMIT_COMPLETION", label: "Submit for Verification", cls: "btn-primary" },
  { action: "VERIFY_APPROVE", label: "Approve & Close", cls: "btn-success" },
  { action: "VERIFY_RETURN", label: "Return to Revision", cls: "btn-danger" },
  { action: "CANCEL", label: "Cancel Ticket (Superuser)", cls: "btn-danger" },
  { action: "REQUEST_CANCELLATION", label: "Request Cancellation", cls: "btn-secondary" }
];

export function renderTicketDetailHtml({
  ticket,
  actionError = null,
  localOps = [],
  localEvidence = [],
  offlineMode = false
}) {
  const actions = Array.isArray(ticket.allowedActions) ? ticket.allowedActions : [];
  const claims = ticket.claims ?? [];
  const executions = ticket.executions ?? [];
  const submissions = ticket.submissions ?? [];
  const events = ticket.events ?? [];

  const actionButtons = ACTION_BUTTONS.filter((b) => actions.includes(b.action))
    .map(
      (b) =>
        `<button type="button" class="btn ${b.cls}" data-ticket-action="${b.action}" id="btn-action-${b.action}">${escapeHtml(
          b.label
        )}</button>`
    )
    .join("");

  const reportSection =
    ticket.ticketKind === "REPORT"
      ? `
    <section class="card" aria-labelledby="report-heading">
      <h2 id="report-heading" class="card-title" style="margin-bottom:0.85rem;">Report Details</h2>
      <div class="detail-grid">
        ${detailItem("Report Title", escapeHtml(ticket.reportTitle ?? "—"))}
        ${detailItem(
          "Report Category",
          escapeHtml(
            REPORT_CATEGORIES.find((c) => c.value === ticket.reportCategory)?.label ?? ticket.reportCategory ?? "—"
          )
        )}
        ${detailItem("Period Start (WITA)", escapeHtml(ticket.periodStart ?? "—"))}
        ${detailItem("Period End (WITA)", escapeHtml(ticket.periodEnd ?? "—"))}
        ${detailItem("Requestor Name", escapeHtml(ticket.requestorName ?? "—"))}
        ${detailItem("Requestor Contact", escapeHtml(ticket.requestorContact ?? "—"))}
        ${detailItem("Request Source", escapeHtml(ticket.requestSource ?? "—"))}
        ${detailItem("Batch Membership", "Not allowed for Report Tickets")}
      </div>
    </section>
  `
      : "";

  const claimsHtml = claims.length
    ? claims
        .map(
          (c) => `
          <tr>
            <td>${escapeHtml(c.claimId)}</td>
            <td>${escapeHtml(c.assignedTo)}</td>
            <td>${escapeHtml(c.state)}</td>
            <td>${escapeHtml(formatWita(c.createdAt))}</td>
            <td>${c.endedAt ? escapeHtml(formatWita(c.endedAt)) : "—"}</td>
            <td>${escapeHtml(c.endReasonCode ?? "—")}</td>
          </tr>`
        )
        .join("")
    : `<tr><td colspan="6" class="field-help">No claims recorded yet.</td></tr>`;

  const executionsHtml = executions.length
    ? executions
        .map(
          (ex) => `
          <tr>
            <td>${escapeHtml(ex.executionId)}</td>
            <td>${escapeHtml(ex.technicianId)}</td>
            <td>${escapeHtml(formatWita(ex.startedAt))}</td>
            <td>${ex.endedAt ? escapeHtml(formatWita(ex.endedAt)) : "ACTIVE"}</td>
            <td>${escapeHtml(ex.endReasonCode ?? "—")}</td>
          </tr>`
        )
        .join("")
    : `<tr><td colspan="5" class="field-help">No execution started yet.</td></tr>`;

  const submissionsHtml = submissions.length
    ? submissions
        .map(
          (s) => `
          <article class="submission-card">
            <div class="item-card-head">
              <div>
                <strong>Submission ${escapeHtml(s.submissionId)}</strong>
                <div class="field-help">${escapeHtml(formatWita(s.submittedAt))} by ${escapeHtml(s.submittedBy)}</div>
              </div>
              <span class="badge badge-ticket-awaiting">${escapeHtml(s.submissionKind)}</span>
            </div>
            <div class="item-card-meta">
              <div><span class="label">Evidence References</span>${escapeHtml(s.evidenceRefs.join(", ") || "—")}</div>
              <div><span class="label">Final Output Reference</span>${escapeHtml(s.finalOutputRef ?? "—")}</div>
              <div><span class="label">Note</span>${escapeHtml(s.note ?? "—")}</div>
            </div>
          </article>`
        )
        .join("")
    : `<p class="field-help">No completion submission recorded yet.</p>`;

  const eventsHtml = events.length
    ? events
        .map(
          (ev) => `
          <tr>
            <td>v${Number(ev.ticketVersion)}</td>
            <td><span class="code-chip">${escapeHtml(ev.eventType)}</span></td>
            <td>${ev.priorStatus ? escapeHtml(ev.priorStatus) : "—"} → ${ev.newStatus ? escapeHtml(ev.newStatus) : "—"}</td>
            <td>${escapeHtml(ev.actorUserId)} (${escapeHtml(ev.actorRole)})</td>
            <td>${escapeHtml(ev.reasonCode ?? "—")}</td>
            <td>${escapeHtml(formatWita(ev.occurredAt))}</td>
          </tr>`
        )
        .join("")
    : `<tr><td colspan="6" class="field-help">No lifecycle events recorded.</td></tr>`;

  const pendingRevisionBlock = `
    <div class="detail-grid">
      ${detailItem("Pending Reason", escapeHtml(ticket.pendingReasonLabel ?? ticket.pendingReasonCode ?? "—"))}
      ${detailItem("Revision Reason", escapeHtml(ticket.revisionReasonLabel ?? ticket.revisionReasonCode ?? "—"))}
      ${detailItem("Submitted At", ticket.submittedAt ? escapeHtml(formatWita(ticket.submittedAt)) : "—")}
      ${detailItem("Submitted By", escapeHtml(ticket.submittedBy ?? "—"))}
      ${detailItem("Verified At", ticket.verifiedAt ? escapeHtml(formatWita(ticket.verifiedAt)) : "—")}
      ${detailItem("Verified By", escapeHtml(ticket.verifiedBy ?? "—"))}
      ${detailItem("Closed At", ticket.closedAt ? escapeHtml(formatWita(ticket.closedAt)) : "—")}
      ${detailItem("Cancelled At", ticket.cancelledAt ? escapeHtml(formatWita(ticket.cancelledAt)) : "—")}
      ${detailItem("Cancellation Reason", escapeHtml(ticket.cancellationReason ?? "—"))}
    </div>
  `;

  return `
    <nav class="breadcrumb" aria-label="Breadcrumb">
      <a href="#/tickets">Tickets</a>
      <span aria-hidden="true">/</span>
      <span>${escapeHtml(ticket.ticketRef)}</span>
    </nav>

    <div class="page-header">
      <div>
        <h1 class="page-title">${escapeHtml(ticket.ticketRef)}</h1>
        <p class="page-subtitle">
          ${statusBadge(ticket.status)}
          <span class="field-help">Version v${Number(ticket.version)} &middot; ${escapeHtml(
            ticket.ticketTypeLabel ?? ticket.ticketType
          )}</span>
        </p>
      </div>
      <div class="header-actions">
        ${
          ticket.ticketKind === "OPERATIONAL" && ["QUEUED", "PENDING", "REVISION"].includes(ticket.status)
            ? `<a href="#/batches/new?ticketId=${encodeURIComponent(ticket.ticketId)}" class="btn btn-secondary" id="btn-plan-batch">Plan Mobilization Batch</a>`
            : ""
        }
        <a href="#/tickets" class="btn btn-secondary">Back to Tickets</a>
      </div>
    </div>

    ${
      actions.length
        ? `<section class="card ticket-actions-card" aria-labelledby="ticket-actions-heading">
            <h2 id="ticket-actions-heading" class="card-title" style="margin-bottom:0.75rem;">Available Actions</h2>
            <div class="ticket-actions" id="ticket-actions">${actionButtons}</div>
          </section>`
        : `<div class="info-note" id="ticket-no-actions">No actions are available for your role, or this Ticket is read-only in its current state.</div>`
    }

    ${actionError ? `<div class="error-banner" role="alert"><strong>Action failed:</strong> ${escapeHtml(actionError)}</div>` : ""}

    <section class="card" aria-labelledby="overview-heading">
      <h2 id="overview-heading" class="card-title" style="margin-bottom:0.85rem;">Overview</h2>
      <div class="detail-grid">
        ${detailItem("Ticket Reference", `<span class="code-chip">${escapeHtml(ticket.ticketRef)}</span>`)}
        ${detailItem("Ticket Kind", escapeHtml(ticket.ticketKind))}
        ${detailItem("Ticket Type", escapeHtml(ticket.ticketTypeLabel ?? ticket.ticketType))}
        ${detailItem("Status", statusBadge(ticket.status))}
        ${detailItem("Priority", escapeHtml(ticket.priority))}
        ${detailItem("Customer", `${escapeHtml(ticket.customerName ?? "—")} (${escapeHtml(ticket.customerCode ?? "—")})`)}
        ${detailItem(
          "Work Location",
          ticket.workLocationId
            ? `${escapeHtml(ticket.workLocationName ?? "—")} (${escapeHtml(ticket.workLocationCode ?? "—")})`
            : `<span class="field-help">No work location</span>`
        )}
        ${detailItem("Vehicle ID", ticket.vehicleId ? `<span class="code-chip">${escapeHtml(ticket.vehicleId)}</span>` : "—")}
        ${detailItem("Created By", escapeHtml(ticket.createdBy))}
        ${detailItem("Selected Supervisor / Verifier", `${escapeHtml(ticket.verifierDisplayName ?? "—")} (${escapeHtml(ticket.verifierUserId)})`)}
        ${detailItem("Created At (WITA)", escapeHtml(formatWita(ticket.createdAt)))}
        ${detailItem("Updated At (WITA)", escapeHtml(formatWita(ticket.updatedAt)))}
      </div>
      <div class="info-note"><strong>Summary:</strong> ${escapeHtml(ticket.summary)}</div>
    </section>

    ${reportSection}

    <section class="card" aria-labelledby="ownership-heading">
      <h2 id="ownership-heading" class="card-title" style="margin-bottom:0.85rem;">Ownership &amp; Execution</h2>
      <div class="detail-grid">
        ${detailItem(
          "Active Claim Owner",
          ticket.activeClaim ? `${escapeHtml(ticket.activeClaim.assignedTo)}` : "None"
        )}
        ${detailItem(
          "Active Execution Owner",
          ticket.activeExecution ? `${escapeHtml(ticket.activeExecution.technicianId)}` : "None"
        )}
      </div>
      <details class="history-panel" open>
        <summary>Claim History (${claims.length})</summary>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Claim ID</th><th>Assigned To</th><th>State</th><th>Created (WITA)</th><th>Ended (WITA)</th><th>End Reason</th></tr></thead>
            <tbody>${claimsHtml}</tbody>
          </table>
        </div>
      </details>
      <details class="history-panel">
        <summary>Execution History (${executions.length})</summary>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Execution ID</th><th>Technician</th><th>Started (WITA)</th><th>Ended (WITA)</th><th>End Reason</th></tr></thead>
            <tbody>${executionsHtml}</tbody>
          </table>
        </div>
      </details>
    </section>

    ${renderEvidenceSectionHtml({ ticket, localOps, localEvidence, offlineMode })}

    <section class="card" aria-labelledby="submission-heading">
      <h2 id="submission-heading" class="card-title" style="margin-bottom:0.85rem;">Pending, Revision &amp; Verification</h2>
      ${pendingRevisionBlock}
      <h3 class="card-title" style="font-size:1rem;margin:1rem 0 0.6rem;">Submission Evidence (${submissions.length})</h3>
      ${submissionsHtml}
    </section>

    <section class="card" aria-labelledby="events-heading">
      <h2 id="events-heading" class="card-title" style="margin-bottom:0.85rem;">Lifecycle History</h2>
      <div class="table-wrap desktop-table">
        <table>
          <thead><tr><th>Version</th><th>Event</th><th>Status Change</th><th>Actor</th><th>Reason Code</th><th>When (WITA)</th></tr></thead>
          <tbody>${eventsHtml}</tbody>
        </table>
      </div>
      <div class="mobile-cards">
        ${events
          .map(
            (ev) => `
          <article class="item-card">
            <div class="item-card-head">
              <strong>${escapeHtml(ev.eventType)}</strong>
              <span class="field-help">v${Number(ev.ticketVersion)}</span>
            </div>
            <div class="field-help">${ev.priorStatus ? escapeHtml(ev.priorStatus) : "—"} → ${escapeHtml(ev.newStatus ?? "—")}</div>
            <div class="field-help">${escapeHtml(ev.actorUserId)} (${escapeHtml(ev.actorRole)}) &middot; ${escapeHtml(
              formatWita(ev.occurredAt)
            )}</div>
          </article>`
          )
          .join("")}
      </div>
    </section>

    <dialog id="ticket-action-dialog" class="modal" aria-labelledby="ticket-action-title">
      <form class="modal-card" id="ticket-action-form">
        <h2 id="ticket-action-title" class="modal-title">Confirm Action</h2>
        <p id="ticket-action-message" class="modal-message"></p>
        <div id="ticket-action-fields"></div>
        <div class="error-banner hidden" id="ticket-action-error" role="alert"></div>
        <div class="modal-actions">
          <button type="button" class="btn btn-secondary" id="ticket-action-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary" id="ticket-action-confirm">Confirm</button>
        </div>
      </form>
    </dialog>
  `;
}

function actionFormConfig(action, ticket) {
  switch (action) {
    case "CLAIM":
      return {
        title: "Claim Ticket?",
        message: "You become the active claim owner. Claim does not change Ticket status. Only you can start this Ticket.",
        confirmLabel: "Claim Ticket",
        fields: ""
      };
    case "RELEASE":
      return {
        title: "Release Claim?",
        message: "The active claim will be released. Ticket status stays unchanged.",
        confirmLabel: "Release Claim",
        fields: `
          <div class="form-group">
            <label for="action-release-reason">Reason (required when releasing another user's claim)</label>
            <input type="text" id="action-release-reason" maxlength="250" />
          </div>`
      };
    case "START":
      return {
        title: "Start Work?",
        message: "Execution ownership locks to your account. Ticket moves to IN_PROGRESS.",
        confirmLabel: "Start Work",
        fields: ""
      };
    case "SUBMIT_PENDING":
      return {
        title: "Submit Ticket as Pending?",
        message: "Active execution ends and the claim is released. A new claim and Start are required to resume.",
        confirmLabel: "Submit Pending",
        fields: `
          <div class="form-group">
            <label for="action-pending-reason">Pending Reason <span class="req">*</span></label>
            <select id="action-pending-reason" required>
              <option value="">Select controlled reason</option>
              ${PENDING_REASONS.map(([code, label]) => `<option value="${code}">${escapeHtml(label)}</option>`).join("")}
            </select>
          </div>`
      };
    case "SUBMIT_COMPLETION": {
      const isReport = ticket.ticketKind === "REPORT";
      return {
        title: "Submit for Verification?",
        message: isReport
          ? "Record source evidence and the final PDF output reference. Ticket moves to AWAITING_VERIFICATION and becomes read-only."
          : "Record execution evidence references. Ticket moves to AWAITING_VERIFICATION and becomes read-only for the Technician.",
        confirmLabel: "Submit for Verification",
        fields: `
          <div class="form-group">
            <label for="action-evidence-refs">Evidence References (one per line) <span class="req">*</span></label>
            <textarea id="action-evidence-refs" rows="3" required placeholder="photo-prepare.jpg&#10;photo-handover.jpg"></textarea>
          </div>
          ${
            isReport
              ? `<div class="form-group">
                  <label for="action-final-output">Final PDF Output Reference <span class="req">*</span></label>
                  <input type="text" id="action-final-output" required maxlength="200" placeholder="report-2026-12-24.pdf" />
                </div>`
              : ""
          }
          <div class="form-group">
            <label for="action-completion-note">Note (optional)</label>
            <textarea id="action-completion-note" rows="2" maxlength="1000"></textarea>
          </div>`
      };
    }
    case "VERIFY_APPROVE":
      return {
        title: "Approve and Close Ticket?",
        message: "The Ticket becomes CLOSED and read-only. Complete lifecycle history is preserved.",
        confirmLabel: "Approve & Close",
        fields: ""
      };
    case "VERIFY_RETURN":
      return {
        title: "Return Ticket to Revision?",
        message: "The Ticket moves to REVISION and re-enters the actionable queue. Prior submitted evidence is preserved.",
        confirmLabel: "Return to Revision",
        fields: `
          <div class="form-group">
            <label for="action-revision-reason">Revision Reason <span class="req">*</span></label>
            <select id="action-revision-reason" required>
              <option value="">Select controlled reason</option>
              ${REVISION_REASONS.map(([code, label]) => `<option value="${code}">${escapeHtml(label)}</option>`).join("")}
            </select>
          </div>`
      };
    case "CANCEL":
      return {
        title: "Cancel Ticket?",
        message: "Cancellation is a terminal Superuser action. Ticket stays in Closed/History with status CANCELLED. No hard delete exists.",
        confirmLabel: "Cancel Ticket",
        fields: `
          <div class="form-group">
            <label for="action-cancel-reason">Cancellation Reason <span class="req">*</span></label>
            <textarea id="action-cancel-reason" rows="2" required maxlength="500"></textarea>
          </div>`
      };
    case "REQUEST_CANCELLATION":
      return {
        title: "Request Ticket Cancellation?",
        message: "This records a reasoned request. Ticket status does not change. A Superuser must execute final cancellation.",
        confirmLabel: "Submit Request",
        fields: `
          <div class="form-group">
            <label for="action-cancel-request-reason">Request Reason <span class="req">*</span></label>
            <textarea id="action-cancel-request-reason" rows="2" required maxlength="500"></textarea>
          </div>`
      };
    default:
      return null;
  }
}

export function mountTicketDetail({ container, api, ticketId, notify, ownerUserId = null }) {
  let currentTicket = null;
  let offlineMode = false;

  async function readLocalState() {
    if (!ownerUserId) return { ops: [], evidence: [] };
    try {
      const db = await openOfflineDatabase();
      try {
        const ops = await listOperationsForOwner(db, ownerUserId);
        const evidence = await listEvidenceForOwner(db, ownerUserId);
        return {
          ops: ops.filter((op) => op.ticketId === ticketId),
          evidence: evidence.filter((ev) => ev.ticketId === ticketId)
        };
      } finally {
        db.close();
      }
    } catch {
      return { ops: [], evidence: [] };
    }
  }

  async function load() {
    container.innerHTML = `
      <div class="state-card" id="ticket-detail-loading">
        <div class="spinner" aria-hidden="true"></div>
        <p>Loading Ticket details&hellip;</p>
      </div>`;
    try {
      const res = await api.getTicket(ticketId);
      currentTicket = res.data;
      offlineMode = false;
      if (ownerUserId) {
        try {
          const db = await openOfflineDatabase();
          try {
            await cacheTicket(db, ownerUserId, currentTicket);
          } finally {
            db.close();
          }
        } catch {
          // Cache quota errors must not block online viewing; local queue will report quota separately.
        }
      }
      const local = await readLocalState();
      container.innerHTML = renderTicketDetailHtml({
        ticket: currentTicket,
        localOps: local.ops,
        localEvidence: local.evidence,
        offlineMode
      });
      bindActions();
      bindEvidencePanel({
        container,
        api,
        ticket: currentTicket,
        ownerUserId,
        offlineMode,
        reload: load,
        notify
      });
    } catch (err) {
      let cached = null;
      if (ownerUserId) {
        try {
          const db = await openOfflineDatabase();
          try {
            cached = await getCachedTicket(db, ownerUserId, ticketId);
          } finally {
            db.close();
          }
        } catch {
          cached = null;
        }
      }
      if (cached?.ticket) {
        currentTicket = cached.ticket;
        offlineMode = true;
        const local = await readLocalState();
        container.innerHTML = renderTicketDetailHtml({
          ticket: currentTicket,
          localOps: local.ops,
          localEvidence: local.evidence,
          offlineMode: true
        });
        bindActions();
        bindEvidencePanel({
          container,
          api,
          ticket: currentTicket,
          ownerUserId,
          offlineMode: true,
          reload: load,
          notify
        });
      } else {
        container.innerHTML = `
          <nav class="breadcrumb"><a href="#/tickets">Tickets</a></nav>
          <div class="error-banner" role="alert" id="ticket-detail-error">
            <strong>Could not load Ticket:</strong> ${escapeHtml(err.message)}
          </div>
          <a href="#/tickets" class="btn btn-secondary">Back to Tickets</a>
        `;
      }
    }
  }

  function bindActions() {
    const dialog = container.querySelector("#ticket-action-dialog");
    const form = container.querySelector("#ticket-action-form");
    const titleEl = container.querySelector("#ticket-action-title");
    const messageEl = container.querySelector("#ticket-action-message");
    const fieldsEl = container.querySelector("#ticket-action-fields");
    const errorEl = container.querySelector("#ticket-action-error");
    const confirmBtn = container.querySelector("#ticket-action-confirm");
    let pendingAction = null;

    container.querySelectorAll("[data-ticket-action]").forEach((btn) => {
      btn.addEventListener("click", () => {
        pendingAction = btn.getAttribute("data-ticket-action");
        const cfg = actionFormConfig(pendingAction, currentTicket);
        if (!cfg) return;
        titleEl.textContent = cfg.title;
        messageEl.textContent = cfg.message;
        fieldsEl.innerHTML = cfg.fields;
        errorEl.classList.add("hidden");
        errorEl.textContent = "";
        confirmBtn.textContent = cfg.confirmLabel;
        confirmBtn.disabled = false;
        dialog.showModal();
      });
    });

    container.querySelector("#ticket-action-cancel")?.addEventListener("click", () => dialog.close());

    form?.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!pendingAction || !currentTicket) return;
      const version = currentTicket.version;
      const val = (id) => container.querySelector(id)?.value ?? "";
      confirmBtn.disabled = true;
      confirmBtn.textContent = "Working…";
      errorEl.classList.add("hidden");
      try {
        let result;
        if (pendingAction === "CLAIM") {
          result = await api.claimTicket(ticketId, version);
        } else if (pendingAction === "RELEASE") {
          result = await api.releaseTicket(ticketId, version, val("#action-release-reason").trim());
        } else if (pendingAction === "START") {
          result = await api.startTicket(ticketId, version);
        } else if (pendingAction === "SUBMIT_PENDING") {
          const reasonCode = val("#action-pending-reason");
          if (!reasonCode) throw new Error("Select a Pending reason.");
          result = await api.submitPending(ticketId, version, reasonCode);
        } else if (pendingAction === "SUBMIT_COMPLETION") {
          const refs = val("#action-evidence-refs")
            .split(/\r?\n/)
            .map((v) => v.trim())
            .filter(Boolean);
          const finalOutputRef = val("#action-final-output").trim();
          const payload = { evidenceRefs: refs };
          if (finalOutputRef) payload.finalOutputRef = finalOutputRef;
          const note = val("#action-completion-note").trim();
          if (note) payload.note = note;
          result = await api.submitCompletion(ticketId, version, payload);
        } else if (pendingAction === "VERIFY_APPROVE") {
          result = await api.verifyTicket(ticketId, version, "APPROVE");
        } else if (pendingAction === "VERIFY_RETURN") {
          const reasonCode = val("#action-revision-reason");
          if (!reasonCode) throw new Error("Select a Revision reason.");
          result = await api.verifyTicket(ticketId, version, "RETURN", reasonCode);
        } else if (pendingAction === "CANCEL") {
          const reason = val("#action-cancel-reason").trim();
          if (!reason) throw new Error("Enter a cancellation reason.");
          result = await api.cancelTicket(ticketId, version, reason);
        } else if (pendingAction === "REQUEST_CANCELLATION") {
          const reason = val("#action-cancel-request-reason").trim();
          if (!reason) throw new Error("Enter a request reason.");
          result = await api.requestCancellation(ticketId, version, reason);
        }
        dialog.close();
        notify?.(`Ticket updated: ${result.entity.status} (v${result.entity.version}).`, "success");
        await load();
      } catch (err) {
        errorEl.textContent = err.message ?? "Action failed.";
        errorEl.classList.remove("hidden");
        confirmBtn.disabled = false;
        confirmBtn.textContent = "Retry";
      }
    });
  }

  return load();
}
