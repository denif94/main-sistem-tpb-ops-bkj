import { escapeHtml } from "../validation.js";
import { OPERATIONAL_TYPES, REPORT_CATEGORIES, validateTicketForm } from "../ticket-validation.js";

function optionsHtml(items, selected, { placeholder = null, disabledValue = null } = {}) {
  const opts = [];
  if (placeholder !== null) {
    opts.push(`<option value="">${escapeHtml(placeholder)}</option>`);
  }
  for (const item of items) {
    const value = typeof item === "string" ? item : item.value;
    const label = typeof item === "string" ? item : item.label;
    opts.push(
      `<option value="${escapeHtml(value)}" ${selected === value ? "selected" : ""} ${
        disabledValue && value === disabledValue ? "disabled" : ""
      }>${escapeHtml(label)}</option>`
    );
  }
  return opts.join("");
}

function fieldError(errors, key) {
  return errors?.[key]
    ? `<div class="field-error" id="err-${key}" role="alert">${escapeHtml(errors[key])}</div>`
    : "";
}

export function renderTicketFormHtml({
  kind = "OPERATIONAL",
  values = {},
  errors = {},
  formError = null,
  customers = [],
  locations = [],
  supervisors = [],
  actorUserId = null
}) {
  const isReport = kind === "REPORT";
  const customerOptions = customers.map((c) => ({
    value: c.customerId,
    label: `${c.customerName} (${c.customerCode})${c.status === "ACTIVE" ? "" : " [INACTIVE]"}`
  }));
  const supervisorOptions = supervisors.map((s) => ({
    value: s.userId,
    label: `${s.displayName} (${s.userId})`
  }));
  const locationOptions = locations.map((l) => ({
    value: l.workLocationId,
    label: `${l.locationName} (${l.locationCode})${l.status === "ACTIVE" ? "" : " [INACTIVE]"}`
  }));

  const operationalFields = `
    <div class="form-group">
      <label for="ticket-work-location">Work Location <span class="req" aria-hidden="true">*</span></label>
      <select id="ticket-work-location" name="workLocationId" required>
        ${optionsHtml(locationOptions, values.workLocationId ?? "", { placeholder: "Select Work Location" })}
      </select>
      <div class="field-help">Options belong to the selected Customer. Controlled Work Location only.</div>
      ${fieldError(errors, "workLocationId")}
    </div>
    <div class="form-group">
      <label for="ticket-type">Ticket Type <span class="req" aria-hidden="true">*</span></label>
      <select id="ticket-type" name="ticketType" required>
        ${optionsHtml(OPERATIONAL_TYPES, values.ticketType ?? "INSTALLATION", { placeholder: null })}
      </select>
      ${fieldError(errors, "ticketType")}
    </div>
    <div class="form-group">
      <label for="ticket-vehicle-id">Vehicle ID <span class="req" aria-hidden="true">*</span></label>
      <input
        type="text"
        id="ticket-vehicle-id"
        name="vehicleId"
        maxlength="80"
        required
        value="${escapeHtml(values.vehicleId ?? "")}"
        placeholder="Free-text Vehicle ID (e.g. DT-014)"
        aria-describedby="vehicle-help"
      />
      <div class="field-help" id="vehicle-help">Free text. No Vehicle Master exists in this MVP; no lookup or uniqueness check is applied.</div>
      ${fieldError(errors, "vehicleId")}
    </div>
    <div class="form-group">
      <label for="ticket-priority">Priority <span class="req" aria-hidden="true">*</span></label>
      <select id="ticket-priority" name="priority" required>
        <option value="NORMAL" ${(values.priority ?? "NORMAL") === "NORMAL" ? "selected" : ""}>NORMAL</option>
        <option value="URGENT" ${values.priority === "URGENT" ? "selected" : ""}>URGENT</option>
      </select>
      <div class="field-help">Queue ordering never sorts by priority. Revision first, then oldest Ticket, then Ticket ID.</div>
      ${fieldError(errors, "priority")}
    </div>
  `;

  const reportFields = `
    <div class="form-group">
      <label for="ticket-report-title">Report Title <span class="req" aria-hidden="true">*</span></label>
      <input type="text" id="ticket-report-title" name="reportTitle" maxlength="200" required value="${escapeHtml(
        values.reportTitle ?? ""
      )}" />
      ${fieldError(errors, "reportTitle")}
    </div>
    <div class="form-group">
      <label for="ticket-report-category">Report Category <span class="req" aria-hidden="true">*</span></label>
      <select id="ticket-report-category" name="reportCategory" required>
        ${optionsHtml(REPORT_CATEGORIES, values.reportCategory ?? "DAILY", { placeholder: null })}
      </select>
      ${fieldError(errors, "reportCategory")}
    </div>
    <div class="form-group form-row">
      <div>
        <label for="ticket-period-start">Period Start (WITA) <span class="req" aria-hidden="true">*</span></label>
        <input type="date" id="ticket-period-start" name="periodStart" required value="${escapeHtml(
          values.periodStart ?? ""
        )}" />
        ${fieldError(errors, "periodStart")}
      </div>
      <div>
        <label for="ticket-period-end">Period End (WITA) <span class="req" aria-hidden="true">*</span></label>
        <input type="date" id="ticket-period-end" name="periodEnd" required value="${escapeHtml(
          values.periodEnd ?? ""
        )}" />
        ${fieldError(errors, "periodEnd")}
      </div>
    </div>
    <div class="form-group form-row">
      <div>
        <label for="ticket-requestor-name">Requestor Name (optional)</label>
        <input type="text" id="ticket-requestor-name" name="requestorName" maxlength="200" value="${escapeHtml(
          values.requestorName ?? ""
        )}" />
      </div>
      <div>
        <label for="ticket-requestor-contact">Requestor Contact (optional)</label>
        <input type="text" id="ticket-requestor-contact" name="requestorContact" maxlength="200" value="${escapeHtml(
          values.requestorContact ?? ""
        )}" />
      </div>
    </div>
    <div class="form-group">
      <label for="ticket-request-source">Request Source / Details (optional)</label>
      <input type="text" id="ticket-request-source" name="requestSource" maxlength="200" value="${escapeHtml(
        values.requestSource ?? ""
      )}" />
    </div>
    <div class="info-note">Report Ticket requires Customer only as its operational association. Vehicle ID and Work Location are not required and not requested.</div>
  `;

  return `
    <nav class="breadcrumb" aria-label="Breadcrumb">
      <a href="#/tickets">Tickets</a>
      <span aria-hidden="true">/</span>
      <span>Create</span>
    </nav>
    <div class="page-header">
      <div>
        <h1 class="page-title">Create Ticket</h1>
        <p class="page-subtitle">Online creation only. The server allocates the official Ticket reference TPB-TKT-YYYY-NNNNNN.</p>
      </div>
    </div>

    <div class="ticket-kind-switch" role="group" aria-label="Ticket kind">
      <a href="#/tickets/new?kind=OPERATIONAL" class="kind-option ${!isReport ? "active" : ""}" id="kind-operational">Operational Ticket</a>
      <a href="#/tickets/new?kind=REPORT" class="kind-option ${isReport ? "active" : ""}" id="kind-report">Report Ticket</a>
    </div>

    ${
      formError
        ? `<div class="error-banner" id="ticket-form-error" role="alert"><strong>Could not create Ticket:</strong> ${escapeHtml(
            formError
          )}</div>`
        : ""
    }

    <form id="ticket-create-form" class="card ticket-form" novalidate>
      <div class="form-group">
        <label for="ticket-customer">Customer <span class="req" aria-hidden="true">*</span></label>
        <select id="ticket-customer" name="customerId" required>
          ${optionsHtml(customerOptions, values.customerId ?? "", { placeholder: "Select Customer" })}
        </select>
        ${fieldError(errors, "customerId")}
      </div>

      ${isReport ? reportFields : operationalFields}

      <div class="form-group">
        <label for="ticket-summary">Summary / Work Description <span class="req" aria-hidden="true">*</span></label>
        <textarea id="ticket-summary" name="summary" rows="3" maxlength="2000" required>${escapeHtml(
          values.summary ?? ""
        )}</textarea>
        ${fieldError(errors, "summary")}
      </div>

      <div class="form-group">
        <label for="ticket-verifier">Supervisor / Verifier <span class="req" aria-hidden="true">*</span></label>
        <select id="ticket-verifier" name="verifierUserId" required>
          ${optionsHtml(supervisorOptions, values.verifierUserId ?? "", {
            placeholder: "Select Supervisor",
            disabledValue: actorUserId
          })}
        </select>
        <div class="field-help">Selected at creation. The verifier must be independent of the creator and execution owner. No self-verification.</div>
        ${fieldError(errors, "verifierUserId")}
      </div>

      <div class="form-actions">
        <button type="submit" class="btn btn-primary" id="btn-submit-ticket">Create Ticket</button>
        <a href="#/tickets" class="btn btn-secondary">Cancel</a>
        <span class="field-help">Online only. If connection fails, no official reference is created.</span>
      </div>
    </form>
  `;
}

export function mountTicketForm({ container, api, kind = "OPERATIONAL", notify, onNavigate, actorUserId }) {
  let customers = [];
  let supervisors = [];
  let locations = [];
  let values = {};
  let errors = {};
  let formError = null;

  function collectValues() {
    const v = {
      customerId: container.querySelector("#ticket-customer")?.value ?? "",
      summary: container.querySelector("#ticket-summary")?.value ?? "",
      verifierUserId: container.querySelector("#ticket-verifier")?.value ?? ""
    };
    if (kind === "REPORT") {
      v.reportTitle = container.querySelector("#ticket-report-title")?.value ?? "";
      v.reportCategory = container.querySelector("#ticket-report-category")?.value ?? "DAILY";
      v.periodStart = container.querySelector("#ticket-period-start")?.value ?? "";
      v.periodEnd = container.querySelector("#ticket-period-end")?.value ?? "";
      v.requestorName = container.querySelector("#ticket-requestor-name")?.value ?? "";
      v.requestorContact = container.querySelector("#ticket-requestor-contact")?.value ?? "";
      v.requestSource = container.querySelector("#ticket-request-source")?.value ?? "";
    } else {
      v.workLocationId = container.querySelector("#ticket-work-location")?.value ?? "";
      v.ticketType = container.querySelector("#ticket-type")?.value ?? "";
      v.vehicleId = container.querySelector("#ticket-vehicle-id")?.value ?? "";
      v.priority = container.querySelector("#ticket-priority")?.value ?? "NORMAL";
    }
    return v;
  }

  function render() {
    container.innerHTML = renderTicketFormHtml({
      kind,
      values,
      errors,
      formError,
      customers,
      locations,
      supervisors,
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

  async function bind() {
    const customerSelect = container.querySelector("#ticket-customer");
    customerSelect?.addEventListener("change", async () => {
      if (kind !== "OPERATIONAL") return;
      values = collectValues();
      await loadLocations(values.customerId);
      render();
    });

    container.querySelector("#ticket-create-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      values = collectValues();
      errors = validateTicketForm(values, kind);
      formError = null;
      if (Object.keys(errors).length > 0) {
        render();
        return;
      }
      const submitBtn = container.querySelector("#btn-submit-ticket");
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = "Creating…";
      }
      const payload =
        kind === "REPORT"
          ? {
              ticketKind: "REPORT",
              customerId: values.customerId,
              reportTitle: values.reportTitle.trim(),
              reportingCategory: values.reportCategory,
              reportingPeriod: {
                startDate: values.periodStart,
                endDate: values.periodEnd
              },
              ...(values.requestorName.trim() ? { requestorName: values.requestorName.trim() } : {}),
              ...(values.requestorContact.trim() ? { requestorContact: values.requestorContact.trim() } : {}),
              ...(values.requestSource.trim() ? { requestSource: values.requestSource.trim() } : {}),
              summary: values.summary.trim(),
              verifierUserId: values.verifierUserId
            }
          : {
              ticketKind: "OPERATIONAL",
              customerId: values.customerId,
              workLocationId: values.workLocationId,
              ticketType: values.ticketType,
              vehicleId: values.vehicleId.trim(),
              priority: values.priority,
              summary: values.summary.trim(),
              verifierUserId: values.verifierUserId
            };
      try {
        const res = await api.createTicket(payload);
        notify?.(`Ticket ${res.entity?.ticketRef ?? res.entity?.id} created (QUEUED).`, "success");
        onNavigate?.(`#/tickets/${encodeURIComponent(res.entity.id)}`);
      } catch (err) {
        errors = err.fieldErrors ?? {};
        formError = err.message;
        render();
      }
    });
  }

  async function load() {
    container.innerHTML = `<div class="state-card"><div class="spinner" aria-hidden="true"></div><p>Loading Ticket form&hellip;</p></div>`;
    try {
      const [custRes, supRes] = await Promise.all([
        api.listCustomers({ status: "ACTIVE", limit: 100 }),
        api.listSupervisors()
      ]);
      customers = custRes.items ?? [];
      supervisors = supRes.items ?? [];
      const defaultVerifier = supervisors.find((s) => s.userId !== actorUserId)?.userId ?? "";
      values = { verifierUserId: defaultVerifier, priority: "NORMAL", ticketType: "INSTALLATION", reportCategory: "DAILY" };
      if (kind === "REPORT") {
        const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date());
        values.periodStart = today;
        values.periodEnd = today;
      }
      render();
    } catch (err) {
      container.innerHTML = `
        <div class="error-banner" role="alert"><strong>Could not load Ticket form:</strong> ${escapeHtml(err.message)}</div>
        <a href="#/tickets" class="btn btn-secondary">Back to Tickets</a>
      `;
    }
  }

  return load();
}
