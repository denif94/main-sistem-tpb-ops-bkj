import { escapeHtml, validateCustomerForm } from "../validation.js";

function fieldErrorHtml(id, message) {
  return message ? `<span class="field-error" id="${id}-error" role="alert">${escapeHtml(message)}</span>` : "";
}

export function renderCustomerFormHtml({ mode = "create", values = {}, errors = {}, formError = "" }) {
  const isEdit = mode === "edit";
  const backHref = isEdit && values.customerId
    ? `#/customers/${encodeURIComponent(values.customerId)}`
    : "#/customers";

  return `
    <nav class="breadcrumb" aria-label="Breadcrumb">
      <a href="#/customers">Customers</a>
      <span aria-hidden="true">/</span>
      ${isEdit && values.customerId ? `<a href="${backHref}">${escapeHtml(values.customerCode || "Customer")}</a><span aria-hidden="true">/</span><span>Edit</span>` : `<span>New Customer</span>`}
    </nav>

    <div class="page-header">
      <div>
        <h1 class="page-title">${isEdit ? "Edit Customer" : "Create Customer"}</h1>
        <p class="page-subtitle">${
          isEdit
            ? "Update customer details and PIC contacts. Customer Code cannot be modified after creation."
            : "Fields marked with * are required."
        }</p>
      </div>
    </div>

    <div class="card">
      ${formError ? `<div class="error-banner" role="alert" id="customer-form-error">${escapeHtml(formError)}</div>` : ""}
      <form id="customer-form" novalidate>
        <div class="form-grid">
          <div class="form-group">
            <label for="customerName">Customer Name<span class="req" aria-hidden="true">*</span></label>
            <input
              type="text"
              id="customerName"
              name="customerName"
              maxlength="150"
              required
              value="${escapeHtml(values.customerName ?? "")}"
              class="${errors.customerName ? "input-error" : ""}"
              aria-invalid="${errors.customerName ? "true" : "false"}"
              aria-describedby="${errors.customerName ? "customerName-error" : ""}"
              placeholder="e.g. PT Example Mining"
            />
            ${fieldErrorHtml("customerName", errors.customerName)}
          </div>

          <div class="form-group">
            <label for="customerCode">Customer Code<span class="req" aria-hidden="true">*</span></label>
            <input
              type="text"
              id="customerCode"
              name="customerCode"
              maxlength="50"
              required
              ${isEdit ? "readonly aria-readonly=\"true\"" : ""}
              value="${escapeHtml(values.customerCode ?? "")}"
              class="${errors.customerCode ? "input-error" : ""}"
              aria-invalid="${errors.customerCode ? "true" : "false"}"
              aria-describedby="customerCode-help${errors.customerCode ? " customerCode-error" : ""}"
              placeholder="e.g. CUST-TPB-01"
            />
            <span class="field-help" id="customerCode-help">${
              isEdit
                ? "Immutable: Customer Code cannot be edited after creation."
                : "Unique identifier (auto-uppercased on save). Immutable once created."
            }</span>
            ${fieldErrorHtml("customerCode", errors.customerCode)}
          </div>

          <div class="form-group">
            <label for="pic1Name">PIC1 Name<span class="req" aria-hidden="true">*</span></label>
            <input
              type="text"
              id="pic1Name"
              name="pic1Name"
              maxlength="150"
              required
              value="${escapeHtml(values.pic1Name ?? "")}"
              class="${errors.pic1Name ? "input-error" : ""}"
              aria-invalid="${errors.pic1Name ? "true" : "false"}"
              aria-describedby="${errors.pic1Name ? "pic1Name-error" : ""}"
              placeholder="Primary contact name"
            />
            ${fieldErrorHtml("pic1Name", errors.pic1Name)}
          </div>

          <div class="form-group">
            <label for="pic1Phone">PIC1 Phone<span class="req" aria-hidden="true">*</span></label>
            <input
              type="tel"
              id="pic1Phone"
              name="pic1Phone"
              maxlength="40"
              required
              value="${escapeHtml(values.pic1Phone ?? "")}"
              class="${errors.pic1Phone ? "input-error" : ""}"
              aria-invalid="${errors.pic1Phone ? "true" : "false"}"
              aria-describedby="${errors.pic1Phone ? "pic1Phone-error" : ""}"
              placeholder="e.g. +62 812 0000 0001"
            />
            ${fieldErrorHtml("pic1Phone", errors.pic1Phone)}
          </div>

          <div class="form-group">
            <label for="pic2Name">PIC2 Name <span class="field-help">(optional)</span></label>
            <input
              type="text"
              id="pic2Name"
              name="pic2Name"
              maxlength="150"
              value="${escapeHtml(values.pic2Name ?? "")}"
              class="${errors.pic2Name ? "input-error" : ""}"
              aria-invalid="${errors.pic2Name ? "true" : "false"}"
              aria-describedby="pic2-help${errors.pic2Name ? " pic2Name-error" : ""}"
              placeholder="Secondary contact name"
            />
            <span class="field-help" id="pic2-help">Enter both PIC2 Name and Phone, or leave both blank.</span>
            ${fieldErrorHtml("pic2Name", errors.pic2Name)}
          </div>

          <div class="form-group">
            <label for="pic2Phone">PIC2 Phone <span class="field-help">(required if PIC2 Name entered)</span></label>
            <input
              type="tel"
              id="pic2Phone"
              name="pic2Phone"
              maxlength="40"
              value="${escapeHtml(values.pic2Phone ?? "")}"
              class="${errors.pic2Phone ? "input-error" : ""}"
              aria-invalid="${errors.pic2Phone ? "true" : "false"}"
              aria-describedby="${errors.pic2Phone ? "pic2Phone-error" : ""}"
              placeholder="e.g. +62 812 0000 0002"
            />
            ${fieldErrorHtml("pic2Phone", errors.pic2Phone)}
          </div>

          <div class="form-group full">
            <label for="reason">Change Note / Reason <span class="field-help">(optional, recorded in audit log)</span></label>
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
          <button type="submit" class="btn btn-primary" id="customer-save-btn">
            ${isEdit ? "Save Changes" : "Create Customer"}
          </button>
        </div>
      </form>
    </div>
  `;
}

export function mountCustomerForm({ container, api, mode = "create", customerId = null, canWrite, notify, onNavigate }) {
  if (!canWrite) {
    container.innerHTML = `
      <nav class="breadcrumb"><a href="#/customers">Customers</a></nav>
      <div class="error-banner" role="alert">
        <strong>Access denied:</strong> Only Superuser accounts can create or edit Customer Master records.
      </div>
      <a href="#/customers" class="btn btn-secondary">Back to Customers</a>
    `;
    return Promise.resolve();
  }

  let existing = null;
  let values = {
    customerName: "",
    customerCode: "",
    pic1Name: "",
    pic1Phone: "",
    pic2Name: "",
    pic2Phone: "",
    reason: ""
  };

  function draw(errors = {}, formError = "", saving = false) {
    container.innerHTML = renderCustomerFormHtml({ mode, values, errors, formError });
    const form = container.querySelector("#customer-form");
    const saveBtn = container.querySelector("#customer-save-btn");
    if (saving && saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = "Saving...";
    }

    form?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const formData = new FormData(form);
      values = {
        ...values,
        customerName: String(formData.get("customerName") ?? ""),
        customerCode: mode === "edit" ? existing.customerCode : String(formData.get("customerCode") ?? ""),
        pic1Name: String(formData.get("pic1Name") ?? ""),
        pic1Phone: String(formData.get("pic1Phone") ?? ""),
        pic2Name: String(formData.get("pic2Name") ?? ""),
        pic2Phone: String(formData.get("pic2Phone") ?? ""),
        reason: String(formData.get("reason") ?? "")
      };

      const validationErrors = validateCustomerForm(values, { isEdit: mode === "edit" });
      if (Object.keys(validationErrors).length > 0) {
        draw(validationErrors, "Please fix the highlighted fields before saving.");
        return;
      }

      draw({}, "", true);
      try {
        if (mode === "create") {
          const payload = {
            customerName: values.customerName.trim(),
            customerCode: values.customerCode.trim(),
            pic1Name: values.pic1Name.trim(),
            pic1Phone: values.pic1Phone.trim(),
            pic2Name: values.pic2Name.trim() || null,
            pic2Phone: values.pic2Phone.trim() || null,
            reason: values.reason.trim() || undefined
          };
          const res = await api.createCustomer(payload);
          notify(`Customer "${res.data.customerName}" created.`, "success");
          onNavigate(`#/customers/${encodeURIComponent(res.data.customerId)}`);
        } else {
          // Omit customerCode from edit payload — immutable field.
          const payload = {
            customerName: values.customerName.trim(),
            pic1Name: values.pic1Name.trim(),
            pic1Phone: values.pic1Phone.trim(),
            pic2Name: values.pic2Name.trim() || null,
            pic2Phone: values.pic2Phone.trim() || null,
            expectedVersion: existing.version,
            reason: values.reason.trim() || undefined
          };
          const res = await api.updateCustomer(customerId, payload);
          notify(`Customer "${res.data.customerName}" updated.`, "success");
          onNavigate(`#/customers/${encodeURIComponent(res.data.customerId)}`);
        }
      } catch (err) {
        draw(err.fieldErrors ?? {}, err.message);
      }
    });
  }

  if (mode === "create") {
    draw();
    return Promise.resolve();
  }

  return (async () => {
    container.innerHTML = `<div class="state-card"><div class="spinner" aria-hidden="true"></div><p>Loading customer&hellip;</p></div>`;
    try {
      const res = await api.getCustomer(customerId);
      existing = res.data;
      values = {
        customerId: existing.customerId,
        customerName: existing.customerName,
        customerCode: existing.customerCode,
        pic1Name: existing.pic1Name,
        pic1Phone: existing.pic1Phone,
        pic2Name: existing.pic2Name ?? "",
        pic2Phone: existing.pic2Phone ?? "",
        reason: ""
      };
      draw();
    } catch (err) {
      container.innerHTML = `
        <nav class="breadcrumb"><a href="#/customers">Customers</a></nav>
        <div class="error-banner" role="alert"><strong>Could not load customer:</strong> ${escapeHtml(err.message)}</div>
        <a href="#/customers" class="btn btn-secondary">Back to Customers</a>
      `;
    }
  })();
}
