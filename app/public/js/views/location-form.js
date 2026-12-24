import { escapeHtml, validateLocationForm } from "../validation.js";

function fieldErrorHtml(id, message) {
  return message ? `<span class="field-error" id="${id}-error" role="alert">${escapeHtml(message)}</span>` : "";
}

export function renderLocationFormHtml({
  mode = "create",
  customer = {},
  values = {},
  errors = {},
  formError = ""
}) {
  const isEdit = mode === "edit";
  const backHref = customer.customerId
    ? `#/customers/${encodeURIComponent(customer.customerId)}`
    : "#/customers";

  return `
    <nav class="breadcrumb" aria-label="Breadcrumb">
      <a href="#/customers">Customers</a>
      <span aria-hidden="true">/</span>
      <a href="${backHref}">${escapeHtml(customer.customerCode || customer.customerName || "Customer")}</a>
      <span aria-hidden="true">/</span>
      <span>${isEdit ? "Edit Work Location" : "New Work Location"}</span>
    </nav>

    <div class="page-header">
      <div>
        <h1 class="page-title">${isEdit ? "Edit Work Location" : "Add Work Location"}</h1>
        <p class="page-subtitle">Location Code must be unique within this Customer. Same code may be used by other Customers.</p>
      </div>
    </div>

    <div class="card">
      ${formError ? `<div class="error-banner" role="alert" id="location-form-error">${escapeHtml(formError)}</div>` : ""}
      <form id="location-form" novalidate>
        <div class="form-grid">
          <div class="form-group full">
            <label for="customerDisplay">Associated Customer (locked)</label>
            <input
              type="text"
              id="customerDisplay"
              readonly
              aria-readonly="true"
              value="${escapeHtml(`${customer.customerName ?? ""} (${customer.customerCode ?? ""})`.trim())}"
            />
            <span class="field-help">A Work Location belongs to exactly one Customer and cannot be reassigned to another Customer.</span>
          </div>

          <div class="form-group">
            <label for="locationName">Location Name<span class="req" aria-hidden="true">*</span></label>
            <input
              type="text"
              id="locationName"
              name="locationName"
              maxlength="150"
              required
              value="${escapeHtml(values.locationName ?? "")}"
              class="${errors.locationName ? "input-error" : ""}"
              aria-invalid="${errors.locationName ? "true" : "false"}"
              aria-describedby="${errors.locationName ? "locationName-error" : ""}"
              placeholder="e.g. Main Pit Workshop"
            />
            ${fieldErrorHtml("locationName", errors.locationName)}
          </div>

          <div class="form-group">
            <label for="locationCode">Location Code<span class="req" aria-hidden="true">*</span></label>
            <input
              type="text"
              id="locationCode"
              name="locationCode"
              maxlength="50"
              required
              value="${escapeHtml(values.locationCode ?? "")}"
              class="${errors.locationCode ? "input-error" : ""}"
              aria-invalid="${errors.locationCode ? "true" : "false"}"
              aria-describedby="locationCode-help${errors.locationCode ? " locationCode-error" : ""}"
              placeholder="e.g. SITE-01"
            />
            <span class="field-help" id="locationCode-help">Unique within this Customer (auto-uppercased on save).</span>
            ${fieldErrorHtml("locationCode", errors.locationCode)}
          </div>

          ${
            isEdit
              ? `
            <div class="form-group">
              <label for="locationStatus">Status</label>
              <select id="locationStatus" name="status">
                <option value="ACTIVE" ${values.status === "ACTIVE" ? "selected" : ""}>ACTIVE</option>
                <option value="INACTIVE" ${values.status === "INACTIVE" ? "selected" : ""}>INACTIVE (Deactivated)</option>
              </select>
              <span class="field-help">Work Locations are deactivated safely instead of being deleted.</span>
            </div>
          `
              : ""
          }

          <div class="form-group ${isEdit ? "" : "full"}">
            <label for="reason">Change Note / Reason <span class="field-help">(optional)</span></label>
            <input
              type="text"
              id="reason"
              name="reason"
              maxlength="250"
              value="${escapeHtml(values.reason ?? "")}"
              placeholder="${isEdit ? "Reason for update" : "Initial creation note"}"
            />
          </div>
        </div>

        <div class="form-actions">
          <a href="${backHref}" class="btn btn-secondary">Cancel</a>
          <button type="submit" class="btn btn-primary" id="location-save-btn">
            ${isEdit ? "Save Changes" : "Add Work Location"}
          </button>
        </div>
      </form>
    </div>
  `;
}

export function mountLocationForm({
  container,
  api,
  mode = "create",
  customerId = null,
  locationId = null,
  canWrite,
  confirmDialog,
  notify,
  onNavigate
}) {
  if (!canWrite) {
    container.innerHTML = `
      <nav class="breadcrumb"><a href="#/customers">Customers</a></nav>
      <div class="error-banner" role="alert">
        <strong>Access denied:</strong> Only Superuser accounts can create or edit Work Locations.
      </div>
      <a href="#/customers" class="btn btn-secondary">Back to Customers</a>
    `;
    return Promise.resolve();
  }

  let customer = null;
  let existing = null;
  let values = {
    locationName: "",
    locationCode: "",
    status: "ACTIVE",
    reason: ""
  };

  function draw(errors = {}, formError = "", saving = false) {
    container.innerHTML = renderLocationFormHtml({ mode, customer, values, errors, formError });
    const form = container.querySelector("#location-form");
    const saveBtn = container.querySelector("#location-save-btn");
    if (saving && saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = "Saving...";
    }

    form?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const formData = new FormData(form);
      values = {
        locationName: String(formData.get("locationName") ?? ""),
        locationCode: String(formData.get("locationCode") ?? ""),
        status: mode === "edit" ? String(formData.get("status") ?? existing.status) : "ACTIVE",
        reason: String(formData.get("reason") ?? "")
      };

      const validationErrors = validateLocationForm(values);
      if (Object.keys(validationErrors).length > 0) {
        draw(validationErrors, "Please fix the highlighted fields before saving.");
        return;
      }

      if (mode === "edit" && existing.status === "ACTIVE" && values.status === "INACTIVE") {
        const resConfirm = await confirmDialog({
          title: "Deactivate Work Location?",
          message: `Set "${values.locationName.trim()}" (${values.locationCode.trim().toUpperCase()}) to INACTIVE? It will not be deleted.`,
          confirmLabel: "Deactivate",
          danger: true
        });
        if (!resConfirm.confirmed) return;
        if (resConfirm.reason && !values.reason.trim()) {
          values.reason = resConfirm.reason;
        }
      }

      draw({}, "", true);
      try {
        if (mode === "create") {
          const res = await api.createLocation(customer.customerId, {
            locationName: values.locationName.trim(),
            locationCode: values.locationCode.trim(),
            reason: values.reason.trim() || undefined
          });
          notify(`Work Location "${res.data.locationName}" added.`, "success");
          onNavigate(`#/customers/${encodeURIComponent(customer.customerId)}`);
        } else {
          // Omit customerId — Work Location cannot be reassigned between Customers.
          const res = await api.updateLocation(locationId, {
            locationName: values.locationName.trim(),
            locationCode: values.locationCode.trim(),
            status: values.status,
            expectedVersion: existing.version,
            reason: values.reason.trim() || undefined
          });
          notify(`Work Location "${res.data.locationName}" updated.`, "success");
          onNavigate(`#/customers/${encodeURIComponent(res.data.customerId)}`);
        }
      } catch (err) {
        draw(err.fieldErrors ?? {}, err.message);
      }
    });
  }

  return (async () => {
    container.innerHTML = `<div class="state-card"><div class="spinner" aria-hidden="true"></div><p>Loading form&hellip;</p></div>`;
    try {
      if (mode === "create") {
        const custRes = await api.getCustomer(customerId);
        customer = custRes.data;
        draw();
      } else {
        const locRes = await api.getLocation(locationId);
        existing = locRes.data;
        customer = {
          customerId: existing.customerId,
          customerName: existing.customerName,
          customerCode: existing.customerCode
        };
        values = {
          locationName: existing.locationName,
          locationCode: existing.locationCode,
          status: existing.status,
          reason: ""
        };
        draw();
      }
    } catch (err) {
      container.innerHTML = `
        <nav class="breadcrumb"><a href="#/customers">Customers</a></nav>
        <div class="error-banner" role="alert"><strong>Could not load Work Location form:</strong> ${escapeHtml(err.message)}</div>
        <a href="#/customers" class="btn btn-secondary">Back to Customers</a>
      `;
    }
  })();
}
