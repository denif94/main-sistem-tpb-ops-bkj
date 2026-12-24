import { escapeHtml, formatWita } from "../validation.js";

function statusBadge(status) {
  const isActive = status === "ACTIVE";
  return `<span class="badge ${isActive ? "badge-active" : "badge-inactive"}">${isActive ? "ACTIVE" : "INACTIVE"}</span>`;
}

export function renderCustomerDetailHtml({ customer, canWrite = false }) {
  const locations = customer.workLocations ?? [];
  const picHistory = customer.picHistory ?? [];
  const auditEvents = customer.auditEvents ?? [];
  const isActive = customer.status === "ACTIVE";

  const locationsBody = !locations.length
    ? `
      <div class="state-card" id="locations-empty-state">
        <h3>No Work Locations Yet</h3>
        <p>Add a controlled Work Location under this Customer.</p>
        ${
          canWrite
            ? `<p><a href="#/customers/${encodeURIComponent(customer.customerId)}/locations/new" class="btn btn-primary">+ Add Work Location</a></p>`
            : ""
        }
      </div>
    `
    : `
      <div class="table-wrap desktop-table">
        <table>
          <thead>
            <tr>
              <th>Location Name</th>
              <th>Location Code</th>
              <th>Status</th>
              <th>Updated</th>
              ${canWrite ? "<th>Action</th>" : ""}
            </tr>
          </thead>
          <tbody>
            ${locations
              .map(
                (loc) => `
              <tr>
                <td><strong>${escapeHtml(loc.locationName)}</strong></td>
                <td><span class="code-chip">${escapeHtml(loc.locationCode)}</span></td>
                <td>${statusBadge(loc.status)}</td>
                <td>${escapeHtml(formatWita(loc.updatedAt))}</td>
                ${
                  canWrite
                    ? `<td><a href="#/locations/${encodeURIComponent(loc.workLocationId)}/edit" class="btn btn-secondary btn-sm">Edit</a></td>`
                    : ""
                }
              </tr>
            `
              )
              .join("")}
          </tbody>
        </table>
      </div>
      <div class="mobile-cards">
        ${locations
          .map(
            (loc) => `
          <article class="item-card">
            <div class="item-card-head">
              <div>
                <strong>${escapeHtml(loc.locationName)}</strong>
                <div><span class="code-chip">${escapeHtml(loc.locationCode)}</span></div>
              </div>
              ${statusBadge(loc.status)}
            </div>
            <div class="field-help" style="margin-bottom:0.65rem;">Updated: ${escapeHtml(formatWita(loc.updatedAt))}</div>
            ${
              canWrite
                ? `<a href="#/locations/${encodeURIComponent(loc.workLocationId)}/edit" class="btn btn-secondary btn-sm">Edit Location</a>`
                : ""
            }
          </article>
        `
          )
          .join("")}
      </div>
    `;

  const picHistoryHtml = picHistory.length
    ? `
      <details class="history-panel">
        <summary>PIC Contact History (${picHistory.length})</summary>
        <div class="table-wrap" style="margin-top:0.6rem;">
          <table>
            <thead>
              <tr>
                <th>Ver</th>
                <th>PIC1</th>
                <th>PIC2</th>
                <th>Changed By</th>
                <th>When (WITA)</th>
              </tr>
            </thead>
            <tbody>
              ${picHistory
                .map(
                  (h) => `
                <tr>
                  <td>v${Number(h.version)}</td>
                  <td>${escapeHtml(h.pic1Name)} (${escapeHtml(h.pic1Phone)})</td>
                  <td>${h.pic2Name ? `${escapeHtml(h.pic2Name)} (${escapeHtml(h.pic2Phone)})` : "—"}</td>
                  <td>${escapeHtml(h.changedBy)}</td>
                  <td>${escapeHtml(formatWita(h.occurredAt))}</td>
                </tr>
              `
                )
                .join("")}
            </tbody>
          </table>
        </div>
      </details>
    `
    : "";

  const auditHtml = auditEvents.length
    ? `
      <details class="history-panel">
        <summary>Audit Trail (${auditEvents.length})</summary>
        <div class="table-wrap" style="margin-top:0.6rem;">
          <table>
            <thead>
              <tr>
                <th>Action</th>
                <th>Actor</th>
                <th>Version</th>
                <th>Reason</th>
                <th>When (WITA)</th>
              </tr>
            </thead>
            <tbody>
              ${auditEvents
                .map(
                  (ev) => `
                <tr>
                  <td><span class="code-chip">${escapeHtml(ev.actionCode)}</span></td>
                  <td>${escapeHtml(ev.actorUserId)} (${escapeHtml(ev.actorRole)})</td>
                  <td>${ev.priorVersion ? `v${ev.priorVersion} → ` : ""}v${ev.newVersion ?? "—"}</td>
                  <td>${escapeHtml(ev.reasonText ?? "—")}</td>
                  <td>${escapeHtml(formatWita(ev.occurredAt))}</td>
                </tr>
              `
                )
                .join("")}
            </tbody>
          </table>
        </div>
      </details>
    `
    : "";

  return `
    <nav class="breadcrumb" aria-label="Breadcrumb">
      <a href="#/customers">Customers</a>
      <span aria-hidden="true">/</span>
      <span>${escapeHtml(customer.customerCode)}</span>
    </nav>

    <div class="page-header">
      <div>
        <h1 class="page-title">${escapeHtml(customer.customerName)}</h1>
        <p class="page-subtitle">
          <span class="code-chip">${escapeHtml(customer.customerCode)}</span>
          ${statusBadge(customer.status)}
          <span class="field-help">Version v${Number(customer.version)}</span>
        </p>
      </div>
      <div class="header-actions">
        ${
          canWrite
            ? `
          <a href="#/customers/${encodeURIComponent(customer.customerId)}/edit" class="btn btn-secondary">Edit Customer</a>
          <button
            type="button"
            class="btn ${isActive ? "btn-danger" : "btn-success"}"
            id="btn-toggle-customer-status"
          >${isActive ? "Archive Customer" : "Reactivate Customer"}</button>
        `
            : ""
        }
      </div>
    </div>

    <section class="card" aria-labelledby="cust-info-heading">
      <h2 id="cust-info-heading" class="card-title" style="margin-bottom:0.85rem;">Customer Information</h2>
      <div class="detail-grid">
        <div class="detail-item">
          <span class="detail-label">Customer Name</span>
          <span class="detail-value">${escapeHtml(customer.customerName)}</span>
        </div>
        <div class="detail-item">
          <span class="detail-label">Customer Code (Immutable)</span>
          <span class="detail-value"><span class="code-chip">${escapeHtml(customer.customerCode)}</span></span>
        </div>
        <div class="detail-item">
          <span class="detail-label">PIC1 Name</span>
          <span class="detail-value">${escapeHtml(customer.pic1Name)}</span>
        </div>
        <div class="detail-item">
          <span class="detail-label">PIC1 Phone</span>
          <span class="detail-value">${escapeHtml(customer.pic1Phone)}</span>
        </div>
        <div class="detail-item">
          <span class="detail-label">PIC2 Name</span>
          <span class="detail-value">${customer.pic2Name ? escapeHtml(customer.pic2Name) : "—"}</span>
        </div>
        <div class="detail-item">
          <span class="detail-label">PIC2 Phone</span>
          <span class="detail-value">${customer.pic2Phone ? escapeHtml(customer.pic2Phone) : "—"}</span>
        </div>
        <div class="detail-item">
          <span class="detail-label">Work Locations</span>
          <span class="detail-value"><span class="badge badge-count">${Number(customer.workLocationCount ?? locations.length)}</span></span>
        </div>
        <div class="detail-item">
          <span class="detail-label">Last Updated</span>
          <span class="detail-value">${escapeHtml(formatWita(customer.updatedAt))}</span>
        </div>
      </div>
      <div class="info-note">
        <strong>Device counts note:</strong> Active GPS and Dashcam unit counts are derived strictly from validated device records in the future Device Master module. Manual editable counts and combined dismantle-history fields are intentionally omitted.
      </div>
      ${picHistoryHtml}
      ${auditHtml}
    </section>

    <section class="card" aria-labelledby="work-locations-heading">
      <div class="card-header">
        <div>
          <h2 id="work-locations-heading" class="card-title">Associated Work Locations</h2>
          <p class="field-help" style="margin:0.15rem 0 0;">Location Code is unique within this Customer and cannot be reassigned to another Customer.</p>
        </div>
        ${
          canWrite
            ? `<a href="#/customers/${encodeURIComponent(customer.customerId)}/locations/new" class="btn btn-primary btn-sm" id="btn-add-location">+ Add Work Location</a>`
            : ""
        }
      </div>
      ${locationsBody}
    </section>
  `;
}

export function mountCustomerDetail({ container, api, customerId, canWrite, confirmDialog, notify }) {
  async function load() {
    container.innerHTML = `
      <div class="state-card">
        <div class="spinner" aria-hidden="true"></div>
        <p>Loading customer details&hellip;</p>
      </div>
    `;

    try {
      const res = await api.getCustomer(customerId);
      const customer = res.data;
      container.innerHTML = renderCustomerDetailHtml({ customer, canWrite });

      const toggleBtn = container.querySelector("#btn-toggle-customer-status");
      toggleBtn?.addEventListener("click", async () => {
        const archiving = customer.status === "ACTIVE";
        const result = await confirmDialog({
          title: archiving ? "Archive Customer?" : "Reactivate Customer?",
          message: archiving
            ? `Set "${customer.customerName}" (${customer.customerCode}) to INACTIVE? Operational history and associated Work Locations are preserved (no records are deleted).`
            : `Restore "${customer.customerName}" (${customer.customerCode}) to ACTIVE status?`,
          confirmLabel: archiving ? "Archive Customer" : "Reactivate Customer",
          danger: archiving
        });
        if (!result.confirmed) return;

        toggleBtn.disabled = true;
        try {
          await api.updateCustomer(customer.customerId, {
            status: archiving ? "INACTIVE" : "ACTIVE",
            expectedVersion: customer.version,
            reason: result.reason || (archiving ? "Archived by Superuser" : "Reactivated by Superuser")
          });
          notify(archiving ? "Customer archived (INACTIVE)." : "Customer reactivated (ACTIVE).", "success");
          await load();
        } catch (err) {
          toggleBtn.disabled = false;
          notify(err.message, "error");
        }
      });
    } catch (err) {
      container.innerHTML = `
        <nav class="breadcrumb"><a href="#/customers">Customers</a></nav>
        <div class="error-banner" role="alert">
          <strong>Could not load customer:</strong> ${escapeHtml(err.message)}
        </div>
        <a href="#/customers" class="btn btn-secondary">Back to Customers</a>
      `;
    }
  }

  return load();
}
