import { escapeHtml, formatWita } from "../validation.js";
import { BATCH_STATUSES, BATCH_STATUS_LABELS } from "../batch-validation.js";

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

function customerOptionsHtml(customers, selected) {
  return [
    `<option value="">All customers</option>`,
    ...customers.map(
      (c) =>
        `<option value="${escapeHtml(c.customerId)}" ${selected === c.customerId ? "selected" : ""}>${escapeHtml(
          c.customerName
        )} (${escapeHtml(c.customerCode)})</option>`
    )
  ].join("");
}

function statusOptionsHtml(selected) {
  return [
    `<option value="ALL" ${(selected || "ALL") === "ALL" ? "selected" : ""}>All statuses</option>`,
    ...BATCH_STATUSES.map(
      (s) => `<option value="${escapeHtml(s.value)}" ${selected === s.value ? "selected" : ""}>${escapeHtml(s.label)}</option>`
    )
  ].join("");
}

function pageHeaderHtml(canCreate) {
  return `
    <div class="page-header">
      <div>
        <h1 class="page-title">Mobilization Batches</h1>
        <p class="page-subtitle">One Batch is one physical trip for one Customer and one exact Work Location. Ticket claim and Batch membership are separate.</p>
      </div>
      <div class="header-actions">
        ${
          canCreate
            ? `<a href="#/batches/new" class="btn btn-primary" id="btn-new-batch">+ Create Batch</a>`
            : `<span class="field-help">Read-only monitoring role</span>`
        }
      </div>
    </div>
  `;
}

export function renderBatchListHtml({
  items = [],
  total = null,
  nextOffset = null,
  filters = { status: "ALL", customerId: "" },
  customers = [],
  canCreate = false,
  loading = false,
  error = null
}) {
  if (loading) {
    return `
      ${pageHeaderHtml(canCreate)}
      <div class="state-card" id="batch-list-loading" role="status">
        <div class="spinner" aria-hidden="true"></div>
        <p>Loading Mobilization Batches&hellip;</p>
      </div>
    `;
  }
  if (error) {
    return `
      ${pageHeaderHtml(canCreate)}
      <div class="error-banner" role="alert" id="batch-list-error">
        <strong>Could not load Batches:</strong> ${escapeHtml(error.message ?? "Unknown error")}
        ${error.correlationId ? `<div class="field-help">Ref: ${escapeHtml(error.correlationId)}</div>` : ""}
      </div>
      <button type="button" class="btn btn-secondary" id="btn-retry-batches">Retry</button>
    `;
  }

  const toolbar = `
    <form class="toolbar toolbar-wrap" id="batch-filter-form">
      <select id="batch-filter-status" aria-label="Filter Batches by status">
        ${statusOptionsHtml(filters.status ?? "ALL")}
      </select>
      <select id="batch-filter-customer" aria-label="Filter Batches by customer">
        ${customerOptionsHtml(customers, filters.customerId ?? "")}
      </select>
      <button type="submit" class="btn btn-secondary">Apply Filter</button>
      <button type="button" class="btn btn-secondary" id="btn-reset-batch-filter">Reset</button>
    </form>
  `;

  if (!items.length) {
    return `
      ${pageHeaderHtml(canCreate)}
      <div class="card">
        ${toolbar}
        <div class="state-card" id="batch-empty-state">
          <h2>No Mobilization Batches Found</h2>
          <p>Create a Batch when a physical trip is planned, or reset the filter.</p>
          ${canCreate ? `<p><a href="#/batches/new" class="btn btn-primary">Create Batch</a></p>` : ""}
        </div>
      </div>
    `;
  }

  const rows = items
    .map(
      (b) => `
      <tr>
        <td><a href="#/batches/${encodeURIComponent(b.batchId)}"><strong>${escapeHtml(b.batchRef)}</strong></a></td>
        <td>${escapeHtml(b.customerName ?? "—")}</td>
        <td>${escapeHtml(b.workLocationName ?? "—")}</td>
        <td>${escapeHtml(b.picUserId ?? "—")}</td>
        <td>${statusBadge(b.status)}</td>
        <td>${Number(b.activeMemberCount ?? 0)} active / ${Number(b.membershipCount ?? 0)} total</td>
        <td>${Number(b.closedTicketCount ?? 0)} closed, ${Number(b.cancelledTicketCount ?? 0)} cancelled</td>
        <td>${escapeHtml(formatWita(b.updatedAt))}</td>
        <td><a href="#/batches/${encodeURIComponent(b.batchId)}" class="btn btn-secondary btn-sm">Open</a></td>
      </tr>`
    )
    .join("");

  const cards = items
    .map(
      (b) => `
      <article class="item-card batch-card">
        <div class="item-card-head">
          <div>
            <strong><a href="#/batches/${encodeURIComponent(b.batchId)}">${escapeHtml(b.batchRef)}</a></strong>
            <div class="field-help">${escapeHtml(b.customerName ?? "—")} &middot; ${escapeHtml(b.workLocationName ?? "—")}</div>
          </div>
          ${statusBadge(b.status)}
        </div>
        <div class="item-card-meta">
          <div><span class="label">PIC</span>${escapeHtml(b.picUserId ?? "—")}</div>
          <div><span class="label">Tickets</span>${Number(b.activeMemberCount ?? 0)} active / ${Number(b.membershipCount ?? 0)} total</div>
          <div><span class="label">Progress</span>${Number(b.closedTicketCount ?? 0)} closed, ${Number(b.cancelledTicketCount ?? 0)} cancelled</div>
          <div><span class="label">Updated (WITA)</span>${escapeHtml(formatWita(b.updatedAt))}</div>
        </div>
        <a href="#/batches/${encodeURIComponent(b.batchId)}" class="btn btn-secondary btn-sm">Open Batch</a>
      </article>`
    )
    .join("");

  const hasMore = nextOffset !== null && nextOffset !== undefined;
  return `
    ${pageHeaderHtml(canCreate)}
    <div class="card">
      ${toolbar}
      <p class="field-help" style="margin:0 0 0.75rem;">${escapeHtml(
        total !== null ? `Showing ${items.length} of ${total} Batch(es).` : `Showing ${items.length} Batch(es).`
      )}</p>
      <div class="table-wrap desktop-table">
        <table>
          <thead>
            <tr>
              <th>Batch Ref</th>
              <th>Customer</th>
              <th>Work Location</th>
              <th>PIC</th>
              <th>Status</th>
              <th>Membership</th>
              <th>Progress</th>
              <th>Updated (WITA)</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <div class="mobile-cards">${cards}</div>
      ${
        hasMore
          ? `<div class="load-more-row"><button type="button" class="btn btn-secondary" id="btn-load-more-batches">Load more Batches</button></div>`
          : ""
      }
    </div>
  `;
}

export function mountBatchList({ container, api, state, canCreate }) {
  let items = [];

  async function loadCustomers() {
    try {
      const res = await api.listCustomers({ limit: 100 });
      return res.items ?? [];
    } catch {
      return [];
    }
  }

  async function loadInitial() {
    container.innerHTML = renderBatchListHtml({ canCreate, loading: true, filters: state.batchFilters });
    try {
      const customers = await loadCustomers();
      const filters = state.batchFilters ?? { status: "ALL", customerId: "" };
      state.batchFilters = filters;
      const res = await api.listBatches({ ...filters, limit: 20, offset: 0 });
      items = res.items ?? [];
      container.innerHTML = renderBatchListHtml({
        items,
        total: res.total ?? items.length,
        nextOffset: res.nextOffset ?? null,
        filters,
        customers,
        canCreate
      });
      bind(customers, filters);
    } catch (err) {
      container.innerHTML = renderBatchListHtml({ canCreate, error: err });
      container.querySelector("#btn-retry-batches")?.addEventListener("click", loadInitial);
    }
  }

  function bind(customers, filters) {
    container.querySelector("#batch-filter-form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      state.batchFilters = {
        status: container.querySelector("#batch-filter-status")?.value ?? "ALL",
        customerId: container.querySelector("#batch-filter-customer")?.value ?? ""
      };
      loadInitial();
    });
    container.querySelector("#btn-reset-batch-filter")?.addEventListener("click", () => {
      state.batchFilters = { status: "ALL", customerId: "" };
      loadInitial();
    });
    container.querySelector("#btn-load-more-batches")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = "Loading…";
      try {
        const res = await api.listBatches({ ...filters, limit: 20, offset: items.length });
        items = [...items, ...(res.items ?? [])];
        container.innerHTML = renderBatchListHtml({
          items,
          total: res.total ?? items.length,
          nextOffset: res.nextOffset ?? null,
          filters,
          customers,
          canCreate
        });
        bind(customers, filters);
      } catch {
        btn.disabled = false;
        btn.textContent = "Load more Batches";
      }
    });
  }

  return loadInitial();
}
