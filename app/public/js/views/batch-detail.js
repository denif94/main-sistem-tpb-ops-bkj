import { escapeHtml, formatWita } from "../validation.js";
import { BATCH_STATUS_LABELS } from "../batch-validation.js";
import { TICKET_STATUS_LABELS } from "../ticket-validation.js";

function statusBadge(status) {
  const cls =
    {
      OPEN: "badge-batch-open",
      IN_PROGRESS: "badge-batch-progress",
      RETURNING: "badge-batch-returning",
      CLOSED: "badge-batch-closed",
      CANCELLED: "badge-batch-cancelled"
    }[status] ?? "badge-inactive";
  return `<span class="badge ${cls}">${escapeHtml(BATCH_STATUS_LABELS[status] ?? status)}</span>`;
}

function ticketStatusBadge(status) {
  const cls =
    {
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

function metadataSummary(metadata) {
  if (!metadata) return "—";
  const parts = [];
  if (metadata.batchRef) parts.push(`Batch ${metadata.batchRef}`);
  if (metadata.departurePhotoRef) parts.push(`Departure photo: ${metadata.departurePhotoRef}`);
  if (metadata.returnPhotoRef) parts.push(`Return photo: ${metadata.returnPhotoRef}`);
  if (metadata.oldPicUserId || metadata.newPicUserId) {
    parts.push(`PIC ${metadata.oldPicUserId ?? "—"} → ${metadata.newPicUserId ?? "—"}`);
  }
  if (metadata.endedMembershipCount !== undefined) parts.push(`Ended memberships: ${metadata.endedMembershipCount}`);
  if (metadata.overrideReason) parts.push(`Override reason: ${metadata.overrideReason}`);
  if (metadata.reason) parts.push(`Reason: ${metadata.reason}`);
  if (Array.isArray(metadata.initialTicketIds) && metadata.initialTicketIds.length) {
    parts.push(`Initial Tickets: ${metadata.initialTicketIds.length}`);
  }
  return escapeHtml(parts.join(" · ") || JSON.stringify(metadata));
}

const ACTION_LABELS = {
  START: "Start Mobilization",
  RETURN: "Start Return",
  CLOSE: "Close Batch",
  CANCEL: "Cancel Batch (Superuser)",
  REASSIGN_PIC: "Reassign PIC"
};

function actionButtonsHtml(batch) {
  const actions = Array.isArray(batch.allowedActions) ? batch.allowedActions : [];
  return actions
    .filter((a) => ACTION_LABELS[a])
    .map((a) => {
      const cls = a === "CANCEL" ? "btn-danger" : a === "CLOSE" ? "btn-success" : a === "START" || a === "RETURN" ? "btn-primary" : "btn-secondary";
      return `<button type="button" class="btn ${cls}" data-batch-action="${a}" id="btn-batch-${a}">${escapeHtml(ACTION_LABELS[a])}</button>`;
    })
    .join("");
}

function suggestionsHtml(batch, suggestions, suggestionError) {
  const actions = Array.isArray(batch.allowedActions) ? batch.allowedActions : [];
  if (!actions.includes("ADD_TICKET")) return "";
  return `
    <section class="card" aria-labelledby="batch-add-heading" id="batch-add-tickets-section">
      <h2 id="batch-add-heading" class="card-title" style="margin-bottom:0.85rem;">Add Eligible Tickets</h2>
      ${
        suggestionError
          ? `<div class="error-banner" role="alert"><strong>Could not load suggestions:</strong> ${escapeHtml(suggestionError)}</div>`
          : suggestions.length
            ? `<form id="batch-add-tickets-form">
                <div class="suggestion-list">
                  ${suggestions
                    .map(
                      (t) => `
                    <label class="suggestion-row" for="add-ticket-${escapeHtml(t.ticketId)}">
                      <input type="checkbox" id="add-ticket-${escapeHtml(t.ticketId)}" class="batch-add-ticket-checkbox" value="${escapeHtml(t.ticketId)}" />
                      <span>
                        <strong>${escapeHtml(t.ticketRef)}</strong>
                        <span class="field-help">${escapeHtml(t.ticketTypeLabel ?? t.ticketType)} &middot; ${escapeHtml(t.vehicleId ?? "—")} &middot; ${escapeHtml(
                          TICKET_STATUS_LABELS[t.status] ?? t.status
                        )}</span>
                        <span class="field-help">${escapeHtml(t.summary ?? "")}</span>
                      </span>
                    </label>`
                    )
                    .join("")}
                </div>
                <div class="form-actions">
                  <button type="submit" class="btn btn-primary" id="btn-add-selected-tickets">Add Selected Tickets</button>
                  <span class="field-help">Suggestions are read-only. Adding a Ticket does not claim it and does not change Ticket ownership or status.</span>
                </div>
              </form>`
            : `<p class="field-help" id="batch-add-empty">No other eligible queued Tickets exist for this Customer and Work Location.</p>`
      }
    </section>
  `;
}

export function renderBatchDetailHtml({
  batch,
  suggestions = [],
  suggestionError = null,
  actionError = null
}) {
  const activeMembers = batch.activeMembers ?? batch.tickets ?? [];
  const memberships = batch.memberships ?? [];
  const events = batch.events ?? [];
  const progress = batch.progress ?? {};
  const allowedActions = Array.isArray(batch.allowedActions) ? batch.allowedActions : [];

  const activeRows = activeMembers.length
    ? activeMembers
        .map((m) => {
          const detachCell = m.canDetach
            ? `<button type="button" class="btn btn-danger btn-sm" data-batch-action="DETACH_TICKET" data-ticket-id="${escapeHtml(
                m.ticketId
              )}" id="btn-detach-${escapeHtml(m.ticketId)}">Detach</button>`
            : m.activeExecutionUserId
              ? `<span class="field-help">Active execution blocks detach</span>`
              : "—";
          return `
          <tr>
            <td><a href="#/tickets/${encodeURIComponent(m.ticketId)}"><strong>${escapeHtml(m.ticketRef)}</strong></a></td>
            <td>${escapeHtml(m.ticketTypeLabel ?? m.ticketType)}</td>
            <td>${m.vehicleId ? `<span class="code-chip">${escapeHtml(m.vehicleId)}</span>` : "—"}</td>
            <td>${ticketStatusBadge(m.ticketStatus)}</td>
            <td>${escapeHtml(m.activeClaimUserId ?? "—")}</td>
            <td>${escapeHtml(m.activeExecutionUserId ?? "—")}</td>
            <td>${escapeHtml(formatWita(m.attachedAt))}</td>
            <td>${detachCell}</td>
          </tr>`;
        })
        .join("")
    : `<tr><td colspan="8" class="field-help">No active member Tickets.</td></tr>`;

  const activeCards = activeMembers.length
    ? activeMembers
        .map(
          (m) => `
        <article class="item-card">
          <div class="item-card-head">
            <div>
              <strong><a href="#/tickets/${encodeURIComponent(m.ticketId)}">${escapeHtml(m.ticketRef)}</a></strong>
              <div class="field-help">${escapeHtml(m.ticketTypeLabel ?? m.ticketType)} &middot; ${escapeHtml(m.vehicleId ?? "—")}</div>
            </div>
            ${ticketStatusBadge(m.ticketStatus)}
          </div>
          <div class="item-card-meta">
            <div><span class="label">Claim Owner</span>${escapeHtml(m.activeClaimUserId ?? "None")}</div>
            <div><span class="label">Execution Owner</span>${escapeHtml(m.activeExecutionUserId ?? "None")}</div>
            <div><span class="label">Attached (WITA)</span>${escapeHtml(formatWita(m.attachedAt))}</div>
            <div><span class="label">Detach</span>${
              m.canDetach
                ? `<button type="button" class="btn btn-danger btn-sm" data-batch-action="DETACH_TICKET" data-ticket-id="${escapeHtml(
                    m.ticketId
                  )}">Detach</button>`
                : m.activeExecutionUserId
                  ? "Active execution blocks detach"
                  : "—"
            }</div>
          </div>
        </article>`
        )
        .join("")
    : `<p class="field-help">No active member Tickets.</p>`;

  const membershipsRows = memberships.length
    ? memberships
        .map(
          (m) => `
        <tr>
          <td><a href="#/tickets/${encodeURIComponent(m.ticketId)}">${escapeHtml(m.ticketRef)}</a></td>
          <td>${ticketStatusBadge(m.ticketStatus)}</td>
          <td>${escapeHtml(m.attachedBy)}<div class="field-help">${escapeHtml(formatWita(m.attachedAt))}</div></td>
          <td>${m.endedAt ? `${escapeHtml(m.endedBy ?? "—")}<div class="field-help">${escapeHtml(formatWita(m.endedAt))}</div>` : "ACTIVE"}</td>
          <td>${escapeHtml(m.endType ?? "—")}</td>
          <td>${escapeHtml(m.endReasonCode ?? "—")}</td>
          <td>v${Number(m.version)}</td>
        </tr>`
        )
        .join("")
    : `<tr><td colspan="7" class="field-help">No membership history yet.</td></tr>`;

  const eventsRows = events.length
    ? events
        .map(
          (ev) => `
        <tr>
          <td>v${Number(ev.batchVersion)}</td>
          <td><span class="code-chip">${escapeHtml(ev.eventType)}</span></td>
          <td>${escapeHtml(ev.actorUserId)} (${escapeHtml(ev.actorRole)})</td>
          <td>${escapeHtml(ev.reasonCode ?? "—")}</td>
          <td>${metadataSummary(ev.metadata)}</td>
          <td>${escapeHtml(formatWita(ev.occurredAt))}</td>
        </tr>`
        )
        .join("")
    : `<tr><td colspan="6" class="field-help">No Batch lifecycle events recorded.</td></tr>`;

  return `
    <nav class="breadcrumb" aria-label="Breadcrumb">
      <a href="#/batches">Mobilization Batches</a>
      <span aria-hidden="true">/</span>
      <span>${escapeHtml(batch.batchRef)}</span>
    </nav>

    <div class="page-header">
      <div>
        <h1 class="page-title">${escapeHtml(batch.batchRef)}</h1>
        <p class="page-subtitle">
          ${statusBadge(batch.status)}
          <span class="field-help">Version v${Number(batch.version)} &middot; ${escapeHtml(batch.customerName ?? "—")} &middot; ${escapeHtml(
            batch.workLocationName ?? "—"
          )}</span>
        </p>
      </div>
      <div class="header-actions">
        <a href="#/batches" class="btn btn-secondary">Back to Batches</a>
      </div>
    </div>

    ${
      allowedActions.length
        ? `<section class="card ticket-actions-card" aria-labelledby="batch-actions-heading">
            <h2 id="batch-actions-heading" class="card-title" style="margin-bottom:0.75rem;">Available Actions</h2>
            <div class="ticket-actions" id="batch-actions">${actionButtonsHtml(batch)}</div>
          </section>`
        : `<div class="info-note" id="batch-no-actions">No Batch actions are available for your role, or this Batch is read-only in its current state.</div>`
    }

    ${actionError ? `<div class="error-banner" role="alert" id="batch-action-error"><strong>Batch action failed:</strong> ${escapeHtml(actionError)}</div>` : ""}

    <section class="card" aria-labelledby="batch-overview-heading">
      <h2 id="batch-overview-heading" class="card-title" style="margin-bottom:0.85rem;">Trip Overview</h2>
      <div class="detail-grid">
        ${detailItem("Batch Reference", `<span class="code-chip">${escapeHtml(batch.batchRef)}</span>`)}
        ${detailItem("Status", statusBadge(batch.status))}
        ${detailItem("Customer", `${escapeHtml(batch.customerName ?? "—")} (${escapeHtml(batch.customerCode ?? "—")})`)}
        ${detailItem("Work Location", `${escapeHtml(batch.workLocationName ?? "—")} (${escapeHtml(batch.workLocationCode ?? "—")})`)}
        ${detailItem("Batch PIC", escapeHtml(batch.picUserId ?? "—"))}
        ${detailItem("Created By", escapeHtml(batch.createdBy ?? "—"))}
        ${detailItem("Created At (WITA)", escapeHtml(formatWita(batch.createdAt)))}
        ${detailItem("Updated At (WITA)", escapeHtml(formatWita(batch.updatedAt)))}
        ${detailItem("Outbound Started (WITA)", batch.startedAt ? escapeHtml(formatWita(batch.startedAt)) : "—")}
        ${detailItem("Return Started (WITA)", batch.returningAt ? escapeHtml(formatWita(batch.returningAt)) : "—")}
        ${detailItem("Closed At (WITA)", batch.closedAt ? escapeHtml(formatWita(batch.closedAt)) : "—")}
        ${detailItem("Cancelled At (WITA)", batch.cancelledAt ? escapeHtml(formatWita(batch.cancelledAt)) : "—")}
        ${detailItem("Departure Photo Reference", escapeHtml(batch.departurePhotoRef ?? "—"))}
        ${detailItem("Return-Arrival Photo Reference", escapeHtml(batch.returnPhotoRef ?? "—"))}
        ${detailItem("Cancellation Reason", escapeHtml(batch.cancellationReason ?? "—"))}
      </div>
      <div class="info-note"><strong>Physical trip only:</strong> Batch close or cancel does not close, cancel, verify, or change any member Ticket status. No GPS tracking or odometer is collected in this module.</div>
    </section>

    <section class="card" aria-labelledby="batch-progress-heading" id="batch-progress">
      <h2 id="batch-progress-heading" class="card-title" style="margin-bottom:0.85rem;">Batch Progress</h2>
      <div class="detail-grid">
        ${detailItem("Active Members", String(Number(progress.activeMembers ?? batch.activeMemberCount ?? 0)))}
        ${detailItem("Total Memberships", String(Number(progress.totalMemberships ?? batch.membershipCount ?? 0)))}
        ${detailItem("Member Tickets CLOSED", String(Number(progress.closedTickets ?? batch.closedTicketCount ?? 0)))}
        ${detailItem("Member Tickets CANCELLED", String(Number(progress.cancelledTickets ?? batch.cancelledTicketCount ?? 0)))}
      </div>
    </section>

    ${suggestionsHtml(batch, suggestions, suggestionError)}

    <section class="card" aria-labelledby="batch-tickets-heading">
      <h2 id="batch-tickets-heading" class="card-title" style="margin-bottom:0.85rem;">Active Member Tickets (${activeMembers.length})</h2>
      <div class="table-wrap desktop-table">
        <table>
          <thead>
            <tr>
              <th>Ticket Ref</th>
              <th>Type</th>
              <th>Vehicle ID</th>
              <th>Ticket Status</th>
              <th>Active Claim Owner</th>
              <th>Active Execution Owner</th>
              <th>Attached (WITA)</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>${activeRows}</tbody>
        </table>
      </div>
      <div class="mobile-cards">${activeCards}</div>
    </section>

    <section class="card" aria-labelledby="batch-memberships-heading">
      <h2 id="batch-memberships-heading" class="card-title" style="margin-bottom:0.85rem;">Membership History (${memberships.length})</h2>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Ticket Ref</th>
              <th>Current Ticket Status</th>
              <th>Attached By / At</th>
              <th>Ended By / At</th>
              <th>End Type</th>
              <th>End Reason</th>
              <th>Version</th>
            </tr>
          </thead>
          <tbody>${membershipsRows}</tbody>
        </table>
      </div>
    </section>

    <section class="card" aria-labelledby="batch-events-heading">
      <h2 id="batch-events-heading" class="card-title" style="margin-bottom:0.85rem;">Lifecycle Events (${events.length})</h2>
      <div class="table-wrap desktop-table">
        <table>
          <thead>
            <tr>
              <th>Version</th>
              <th>Event</th>
              <th>Actor</th>
              <th>Reason</th>
              <th>Details</th>
              <th>When (WITA)</th>
            </tr>
          </thead>
          <tbody>${eventsRows}</tbody>
        </table>
      </div>
      <div class="mobile-cards">
        ${
          events.length
            ? events
                .map(
                  (ev) => `
          <article class="item-card">
            <div class="item-card-head">
              <strong>${escapeHtml(ev.eventType)}</strong>
              <span class="field-help">v${Number(ev.batchVersion)}</span>
            </div>
            <div class="field-help">${escapeHtml(ev.actorUserId)} (${escapeHtml(ev.actorRole)}) &middot; ${escapeHtml(
              formatWita(ev.occurredAt)
            )}</div>
            <div class="field-help">${metadataSummary(ev.metadata)}</div>
          </article>`
                )
                .join("")
            : `<p class="field-help">No Batch lifecycle events recorded.</p>`
        }
      </div>
    </section>

    <dialog id="batch-action-dialog" class="modal" aria-labelledby="batch-action-title">
      <form class="modal-card" id="batch-action-form">
        <h2 id="batch-action-title" class="modal-title">Confirm Batch Action</h2>
        <p id="batch-action-message" class="modal-message"></p>
        <div id="batch-action-fields"></div>
        <input type="hidden" id="batch-action-ticket-id" value="" />
        <div class="error-banner hidden" id="batch-dialog-error" role="alert"></div>
        <div class="modal-actions">
          <button type="button" class="btn btn-secondary" id="batch-action-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary" id="batch-action-confirm">Confirm</button>
        </div>
      </form>
    </dialog>
  `;
}

function actionDialogConfig(action, batch, ticketId = null) {
  switch (action) {
    case "START":
      return {
        title: "Start Outbound Mobilization?",
        message: "Batch status moves from OPEN to IN_PROGRESS. Record the departure photo reference. No GPS or odometer is collected.",
        confirmLabel: "Start Mobilization",
        fields: `
          <div class="form-group">
            <label for="batch-departure-photo">Departure Photo Reference <span class="req">*</span></label>
            <input type="text" id="batch-departure-photo" maxlength="500" required placeholder="outbound-departure.jpg" />
          </div>`
      };
    case "RETURN":
      return {
        title: "Start Return Mobilization?",
        message: "Batch status moves from IN_PROGRESS to RETURNING. No more Tickets can be added after this point.",
        confirmLabel: "Start Return",
        fields: `
          <div class="form-group">
            <label for="batch-return-photo">Return-Arrival Photo Reference <span class="req">*</span></label>
            <input type="text" id="batch-return-photo" maxlength="500" required placeholder="return-arrival.jpg" />
          </div>`
      };
    case "CLOSE":
      return {
        title: "Close Batch?",
        message:
          "Batch status moves from RETURNING to CLOSED. Active memberships end. Member Tickets are not closed or cancelled. No active Ticket execution or claimed-but-unstarted Ticket may remain.",
        confirmLabel: "Close Batch",
        fields: `
          <div class="form-group">
            <label for="batch-close-reason">Override Reason (required for Superuser not assigned as PIC)</label>
            <input type="text" id="batch-close-reason" maxlength="500" />
          </div>`
      };
    case "CANCEL":
      return {
        title: "Cancel Batch?",
        message:
          "Final Batch cancellation is a Superuser action. Active memberships end with BATCH_CANCELLED. Member Tickets keep their current status, claims and executions.",
        confirmLabel: "Cancel Batch",
        fields: `
          <div class="form-group">
            <label for="batch-cancel-reason">Cancellation Reason <span class="req">*</span></label>
            <textarea id="batch-cancel-reason" rows="2" maxlength="500" required></textarea>
          </div>`
      };
    case "REASSIGN_PIC":
      return {
        title: "Reassign Batch PIC?",
        message: "Only a Supervisor or Superuser can reassign the Batch PIC. The change is audited.",
        confirmLabel: "Reassign PIC",
        fields: `
          <div class="form-group">
            <label for="batch-new-pic">New PIC User ID <span class="req">*</span></label>
            <input type="text" id="batch-new-pic" maxlength="80" required value="${escapeHtml(batch.picUserId ?? "")}" />
            <div class="field-help">Current PIC: ${escapeHtml(batch.picUserId ?? "—")}</div>
          </div>
          <div class="form-group">
            <label for="batch-pic-reason">Reason (optional, saved to audit log)</label>
            <input type="text" id="batch-pic-reason" maxlength="500" />
          </div>`
      };
    case "DETACH_TICKET":
      return {
        title: "Detach Ticket from Batch?",
        message: `Remove this Ticket from the Batch. Ticket status and claim ownership do not change. A Ticket with active execution cannot be detached.`,
        confirmLabel: "Detach Ticket",
        fields: `
          <div class="form-group">
            <label for="batch-detach-reason">Detach Reason Code (optional)</label>
            <input type="text" id="batch-detach-reason" maxlength="500" />
          </div>`,
        ticketId
      };
    default:
      return null;
  }
}

export function mountBatchDetail({ container, api, batchId, notify }) {
  let currentBatch = null;
  let suggestions = [];
  let suggestionError = null;
  let pageActionError = null;

  async function load({ actionError = null } = {}) {
    pageActionError = actionError;
    if (!currentBatch) {
      container.innerHTML = `
        <div class="state-card" id="batch-detail-loading">
          <div class="spinner" aria-hidden="true"></div>
          <p>Loading Batch details&hellip;</p>
        </div>`;
    }
    try {
      const res = await api.getBatch(batchId);
      currentBatch = res.data;
      suggestions = [];
      suggestionError = null;
      if ((currentBatch.allowedActions ?? []).includes("ADD_TICKET")) {
        try {
          const sg = await api.getBatchSuggestions(batchId);
          suggestions = sg.items ?? [];
        } catch (err) {
          suggestionError = err.message;
        }
      }
      container.innerHTML = renderBatchDetailHtml({
        batch: currentBatch,
        suggestions,
        suggestionError,
        actionError: pageActionError
      });
      bind();
    } catch (err) {
      container.innerHTML = `
        <nav class="breadcrumb"><a href="#/batches">Mobilization Batches</a></nav>
        <div class="error-banner" role="alert" id="batch-detail-error">
          <strong>Could not load Batch:</strong> ${escapeHtml(err.message)}
        </div>
        <a href="#/batches" class="btn btn-secondary">Back to Batches</a>
      `;
    }
  }

  function bind() {
    const dialog = container.querySelector("#batch-action-dialog");
    const form = container.querySelector("#batch-action-form");
    const titleEl = container.querySelector("#batch-action-title");
    const messageEl = container.querySelector("#batch-action-message");
    const fieldsEl = container.querySelector("#batch-action-fields");
    const ticketIdEl = container.querySelector("#batch-action-ticket-id");
    const errorEl = container.querySelector("#batch-dialog-error");
    const confirmBtn = container.querySelector("#batch-action-confirm");
    let pendingAction = null;

    container.querySelectorAll("[data-batch-action]").forEach((btn) => {
      btn.addEventListener("click", () => {
        pendingAction = btn.getAttribute("data-batch-action");
        const ticketId = btn.getAttribute("data-ticket-id");
        const cfg = actionDialogConfig(pendingAction, currentBatch, ticketId);
        if (!cfg) return;
        titleEl.textContent = cfg.title;
        messageEl.textContent = cfg.message;
        fieldsEl.innerHTML = cfg.fields;
        ticketIdEl.value = cfg.ticketId ?? "";
        errorEl.classList.add("hidden");
        errorEl.textContent = "";
        confirmBtn.textContent = cfg.confirmLabel;
        confirmBtn.disabled = false;
        dialog.showModal();
      });
    });

    container.querySelector("#batch-action-cancel")?.addEventListener("click", () => dialog.close());

    form?.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!pendingAction || !currentBatch) return;
      const version = currentBatch.version;
      const val = (id) => container.querySelector(id)?.value ?? "";
      confirmBtn.disabled = true;
      confirmBtn.textContent = "Working…";
      errorEl.classList.add("hidden");
      try {
        let result;
        if (pendingAction === "START") {
          const photo = val("#batch-departure-photo").trim();
          if (!photo) throw new Error("Enter the departure photo reference.");
          result = await api.startBatch(batchId, version, photo);
        } else if (pendingAction === "RETURN") {
          const photo = val("#batch-return-photo").trim();
          if (!photo) throw new Error("Enter the return-arrival photo reference.");
          result = await api.startBatchReturn(batchId, version, photo);
        } else if (pendingAction === "CLOSE") {
          result = await api.closeBatch(batchId, version, val("#batch-close-reason").trim());
        } else if (pendingAction === "CANCEL") {
          const reason = val("#batch-cancel-reason").trim();
          if (!reason) throw new Error("Enter a cancellation reason.");
          result = await api.cancelBatch(batchId, version, reason);
        } else if (pendingAction === "REASSIGN_PIC") {
          const picUserId = val("#batch-new-pic").trim();
          if (!picUserId) throw new Error("Enter the new PIC user ID.");
          result = await api.reassignBatchPic(batchId, version, picUserId, val("#batch-pic-reason").trim());
        } else if (pendingAction === "DETACH_TICKET") {
          const ticketId = ticketIdEl.value;
          result = await api.detachTicketFromBatch(batchId, ticketId, version, val("#batch-detach-reason").trim());
        }
        dialog.close();
        notify?.(`Batch updated: ${result.entity.status} (v${result.entity.version}).`, "success");
        await load();
      } catch (err) {
        errorEl.textContent = err.message ?? "Action failed.";
        errorEl.classList.remove("hidden");
        confirmBtn.disabled = false;
        confirmBtn.textContent = "Retry";
      }
    });

    container.querySelector("#batch-add-tickets-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const selected = [...container.querySelectorAll(".batch-add-ticket-checkbox:checked")].map((cb) => cb.value);
      if (!selected.length) {
        await load({ actionError: "Select at least one Ticket to add." });
        return;
      }
      const submitBtn = container.querySelector("#btn-add-selected-tickets");
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = "Adding…";
      }
      let version = currentBatch.version;
      let added = 0;
      try {
        for (const ticketId of selected) {
          const res = await api.attachTicketToBatch(batchId, ticketId, version);
          version = res.entity.version;
          added += 1;
        }
        notify?.(`${added} Ticket(s) added to Batch. Tickets were not claimed.`, "success");
        await load();
      } catch (err) {
        const prefix = added > 0 ? `${added} Ticket(s) were added before an error. ` : "";
        await load({ actionError: `${prefix}${err.message}` });
      }
    });
  }

  return load();
}
