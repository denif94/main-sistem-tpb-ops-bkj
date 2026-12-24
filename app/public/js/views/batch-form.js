import { escapeHtml } from "../validation.js";
import { validateBatchCreateForm } from "../batch-validation.js";
import { TICKET_STATUS_LABELS } from "../ticket-validation.js";

function optionsHtml(items, selected, placeholder) {
  const opts = [`<option value="">${escapeHtml(placeholder)}</option>`];
  for (const item of items) {
    opts.push(
      `<option value="${escapeHtml(item.value)}" ${selected === item.value ? "selected" : ""}>${escapeHtml(item.label)}</option>`
    );
  }
  return opts.join("");
}

function fieldError(errors, key) {
  return errors?.[key]
    ? `<div class="field-error" id="err-${key}" role="alert">${escapeHtml(errors[key])}</div>`
    : "";
}

function suggestionCheckbox(t, selected, badgeLabel = "") {
  return `
    <label class="suggestion-row" for="batch-ticket-${escapeHtml(t.ticketId)}">
      <input
        type="checkbox"
        id="batch-ticket-${escapeHtml(t.ticketId)}"
        class="batch-ticket-checkbox"
        value="${escapeHtml(t.ticketId)}"
        ${selected ? "checked" : ""}
      />
      <span>
        <strong>${escapeHtml(t.ticketRef)}</strong>
        ${badgeLabel ? `<span class="badge badge-ticket-queued">${escapeHtml(badgeLabel)}</span>` : ""}
        <span class="field-help">${escapeHtml(t.ticketTypeLabel ?? t.ticketType)} &middot; ${escapeHtml(
          t.vehicleId ?? "—"
        )} &middot; ${escapeHtml(TICKET_STATUS_LABELS[t.status] ?? t.status)}</span>
        <span class="field-help">${escapeHtml(t.summary ?? "")}</span>
      </span>
    </label>
  `;
}

export function renderBatchFormHtml({
  values = {},
  errors = {},
  formError = null,
  suggestionError = null,
  customers = [],
  locations = [],
  sourceTicket = null,
  suggestions = [],
  selectedTicketIds = [],
  actorUserId = null
}) {
  const selectedSet = new Set(selectedTicketIds);
  const customerOptions = customers.map((c) => ({
    value: c.customerId,
    label: `${c.customerName} (${c.customerCode})`
  }));
  const locationOptions = locations.map((l) => ({
    value: l.workLocationId,
    label: `${l.locationName} (${l.locationCode})`
  }));

  const sourceHtml = sourceTicket
    ? `
      <div class="form-group full" id="batch-source-ticket">
        <label>Selected Ticket for Mobilization</label>
        ${suggestionCheckbox(sourceTicket, selectedSet.has(sourceTicket.ticketId), "Original Ticket")}
        <div class="field-help">Uncheck it if you do not want to attach it. Nothing is claimed or attached until you submit.</div>
      </div>
    `
    : "";

  const suggestionsHtml = suggestions.length
    ? `
      <div class="form-group full" id="batch-suggestions">
        <label>Other Eligible Queued Tickets for the Same Customer and Work Location</label>
        <div class="suggestion-list">
          ${suggestions.map((t) => suggestionCheckbox(t, selectedSet.has(t.ticketId))).join("")}
        </div>
        <div class="suggestion-actions">
          <button type="button" class="btn btn-secondary btn-sm" id="btn-select-all-suggestions">Select all suggestions</button>
          <button type="button" class="btn btn-secondary btn-sm" id="btn-clear-suggestions">Clear suggestions</button>
        </div>
        <div class="field-help">Suggestions are read-only and optional. Selecting them does not claim Tickets. You may proceed with only the original Ticket.</div>
      </div>
    `
    : sourceTicket
      ? `<div class="info-note" id="batch-no-suggestions">No other eligible queued Tickets exist for this Customer and Work Location. You can proceed with only the original Ticket.</div>`
      : `<div class="info-note" id="batch-suggestions-note">To see same-Customer suggestions, start from an eligible Operational Ticket using "Plan Mobilization Batch". You can also create an OPEN Batch here and add Tickets on the Batch detail screen.</div>`;

  return `
    <nav class="breadcrumb" aria-label="Breadcrumb">
      <a href="#/batches">Mobilization Batches</a>
      <span aria-hidden="true">/</span>
      <span>Create</span>
    </nav>
    <div class="page-header">
      <div>
        <h1 class="page-title">Create Mobilization Batch</h1>
        <p class="page-subtitle">Online creation only. The server allocates the official reference TPB-BAT-YYYY-NNNNNN. Creator is the default PIC.</p>
      </div>
    </div>

    ${
      suggestionError
        ? `<div class="error-banner" id="batch-suggestion-error" role="alert"><strong>Ticket suggestions unavailable:</strong> ${escapeHtml(
            suggestionError
          )}</div>`
        : ""
    }
    ${
      formError
        ? `<div class="error-banner" id="batch-form-error" role="alert"><strong>Could not create Batch:</strong> ${escapeHtml(
            formError
          )}</div>`
        : ""
    }

    <form id="batch-create-form" class="card ticket-form" novalidate>
      <div class="form-group">
        <label for="batch-customer">Customer <span class="req" aria-hidden="true">*</span></label>
        <select id="batch-customer" name="customerId" required>
          ${optionsHtml(customerOptions, values.customerId ?? "", "Select Customer")}
        </select>
        ${fieldError(errors, "customerId")}
      </div>

      <div class="form-group">
        <label for="batch-work-location">Work Location <span class="req" aria-hidden="true">*</span></label>
        <select id="batch-work-location" name="workLocationId" required>
          ${optionsHtml(locationOptions, values.workLocationId ?? "", "Select Work Location")}
        </select>
        <div class="field-help">One Batch is one Customer and one exact Work Location. Only active locations are shown.</div>
        ${fieldError(errors, "workLocationId")}
      </div>

      <div class="form-group">
        <label for="batch-pic-user">Batch PIC User ID (optional)</label>
        <input
          type="text"
          id="batch-pic-user"
          name="picUserId"
          maxlength="80"
          value="${escapeHtml(values.picUserId ?? "")}"
          placeholder="Leave blank to use yourself (${escapeHtml(actorUserId ?? "current user")})"
        />
        <div class="field-help">Creator is the default PIC. Only a Supervisor or Superuser can assign a different PIC.</div>
        ${fieldError(errors, "picUserId")}
      </div>

      ${sourceHtml}
      ${suggestionsHtml}

      <div class="form-actions">
        <button type="submit" class="btn btn-primary" id="btn-submit-batch">Create Batch</button>
        <a href="#/batches" class="btn btn-secondary">Cancel</a>
        <span class="field-help">Creating a Batch does not claim any Ticket. Claim and execute Tickets separately.</span>
      </div>
    </form>
  `;
}

export function mountBatchForm({ container, api, notify, onNavigate, actorUserId, initialTicketId = null }) {
  let customers = [];
  let locations = [];
  let sourceTicket = null;
  let suggestions = [];
  let suggestionError = null;
  let values = {};
  let errors = {};
  let formError = null;
  let selectedTicketIds = new Set();

  function collectValues() {
    return {
      customerId: container.querySelector("#batch-customer")?.value ?? "",
      workLocationId: container.querySelector("#batch-work-location")?.value ?? "",
      picUserId: container.querySelector("#batch-pic-user")?.value ?? ""
    };
  }

  function render() {
    container.innerHTML = renderBatchFormHtml({
      values,
      errors,
      formError,
      suggestionError,
      customers,
      locations,
      sourceTicket,
      suggestions,
      selectedTicketIds: [...selectedTicketIds],
      actorUserId
    });
    bind();
  }

  async function loadLocations(customerId) {
    if (!customerId) {
      locations = [];
      return;
    }
    try {
      const r = await api.getCustomer(customerId);
      locations = (r.data?.workLocations ?? []).filter((l) => l.status === "ACTIVE");
    } catch {
      locations = [];
    }
  }

  function bind() {
    container.querySelector("#batch-customer")?.addEventListener("change", async () => {
      values = collectValues();
      values.workLocationId = "";
      errors = {};
      if (!sourceTicket || sourceTicket.customerId !== values.customerId) {
        sourceTicket = null;
        suggestions = [];
        suggestionError = null;
        selectedTicketIds = new Set();
      }
      await loadLocations(values.customerId);
      render();
    });

    container.querySelector("#batch-work-location")?.addEventListener("change", () => {
      values = collectValues();
    });

    container.querySelector("#btn-select-all-suggestions")?.addEventListener("click", () => {
      for (const t of suggestions) selectedTicketIds.add(t.ticketId);
      render();
    });
    container.querySelector("#btn-clear-suggestions")?.addEventListener("click", () => {
      for (const t of suggestions) selectedTicketIds.delete(t.ticketId);
      render();
    });
    container.querySelectorAll(".batch-ticket-checkbox").forEach((cb) => {
      cb.addEventListener("change", () => {
        if (cb.checked) selectedTicketIds.add(cb.value);
        else selectedTicketIds.delete(cb.value);
      });
    });

    container.querySelector("#batch-create-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      values = collectValues();
      errors = validateBatchCreateForm(values);
      formError = null;
      if (Object.keys(errors).length > 0) {
        render();
        return;
      }
      const submitBtn = container.querySelector("#btn-submit-batch");
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = "Creating…";
      }
      const ticketIds = [...selectedTicketIds];
      const payload = {
        customerId: values.customerId,
        workLocationId: values.workLocationId,
        ...(values.picUserId.trim() ? { picUserId: values.picUserId.trim() } : {}),
        ...(ticketIds.length ? { ticketIds } : {})
      };
      try {
        const res = await api.createBatch(payload);
        notify?.(`Mobilization Batch ${res.entity?.batchRef ?? res.entity?.id} created (OPEN).`, "success");
        onNavigate?.(`#/batches/${encodeURIComponent(res.entity.id)}`);
      } catch (err) {
        errors = err.fieldErrors ?? {};
        formError = err.message;
        render();
      }
    });
  }

  async function load() {
    container.innerHTML = `<div class="state-card"><div class="spinner" aria-hidden="true"></div><p>Loading Batch form&hellip;</p></div>`;
    try {
      const custRes = await api.listCustomers({ status: "ACTIVE", limit: 100 });
      customers = custRes.items ?? [];

      if (initialTicketId) {
        try {
          const res = await api.getBatchSuggestionsForTicket(initialTicketId);
          sourceTicket = res.sourceTicket ?? null;
          suggestions = res.items ?? [];
          if (sourceTicket) {
            values.customerId = sourceTicket.customerId;
            values.workLocationId = sourceTicket.workLocationId;
            selectedTicketIds.add(sourceTicket.ticketId);
            await loadLocations(sourceTicket.customerId);
          }
        } catch (err) {
          suggestionError = `${err.message} You can still create a Batch manually and add eligible Tickets later.`;
        }
      }
      render();
    } catch (err) {
      container.innerHTML = `
        <div class="error-banner" role="alert"><strong>Could not load Batch form:</strong> ${escapeHtml(err.message)}</div>
        <a href="#/batches" class="btn btn-secondary">Back to Batches</a>
      `;
    }
  }

  return load();
}
