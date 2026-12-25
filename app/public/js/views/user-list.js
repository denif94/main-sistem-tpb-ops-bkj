import { escapeHtml } from "../validation.js";
import { USER_ROLES, USER_STATUSES } from "../user-validation.js";

function roleOptions(selected) {
  return [
    `<option value="ALL" ${selected === "ALL" ? "selected" : ""}>All roles</option>`,
    ...USER_ROLES.map(
      (r) => `<option value="${r}" ${selected === r ? "selected" : ""}>${r}</option>`
    )
  ].join("");
}

function statusOptions(selected) {
  return [
    `<option value="ALL" ${selected === "ALL" ? "selected" : ""}>All statuses</option>`,
    ...USER_STATUSES.map(
      (s) => `<option value="${s}" ${selected === s ? "selected" : ""}>${s}</option>`
    )
  ].join("");
}

export function renderUserListHtml({ items = [], total = 0, filters = {}, allowed = true, error = null }) {
  if (!allowed) {
    return `
      <div class="page-header"><div><h1 class="page-title">Users</h1></div></div>
      <div class="state-card" id="access-denied-state">
        <h2>Access Denied</h2>
        <p>Only Superuser accounts can manage users, roles, and location scopes.</p>
      </div>
    `;
  }
  if (error) {
    return `
      <div class="page-header"><div><h1 class="page-title">Users</h1></div></div>
      <div class="error-banner" role="alert" id="user-error-state">${escapeHtml(error)}</div>
    `;
  }
  const rows = items
    .map(
      (u) => `
      <tr>
        <td><a href="#/admin/users/${encodeURIComponent(u.userId)}"><strong>${escapeHtml(u.displayName)}</strong></a></td>
        <td>${escapeHtml(u.username)}</td>
        <td>${escapeHtml(u.employeeNumber ?? "—")}</td>
        <td>${escapeHtml(u.role)}</td>
        <td><span class="badge ${u.status === "ACTIVE" ? "badge-active" : "badge-inactive"}">${escapeHtml(u.status)}</span></td>
        <td>${Number(u.scopeCount ?? 0)}</td>
        <td>
          <a href="#/admin/users/${encodeURIComponent(u.userId)}" class="btn btn-secondary btn-sm">View</a>
          <a href="#/admin/users/${encodeURIComponent(u.userId)}/edit" class="btn btn-secondary btn-sm">Edit</a>
        </td>
      </tr>`
    )
    .join("");
  const cards = items
    .map(
      (u) => `
      <article class="item-card">
        <div class="item-card-head">
          <div><strong><a href="#/admin/users/${encodeURIComponent(u.userId)}">${escapeHtml(u.displayName)}</a></strong>
          <div class="field-help">${escapeHtml(u.username)}</div></div>
          <span class="badge ${u.status === "ACTIVE" ? "badge-active" : "badge-inactive"}">${escapeHtml(u.status)}</span>
        </div>
        <div class="item-card-meta">
          <div><span class="label">Role</span>${escapeHtml(u.role)}</div>
          <div><span class="label">Employee Number</span>${escapeHtml(u.employeeNumber ?? "—")}</div>
          <div><span class="label">Locations</span>${Number(u.scopeCount ?? 0)}</div>
        </div>
        <a href="#/admin/users/${encodeURIComponent(u.userId)}" class="btn btn-secondary btn-sm">View User</a>
      </article>`
    )
    .join("");

  return `
    <div class="page-header">
      <div>
        <h1 class="page-title">Users</h1>
        <p class="page-subtitle">User accounts, roles, account status, and Work Location scopes. Superuser only.</p>
      </div>
      <div class="header-actions">
        <a href="#/admin/users/new" class="btn btn-primary" id="btn-new-user">+ New User</a>
      </div>
    </div>
    <div class="card">
      <form class="toolbar toolbar-wrap" id="user-filter-form">
        <input type="search" id="user-search" value="${escapeHtml(filters.q ?? "")}" placeholder="Search name, username, employee number..." aria-label="Search users" />
        <select id="user-role" aria-label="Filter by role">${roleOptions(filters.role ?? "ALL")}</select>
        <select id="user-status" aria-label="Filter by status">${statusOptions(filters.status ?? "ALL")}</select>
        <button type="submit" class="btn btn-secondary">Apply</button>
      </form>
      <p class="field-help">Showing ${items.length} of ${total} user(s).</p>
      ${
        items.length
          ? `<div class="table-wrap desktop-table"><table>
              <thead><tr><th>Display Name</th><th>Username</th><th>Employee Number</th><th>Role</th><th>Status</th><th>Locations</th><th>Action</th></tr></thead>
              <tbody>${rows}</tbody>
            </table></div><div class="mobile-cards">${cards}</div>`
          : `<div class="state-card" id="user-empty-state"><h2>No Users Found</h2><p>No accounts match the current filter.</p></div>`
      }
    </div>
  `;
}

export function mountUserList({ container, api, allowed, state }) {
  async function load() {
    if (!allowed) {
      container.innerHTML = renderUserListHtml({ allowed: false });
      return;
    }
    const filters = state.userFilters ?? { q: "", role: "ALL", status: "ALL" };
    state.userFilters = filters;
    try {
      const res = await api.listUsers(filters);
      container.innerHTML = renderUserListHtml({
        items: res.items ?? [],
        total: res.total ?? 0,
        filters,
        allowed: true
      });
      container.querySelector("#user-filter-form")?.addEventListener("submit", (e) => {
        e.preventDefault();
        state.userFilters = {
          q: container.querySelector("#user-search")?.value ?? "",
          role: container.querySelector("#user-role")?.value ?? "ALL",
          status: container.querySelector("#user-status")?.value ?? "ALL"
        };
        load();
      });
    } catch (err) {
      container.innerHTML = renderUserListHtml({ allowed: true, error: err.message || "Could not load users." });
    }
  }
  return load();
}
