import { escapeHtml } from "../validation.js";

export function renderProfileHtml({ user, error = null, message = null }) {
  const locations = user.assignedLocations ?? [];
  const locationsHtml = locations.length
    ? `<ul>${locations
        .map(
          (l) =>
            `<li>${escapeHtml(l.locationName ?? l.workLocationId)} (${escapeHtml(l.locationCode ?? "")})</li>`
        )
        .join("")}</ul>`
    : `<p class="field-help">${user.scopeAll ? "Global access (Superuser)" : "No Work Location assigned yet."}</p>`;
  return `
    <div class="page-header">
      <div>
        <h1 class="page-title">My Profile</h1>
        <p class="page-subtitle">Own account information. You cannot change your own role, scope, or account status.</p>
      </div>
    </div>
    ${error ? `<div class="error-banner" role="alert">${escapeHtml(error)}</div>` : ""}
    ${message ? `<div class="info-note" role="status" id="profile-message">${escapeHtml(message)}</div>` : ""}
    <section class="card" id="profile-card">
      <h2 class="card-title">Profile</h2>
      <div class="detail-grid">
        <div class="detail-item"><span class="detail-label">Display Name</span><span class="detail-value">${escapeHtml(user.displayName)}</span></div>
        <div class="detail-item"><span class="detail-label">Username</span><span class="detail-value">${escapeHtml(user.username ?? "—")}</span></div>
        <div class="detail-item"><span class="detail-label">Role</span><span class="detail-value">${escapeHtml(user.role)}</span></div>
        <div class="detail-item"><span class="detail-label">Account Status</span><span class="detail-value">${escapeHtml(user.status)}</span></div>
        <div class="detail-item"><span class="detail-label">Employee Number</span><span class="detail-value">${escapeHtml(user.employeeNumber ?? "—")}</span></div>
        <div class="detail-item"><span class="detail-label">Title / Position</span><span class="detail-value">${escapeHtml(user.positionTitle ?? "—")}</span></div>
        <div class="detail-item"><span class="detail-label">Join Date</span><span class="detail-value">${escapeHtml(user.joinDate ?? "—")}</span></div>
        <div class="detail-item"><span class="detail-label">Profile Photo</span><span class="detail-value">${user.profilePhotoRef ? escapeHtml(user.profilePhotoRef) : "No photo reference"}</span></div>
        <div class="detail-item"><span class="detail-label">Assigned Work Locations</span><span class="detail-value">${locationsHtml}</span></div>
      </div>
    </section>
    <section class="card" aria-labelledby="change-password-heading">
      <h2 class="card-title" id="change-password-heading">Change Password</h2>
      <form id="change-password-form" class="form-stack">
        <div class="form-group">
          <label for="current-password">Current Password</label>
          <input id="current-password" name="currentPassword" type="password" autocomplete="current-password" required maxlength="128" />
        </div>
        <div class="form-group">
          <label for="new-password">New Password</label>
          <input id="new-password" name="newPassword" type="password" autocomplete="new-password" required maxlength="128" />
          <div class="field-help">At least 8 characters with at least one letter and one number. Other sessions are signed out.</div>
        </div>
        <div class="header-actions">
          <button type="submit" class="btn btn-primary" id="change-password-submit">Change Password</button>
        </div>
      </form>
    </section>
  `;
}

export function mountProfile({ container, api, user }) {
  function render(message = null, error = null) {
    container.innerHTML = renderProfileHtml({ user, message, error });
    container.querySelector("#change-password-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const currentPassword = container.querySelector("#current-password")?.value ?? "";
      const newPassword = container.querySelector("#new-password")?.value ?? "";
      const btn = container.querySelector("#change-password-submit");
      if (btn) btn.disabled = true;
      try {
        await api.changePassword({ currentPassword, newPassword });
        render("Password changed. Other sessions were signed out.", null);
      } catch (err) {
        render(null, err.message || "Could not change password.");
      }
    });
  }
  render();
}
