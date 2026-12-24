import { escapeHtml, formatWita } from "../validation.js";
import { OPERATIONAL_TYPES, TICKET_STATUS_LABELS } from "../ticket-validation.js";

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

function typeOptionsHtml(selected) {
  return [
    `<option value="">All ticket types</option>`,
    ...OPERATIONAL_TYPES.map(
      (t) =>
        `<option value="${escapeHtml(t.value)}" ${selected === t.value ? "selected" : ""}>${escapeHtml(t.label)}</option>`
    ),
    `<option value="REPORT" ${selected === "REPORT" ? "selected" : ""}>Report Ticket</option>`
  ].join("");
}

function tabsHtml(mode) {
  const tab = (key, href, label) =>
    `<a href="${href}" class="tab-link ${mode === key ? "active" : ""}" ${
      mode === key ? 'aria-current="page"' : ""
    }>${label}</a>`;
  return `
    <nav class="ticket-tabs" aria-label="Ticket views">
      ${tab("queue", "#/tickets", "Ticket Queue")}
      ${tab("mine", "#/tickets/mine", "My Work")}
      ${tab("history", "#/tickets/history", "Closed / History")}
    </nav>
  `;
}

function pageHeaderHtml(mode, canCreate) {
  const titles = {
    queue: ["Ticket Queue", "Actionable Tickets: REVISION first, then oldest Ticket, then Ticket ID."],
    mine: ["My Work", "Tickets currently claimed, executed, or awaiting your verification."],
    history: ["Closed / History", "Completed (CLOSED) and cancelled (CANCELLED) Tickets. No hard delete exists."]
  };
  const [title, subtitle] = titles[mode] ?? titles.queue;
  return `
    <div class="page-header">
      <div>
        <h1 class="page-title">${title}</h1>
        <p class="page-subtitle">${subtitle}</p>
      </div>
      <div class="header-actions">
        ${
          canCreate
            ? `<a href="#/tickets/new" class="btn btn-primary" id="btn-new-ticket">+ Create Ticket</a>`
            : `<span class="field-help">Read-only monitoring role</span>`
        }
      </div>
    </div>
    ${tabsHtml(mode)}
  `;
}

export function renderTicketListHtml({
  mode = "queue",
  items = [],
  total = null,
  nextCursor = null,
  nextOffset = null,
  filters = {},
  customers = [],
  canCreate = false,
  loading = false,
  error = null
}) {
  if (loading) {
    return `
      ${pageHeaderHtml(mode, canCreate)}
      <div class="state-card" id="ticket-loading-state" role="status">
        <div class="spinner" aria-hidden="true"></div>
        <p>Loading Tickets&hellip;</p>
      </div>
    `;
  }

  if (error) {
    return `
      ${pageHeaderHtml(mode, canCreate)}
      <div class="error-banner" role="alert" id="ticket-error-state">
        <strong>Could not load Tickets:</strong> ${escapeHtml(error.message ?? "Unknown error")}
        ${error.correlationId ? `<div class="field-help">Ref: ${escapeHtml(error.correlationId)}</div>` : ""}
      </div>
      <button type="button" class="btn btn-secondary" id="btn-retry-tickets">Retry</button>
    `;
  }

  let toolbarHtml = "";
  if (mode === "queue") {
    toolbarHtml = `
      <form class="toolbar" id="ticket-filter-form">
        <label for="ticket-filter-customer" class="field-help">Filter by Customer</label>
        <select id="ticket-filter-customer" aria-label="Filter queue by customer">
          ${customerOptionsHtml(customers, filters.customerId ?? "")}
        </select>
        <button type="submit" class="btn btn-secondary">Apply Filter</button>
        ${
          filters.customerId
            ? `<button type="button" class="btn btn-secondary" id="btn-reset-ticket-filter">Reset</button>`
            : ""
        }
      </form>
      <p class="field-help">Fixed page size 10. Queue contains REVISION, QUEUED and PENDING only.</p>
    `;
  } else if (mode === "history") {
    toolbarHtml = `
      <form class="toolbar toolbar-wrap" id="ticket-history-form">
        <select id="history-status" aria-label="Filter history by status">
          <option value="ALL" ${(filters.status ?? "ALL") === "ALL" ? "selected" : ""}>CLOSED and CANCELLED</option>
          <option value="CLOSED" ${filters.status === "CLOSED" ? "selected" : ""}>CLOSED</option>
          <option value="CANCELLED" ${filters.status === "CANCELLED" ? "selected" : ""}>CANCELLED</option>
        </select>
        <select id="history-type" aria-label="Filter history by ticket type">
          ${typeOptionsHtml(filters.ticketType ?? "")}
        </select>
        <select id="history-customer" aria-label="Filter history by customer">
          ${customerOptionsHtml(customers, filters.customerId ?? "")}
        </select>
        <input
          type="search"
          id="history-search"
          value="${escapeHtml(filters.q ?? "")}"
          placeholder="Search ticket ref, vehicle, summary, customer..."
          aria-label="Search history"
        />
        <button type="submit" class="btn btn-secondary">Search</button>
        <button type="button" class="btn btn-secondary" id="btn-reset-history">Reset</button>
      </form>
    `;
  }

  if (!items.length) {
    const emptyText =
      mode === "queue"
        ? "No actionable Tickets are waiting in the queue."
        : mode === "mine"
          ? "You have no claimed, in-progress, or verification Tickets."
          : "No CLOSED or CANCELLED Tickets match the filter.";
    return `
      ${pageHeaderHtml(mode, canCreate)}
      <div class="card">
        ${toolbarHtml}
        <div class="state-card" id="ticket-empty-state">
          <h2>No Tickets Found</h2>
          <p>${escapeHtml(emptyText)}</p>
          ${canCreate ? `<p><a href="#/tickets/new" class="btn btn-primary">Create Ticket</a></p>` : ""}
        </div>
      </div>
    `;
  }

  const rows = items
    .map(
      (t) => `
      <tr>
        <td><a href="#/tickets/${encodeURIComponent(t.ticketId)}"><strong>${escapeHtml(t.ticketRef)}</strong></a></td>
        <td>${escapeHtml(t.ticketTypeLabel ?? t.ticketType)}</td>
        <td>${escapeHtml(t.customerName ?? "—")}</td>
        <td>${
          t.workLocationName
            ? escapeHtml(t.workLocationName)
            : `<span class="field-help">No work location</span>`
        }</td>
        <td>${t.vehicleId ? `<span class="code-chip">${escapeHtml(t.vehicleId)}</span>` : "—"}</td>
        <td>${statusBadge(t.status)}</td>
        <td>${escapeHtml(formatWita(t.createdAt))}</td>
        <td>${escapeHtml(t.verifierDisplayName ?? t.verifierUserId ?? "—")}</td>
        <td><a href="#/tickets/${encodeURIComponent(t.ticketId)}" class="btn btn-secondary btn-sm">Open</a></td>
      </tr>
    `
    )
    .join("");

  const cards = items
    .map(
      (t) => `
      <article class="item-card ticket-card">
        <div class="item-card-head">
          <div>
            <strong><a href="#/tickets/${encodeURIComponent(t.ticketId)}">${escapeHtml(t.ticketRef)}</a></strong>
            <div class="field-help">${escapeHtml(t.ticketTypeLabel ?? t.ticketType)}</div>
          </div>
          ${statusBadge(t.status)}
        </div>
        <div class="item-card-meta">
          <div><span class="label">Customer</span>${escapeHtml(t.customerName ?? "—")}</div>
          <div><span class="label">Work Location</span>${
            t.workLocationName ? escapeHtml(t.workLocationName) : "No work location"
          }</div>
          <div><span class="label">Vehicle ID</span>${t.vehicleId ? escapeHtml(t.vehicleId) : "—"}</div>
          <div><span class="label">Created (WITA)</span>${escapeHtml(formatWita(t.createdAt))}</div>
          <div><span class="label">Verifier</span>${escapeHtml(t.verifierDisplayName ?? t.verifierUserId ?? "—")}</div>
        </div>
        <a href="#/tickets/${encodeURIComponent(t.ticketId)}" class="btn btn-secondary btn-sm">Open Ticket</a>
      </article>
    `
    )
    .join("");

  const hasMore = mode === "history" ? nextOffset !== null && nextOffset !== undefined : Boolean(nextCursor);
  const countLine =
    mode === "history" && total !== null
      ? `Showing ${items.length} of ${total} Ticket(s).`
      : `Showing ${items.length} Ticket(s).`;

  return `
    ${pageHeaderHtml(mode, canCreate)}
    <div class="card">
      ${toolbarHtml}
      <p class="field-help" style="margin: 0 0 0.75rem;">${escapeHtml(countLine)}</p>
      <div class="table-wrap desktop-table">
        <table>
          <thead>
            <tr>
              <th>Ticket Ref</th>
              <th>Type</th>
              <th>Customer</th>
              <th>Work Location</th>
              <th>Vehicle ID</th>
              <th>Status</th>
              <th>Created (WITA)</th>
              <th>Selected Supervisor</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <div class="mobile-cards">${cards}</div>
      ${
        hasMore
          ? `<div class="load-more-row"><button type="button" class="btn btn-secondary" id="btn-load-more-tickets">Load next 10</button></div>`
          : ""
      }
    </div>
  `;
}

export function mountTicketList({ container, api, mode = "queue", state, canCreate, onNavigate }) {
  let queueItems = [];
  let queueNextCursor = null;
  let historyItems = [];

  async function loadCustomers() {
    try {
      const res = await api.listCustomers({ limit: 100 });
      return res.items ?? [];
    } catch {
      return [];
    }
  }

  async function loadInitial() {
    container.innerHTML = renderTicketListHtml({ mode, canCreate, loading: true, filters: state.ticketFilters });
    try {
      const customers = await loadCustomers();
      if (mode === "queue") {
        const filters = state.ticketQueueFilters ?? { customerId: "" };
        state.ticketQueueFilters = filters;
        const res = await api.listTickets({ customerId: filters.customerId });
        queueItems = res.items ?? [];
        queueNextCursor = res.nextCursor ?? null;
        container.innerHTML = renderTicketListHtml({
          mode,
          items: queueItems,
          nextCursor: queueNextCursor,
          filters,
          customers,
          canCreate
        });
        bindQueue(customers);
      } else if (mode === "mine") {
        const res = await api.listMyTickets();
        container.innerHTML = renderTicketListHtml({
          mode,
          items: res.items ?? [],
          customers,
          canCreate
        });
      } else {
        const filters = state.ticketHistoryFilters ?? {
          status: "ALL",
          ticketType: "",
          customerId: "",
          q: ""
        };
        state.ticketHistoryFilters = filters;
        const res = await api.listTicketHistory({ ...filters, limit: 20, offset: 0 });
        historyItems = res.items ?? [];
        container.innerHTML = renderTicketListHtml({
          mode,
          items: historyItems,
          total: res.total ?? historyItems.length,
          nextOffset: res.nextOffset ?? null,
          filters,
          customers,
          canCreate
        });
        bindHistory(customers, filters);
      }
    } catch (err) {
      container.innerHTML = renderTicketListHtml({ mode, canCreate, error: err });
      container.querySelector("#btn-retry-tickets")?.addEventListener("click", loadInitial);
    }
  }

  function bindQueue(customers) {
    const form = container.querySelector("#ticket-filter-form");
    form?.addEventListener("submit", (e) => {
      e.preventDefault();
      state.ticketQueueFilters = {
        customerId: container.querySelector("#ticket-filter-customer")?.value ?? ""
      };
      loadInitial();
    });
    container.querySelector("#btn-reset-ticket-filter")?.addEventListener("click", () => {
      state.ticketQueueFilters = { customerId: "" };
      loadInitial();
    });
    container.querySelector("#btn-load-more-tickets")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = "Loading…";
      try {
        const filters = state.ticketQueueFilters ?? { customerId: "" };
        const res = await api.listTickets({ customerId: filters.customerId, cursor: queueNextCursor });
        queueItems = [...queueItems, ...(res.items ?? [])];
        queueNextCursor = res.nextCursor ?? null;
        container.innerHTML = renderTicketListHtml({
          mode: "queue",
          items: queueItems,
          nextCursor: queueNextCursor,
          filters,
          customers,
          canCreate
        });
        bindQueue(customers);
      } catch (err) {
        btn.disabled = false;
        btn.textContent = "Load next 10";
        onNavigate?.("#/tickets");
      }
    });
  }

  function bindHistory(customers, filters) {
    container.querySelector("#ticket-history-form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      state.ticketHistoryFilters = {
        status: container.querySelector("#history-status")?.value ?? "ALL",
        ticketType: container.querySelector("#history-type")?.value ?? "",
        customerId: container.querySelector("#history-customer")?.value ?? "",
        q: container.querySelector("#history-search")?.value ?? ""
      };
      loadInitial();
    });
    container.querySelector("#btn-reset-history")?.addEventListener("click", () => {
      state.ticketHistoryFilters = { status: "ALL", ticketType: "", customerId: "", q: "" };
      loadInitial();
    });
    container.querySelector("#btn-load-more-tickets")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = "Loading…";
      try {
        const res = await api.listTicketHistory({
          ...filters,
          q: filters.q ?? "",
          limit: 20,
          offset: historyItems.length
        });
        historyItems = [...historyItems, ...(res.items ?? [])];
        container.innerHTML = renderTicketListHtml({
          mode: "history",
          items: historyItems,
          total: res.total ?? historyItems.length,
          nextOffset: res.nextOffset ?? null,
          filters,
          customers,
          canCreate
        });
        bindHistory(customers, filters);
      } catch (err) {
        btn.disabled = false;
        btn.textContent = "Load next 10";
      }
    });
  }

  return loadInitial();
}
