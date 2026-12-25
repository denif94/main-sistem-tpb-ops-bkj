import { escapeHtml, formatWita } from "../validation.js";
import { loadAllLocations, renderLocationCheckboxesHtml } from "./user-locations.js";

function statusBadge(status) {
  const cls = status === "ACTIVE" ? "badge-active" : "badge-inactive";
  return `<span class="badge ${cls}">${escapeHtml(status)}</span>`;
}

export function renderUserDetailHtml({ user, locations = [], allowed = true, activation = null, error = null }) {
  if (!allowed) {
    return `
      <div class="page-header"><div><h1 class="page-title">Access Denied</h1></div></div>
      <div class="state-card" id="access-denied-state"><p>Only Superuser accounts can view user details.</p></div>
    `;
  }
  const activeIds = (user.locationScopes ?? []).map((s) => s.workLocationId);
  const historyRows = (user.scopeHistory ?? [])
    .map(
      (s) => `
      <tr>
        <td>${escapeHtml(s.locationName ?? s.workLocationId)} (${escapeHtml(s.locationCode ?? "")})</td>
        <td>${escapeHtml(s.customerName ?? "—")}</td>
        <td>${statusBadge(s.status)}</td>
        <td>${escapeHtml(formatWita(s.validFrom))}</td>
        <td>${s.validUntil ? escapeHtml(formatWita(s.validUntil)) : "—"}</td>
        <td>${escapeHtml(s.reasonCode)}</td>
      </tr>`
    )
    .join("");
  return `
    <nav class="breadcrumb"><a href="#/admin/users">Users</a><span aria-hidden="true">/</span><span>${escapeHtml(user.username)}</span></nav>
    ${error ? `<div class="error-banner" role="alert">${escapeHtml(error)}</div>` : ""}
    <div class="page-header">
      <div>
        <h1 class="page-title">${escapeHtml(user.displayName)}</h1>
        <p class="page-subtitle"><span class="code-chip">${escapeHtml(user.username)}</span> ${statusBadge(user.status)} <span class="field-help">Version v${Number(user.version)}</span></p>
      </div>
      <div class="header-actions">
        <a href="#/admin/users/${encodeURIComponent(user.userId)}/edit" class="btn btn-secondary" id="btn-edit-user">Edit User</a>
        <button type="button" class="btn btn-secondary" id="btn-issue-activation">Issue Activation Code</button>
        <button type="button" class="btn ${user.status === "ACTIVE" ? "btn-danger" : "btn-success"}" id="btn-toggle-user-status">${user.status === "ACTIVE" ? "Deactivate Account" : "Reactivate Account"}</button>
      </div>
    </div>
    ${
      activation
        ? `<div class="info-note" role="status" id="activation-code-panel">
            <strong>Activation code (shown once, expires ${escapeHtml(formatWita(activation.expiresAt))}):</strong>
            <div><span class="code-chip" id="activation-code-value">${escapeHtml(activation.activationCode)}</span></div>
            <div class="field-help">Deliver this code through an approved private channel. It is not stored in plaintext and cannot be shown again.</div>
          </div>`
        : ""
    }
    <section class="card">
      <h2 class="card-title">Account Information</h2>
      <div class="detail-grid">
        <div class="detail-item"><span class="detail-label">Username</span><span class="detail-value">${escapeHtml(user.username)}</span></div>
        <div class="detail-item"><span class="detail-label">Role</span><span class="detail-value">${escapeHtml(user.role)}</span></div>
        <div class="detail-item"><span class="detail-label">Status</span><span class="detail-value">${statusBadge(user.status)}</span></div>
        <div class="detail-item"><span class="detail-label">Employee Number</span><span class="detail-value">${escapeHtml(user.employeeNumber ?? "—")}</span></div>
        <div class="detail-item"><span class="detail-label">Title / Position</span><span class="detail-value">${escapeHtml(user.positionTitle ?? "—")}</span></div>
        <div class="detail-item"><span class="detail-label">Join Date</span><span class="detail-value">${escapeHtml(user.joinDate ?? "—")}</span></div>
        <div class="detail-item"><span class="detail-label">Profile Photo</span><span class="detail-value">${user.profilePhotoRef ? escapeHtml(user.profilePhotoRef) : "—"}</span></div>
        <div class="detail-item"><span class="detail-label">Password Set</span><span class="detail-value">${user.credentials?.hasPassword ? `Yes (${escapeHtml(formatWita(user.credentials.passwordChangedAt))})` : "No — activation pending"}</span></div>
      </div>
    </section>
    <section class="card" aria-labelledby="scope-heading">
      <h2 class="card-title" id="scope-heading">Work Location Access</h2>
      <p class="field-help">${
        user.role === "SUPERUSER"
          ? "Superuser has global access. Explicit scopes are optional but recorded when assigned."
          : "This account can access only the checked Work Locations. Role alone never grants global access."
      }</p>
      <form id="user-scope-form" class="form-stack">
        ${renderLocationCheckboxesHtml(locations, activeIds)}
        <div class="form-group">
          <label for="scope-reason">Reason (saved to audit log)</label>
          <input id="scope-reason" type="text" maxlength="250" placeholder="Optional reason for scope change" />
        </div>
        <div class="header-actions">
          <button type="submit" class="btn btn-primary" id="btn-save-scopes">Save Work Location Access</button>
        </div>
      </form>
    </section>
    <section class="card">
      <h2 class="card-title">Scope History (${(user.scopeHistory ?? []).length})</h2>
      ${
        historyRows
          ? `<div class="table-wrap"><table>
              <thead><tr><th>Work Location</th><th>Customer</th><th>Status</th><th>Valid From</th><th>Valid Until</th><th>Reason Code</th></tr></thead>
              <tbody>${historyRows}</tbody>
            </table></div>`
          : `<div class="state-card"><p>No Work Location scopes recorded yet.</p></div>`
      }
    </section>
  `;
}

export function mountUserDetail({ container, api, userId, allowed, notify }) {
  let activation = null;

  async function load() {
    if (!allowed) {
      container.innerHTML = renderUserDetailHtml({ allowed: false });
      return;
    }
    container.innerHTML = `<div class="state-card"><div class="spinner"></div><p>Loading user&hellip;</p></div>`;
    try {
      const [userRes, locations] = await Promise.all([api.getUser(userId), loadAllLocations(api)]);
      const user = userRes.data;
      container.innerHTML = renderUserDetailHtml({ user, locations, allowed, activation });
      bind(user, locations);
    } catch (err) {
      container.innerHTML = renderUserDetailHtml({
        user: { displayName: "User", username: "", status: "INACTIVE", version: 1, role: "", locationScopes: [], scopeHistory: [] },
        allowed: true,
        error: err.message || "Could not load user."
      });
    }
  }

  function bind(user, locations) {
    container.querySelector("#btn-issue-activation")?.addEventListener("click", async () => {
      try {
        const res = await api.issueActivationCode(userId);
        activation = res.data;
        notify?.("Activation code issued. Copy it now; it is shown once.", "success");
        await load();
      } catch (err) {
        notify?.(err.message || "Could not issue activation code.", "error");
      }
    });

    container.querySelector("#btn-toggle-user-status")?.addEventListener("click", async () => {
      const nextStatus = user.status === "ACTIVE" ? "INACTIVE" : "ACTIVE";
      try {
        await api.updateUser(userId, {
          status: nextStatus,
          expectedVersion: user.version,
          reason: nextStatus === "INACTIVE" ? "Deactivated by Superuser" : "Reactivated by Superuser"
        });
        notify?.(`User ${nextStatus === "INACTIVE" ? "deactivated" : "reactivated"}. Sessions are revoked when inactive.`, "success");
        await load();
      } catch (err) {
        notify?.(err.message || "Could not change status.", "error");
      }
    });

    container.querySelector("#user-scope-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const form = e.currentTarget;
      const formData = new FormData(form);
      const workLocationIds = formData.getAll("workLocationIds").map(String);
      const reason = String(formData.get("scope-reason") ?? "").trim();
      try {
        await api.setUserLocationScopes(userId, {
          workLocationIds,
          reason: reason || undefined
        });
        notify?.("Work Location access updated.", "success");
        await load();
      } catch (err) {
        notify?.(err.message || "Could not update Work Location access.", "error");
      }
    });
  }

  return load();
}
