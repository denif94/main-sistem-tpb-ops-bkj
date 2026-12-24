import { escapeHtml } from "../validation.js";

function statusBadge(status) {
  const isActive = status === "ACTIVE";
  return `<span class="badge ${isActive ? "badge-active" : "badge-inactive"}">${isActive ? "ACTIVE" : "INACTIVE"}</span>`;
}

export function renderCustomerListHtml({ items = [], total = 0, search = "", statusFilter = "ALL", canWrite = false }) {
  const headerHtml = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Customer Master</h1>
        <p class="page-subtitle">Manage PT TPB customers, PIC contacts, and associated work locations.</p>
      </div>
      <div class="header-actions">
        ${
          canWrite
            ? `<a href="#/customers/new" class="btn btn-primary" id="btn-new-customer">+ New Customer</a>`
            : `<span class="field-help">Read-only role (Superuser required to edit)</span>`
        }
      </div>
    </div>
  `;

  const toolbarHtml = `
    <form class="toolbar" id="customer-search-form" role="search">
      <div class="search-box">
        <input
          type="search"
          id="customer-search-input"
          value="${escapeHtml(search)}"
          placeholder="Search customer name, code, or PIC1..."
          aria-label="Search customers"
        />
        <button type="submit" class="btn btn-secondary">Search</button>
      </div>
      <select id="customer-status-filter" aria-label="Filter by customer status">
        <option value="ALL" ${statusFilter === "ALL" ? "selected" : ""}>All statuses</option>
        <option value="ACTIVE" ${statusFilter === "ACTIVE" ? "selected" : ""}>Active only</option>
        <option value="INACTIVE" ${statusFilter === "INACTIVE" ? "selected" : ""}>Inactive / Archived</option>
      </select>
    </form>
  `;

  if (!items.length) {
    const emptyMsg = search.trim() || statusFilter !== "ALL"
      ? "No customers match your current search or status filter."
      : "No customers have been created yet.";
    return `
      ${headerHtml}
      <div class="card">
        ${toolbarHtml}
        <div class="state-card" id="customer-empty-state">
          <h2>No Customers Found</h2>
          <p>${escapeHtml(emptyMsg)}</p>
          ${
            canWrite && !search.trim() && statusFilter === "ALL"
              ? `<p><a href="#/customers/new" class="btn btn-primary">Create First Customer</a></p>`
              : search.trim() || statusFilter !== "ALL"
                ? `<p><button type="button" class="btn btn-secondary" id="btn-reset-filters">Reset Filters</button></p>`
                : ""
          }
        </div>
      </div>
    `;
  }

  const tableRows = items
    .map(
      (c) => `
      <tr>
        <td>
          <a href="#/customers/${encodeURIComponent(c.customerId)}"><strong>${escapeHtml(c.customerName)}</strong></a>
        </td>
        <td><span class="code-chip">${escapeHtml(c.customerCode)}</span></td>
        <td>${escapeHtml(c.pic1Name)}</td>
        <td>${escapeHtml(c.pic1Phone)}</td>
        <td><span class="badge badge-count">${Number(c.workLocationCount ?? 0)}</span></td>
        <td>${statusBadge(c.status)}</td>
        <td>
          <a href="#/customers/${encodeURIComponent(c.customerId)}" class="btn btn-secondary btn-sm">View</a>
        </td>
      </tr>
    `
    )
    .join("");

  const mobileCards = items
    .map(
      (c) => `
      <article class="item-card">
        <div class="item-card-head">
          <div>
            <strong><a href="#/customers/${encodeURIComponent(c.customerId)}">${escapeHtml(c.customerName)}</a></strong>
            <div><span class="code-chip">${escapeHtml(c.customerCode)}</span></div>
          </div>
          ${statusBadge(c.status)}
        </div>
        <div class="item-card-meta">
          <div><span class="label">PIC1 Name</span>${escapeHtml(c.pic1Name)}</div>
          <div><span class="label">PIC1 Phone</span>${escapeHtml(c.pic1Phone)}</div>
          <div><span class="label">Work Locations</span><span class="badge badge-count">${Number(c.workLocationCount ?? 0)}</span></div>
        </div>
        <a href="#/customers/${encodeURIComponent(c.customerId)}" class="btn btn-secondary btn-sm">View Details</a>
      </article>
    `
    )
    .join("");

  return `
    ${headerHtml}
    <div class="card">
      ${toolbarHtml}
      <p class="field-help" style="margin: 0 0 0.75rem;">Showing ${items.length} of ${total} customer(s).</p>
      <div class="table-wrap desktop-table">
        <table>
          <thead>
            <tr>
              <th>Customer Name</th>
              <th>Customer Code</th>
              <th>PIC1 Name</th>
              <th>PIC1 Phone</th>
              <th>Locations</th>
              <th>Status</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>${tableRows}</tbody>
        </table>
      </div>
      <div class="mobile-cards">${mobileCards}</div>
    </div>
  `;
}

export function mountCustomerList({ container, api, canWrite, state, onNavigate }) {
  async function load() {
    container.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">Customer Master</h1>
          <p class="page-subtitle">Manage PT TPB customers, PIC contacts, and associated work locations.</p>
        </div>
      </div>
      <div class="state-card" id="customer-loading-state">
        <div class="spinner" aria-hidden="true"></div>
        <p>Loading customers&hellip;</p>
      </div>
    `;

    try {
      const result = await api.listCustomers({
        q: state.customerSearch,
        status: state.customerStatusFilter
      });
      container.innerHTML = renderCustomerListHtml({
        items: result.items ?? [],
        total: result.total ?? 0,
        search: state.customerSearch,
        statusFilter: state.customerStatusFilter,
        canWrite
      });

      const form = container.querySelector("#customer-search-form");
      const input = container.querySelector("#customer-search-input");
      const statusSelect = container.querySelector("#customer-status-filter");
      const resetBtn = container.querySelector("#btn-reset-filters");

      form?.addEventListener("submit", (e) => {
        e.preventDefault();
        state.customerSearch = input?.value ?? "";
        load();
      });

      statusSelect?.addEventListener("change", () => {
        state.customerStatusFilter = statusSelect.value;
        load();
      });

      resetBtn?.addEventListener("click", () => {
        state.customerSearch = "";
        state.customerStatusFilter = "ALL";
        load();
      });
    } catch (err) {
      container.innerHTML = `
        <div class="page-header">
          <div><h1 class="page-title">Customer Master</h1></div>
        </div>
        <div class="error-banner" role="alert" id="customer-error-state">
          <strong>Could not load customers:</strong> ${escapeHtml(err.message)}
          ${err.correlationId ? `<div class="field-help">Ref: ${escapeHtml(err.correlationId)}</div>` : ""}
        </div>
        <button type="button" class="btn btn-secondary" id="btn-retry-customers">Retry</button>
      `;
      container.querySelector("#btn-retry-customers")?.addEventListener("click", load);
      if (err.status === 401 && onNavigate) {
        // Leave error visible with clear explanation
      }
    }
  }

  return load();
}
