import { escapeHtml } from "../validation.js";
import { USER_ROLES, USER_STATUSES, ROLE_LABELS, validateUserForm } from "../user-validation.js";
import { loadAllLocations, renderLocationCheckboxesHtml } from "./user-locations.js";

function roleSelectHtml(selected) {
  return USER_ROLES.map(
    (r) =>
      `<option value="${r}" ${selected === r ? "selected" : ""}>${escapeHtml(ROLE_LABELS[r])} (${r})</option>`
  ).join("");
}

function statusSelectHtml(selected) {
  return USER_STATUSES.map(
    (s) => `<option value="${s}" ${selected === s ? "selected" : ""}>${s}</option>`
  ).join("");
}

export function renderUserFormHtml({ mode, values = {}, errors = {}, formError = null, locations = [], allowed = true }) {
  if (!allowed) {
    return `
      <div class="page-header"><div><h1 class="page-title">Access Denied</h1></div></div>
      <div class="state-card" id="access-denied-state"><p>Only Superuser accounts can manage users.</p></div>
    `;
  }
  const isEdit = mode === "edit";
  const err = (field) => (errors[field] ? `<div class="field-error" role="alert">${escapeHtml(errors[field])}</div>` : "");
  return `
    <nav class="breadcrumb"><a href="#/admin/users">Users</a><span aria-hidden="true">/</span><span>${isEdit ? "Edit User" : "New User"}</span></nav>
    <div class="page-header">
      <div>
        <h1 class="page-title">${isEdit ? "Edit User" : "Create User"}</h1>
        <p class="page-subtitle">${isEdit ? "Edit profile, role, and account status. Manage Work Location scopes on the user detail page." : "Create an account. Issue an activation code after creation so the user sets their own password."}</p>
      </div>
    </div>
    ${formError ? `<div class="error-banner" role="alert" id="user-form-error">${escapeHtml(formError)}</div>` : ""}
    <section class="card">
      <form id="user-form" class="form-stack">
        <div class="form-group">
          <label for="user-username">Username *</label>
          <input id="user-username" name="username" type="text" maxlength="80" value="${escapeHtml(values.username ?? "")}" ${isEdit ? 'readonly aria-readonly="true"' : ""} />
          ${err("username")}
        </div>
        <div class="form-group">
          <label for="user-display-name">Display Name *</label>
          <input id="user-display-name" name="displayName" type="text" maxlength="150" value="${escapeHtml(values.displayName ?? "")}" />
          ${err("displayName")}
        </div>
        <div class="form-group">
          <label for="user-employee-number">Employee Number</label>
          <input id="user-employee-number" name="employeeNumber" type="text" maxlength="50" value="${escapeHtml(values.employeeNumber ?? "")}" />
          ${err("employeeNumber")}
        </div>
        <div class="form-group">
          <label for="user-position-title">Title / Position</label>
          <input id="user-position-title" name="positionTitle" type="text" maxlength="100" value="${escapeHtml(values.positionTitle ?? "")}" />
          ${err("positionTitle")}
        </div>
        <div class="form-group">
          <label for="user-join-date">Join Date</label>
          <input id="user-join-date" name="joinDate" type="date" value="${escapeHtml(values.joinDate ?? "")}" />
          ${err("joinDate")}
        </div>
        <div class="form-group">
          <label for="user-profile-photo">Profile Photo Reference</label>
          <input id="user-profile-photo" name="profilePhotoRef" type="text" maxlength="300" value="${escapeHtml(values.profilePhotoRef ?? "")}" placeholder="Interim reference string (no upload yet)" />
          ${err("profilePhotoRef")}
        </div>
        <div class="form-group">
          <label for="user-role">Role *</label>
          <select id="user-role" name="role">${roleSelectHtml(values.role ?? "TECHNICIAN")}</select>
          ${err("role")}
        </div>
        <div class="form-group">
          <label for="user-status">Account Status *</label>
          <select id="user-status" name="status">${statusSelectHtml(values.status ?? "ACTIVE")}</select>
          ${err("status")}
        </div>
        ${
          isEdit
            ? ""
            : `<div class="form-group">
                <label>Assigned Work Locations</label>
                ${renderLocationCheckboxesHtml(locations, values.workLocationIds ?? [])}
                ${err("workLocationIds")}
                <div class="field-help">Superuser has global access. Other roles can access only assigned Work Locations. Multiple assignments are allowed.</div>
              </div>`
        }
        <div class="form-group">
          <label for="user-reason">Reason (saved to audit log)</label>
          <input id="user-reason" name="reason" type="text" maxlength="250" value="${escapeHtml(values.reason ?? "")}" />
        </div>
        <div class="header-actions">
          <a href="#/admin/users" class="btn btn-secondary">Cancel</a>
          <button type="submit" class="btn btn-primary" id="user-save-btn">${isEdit ? "Save Changes" : "Create User"}</button>
        </div>
      </form>
    </section>
  `;
}

export function mountUserForm({ container, api, mode, userId = null, allowed, notify, onNavigate }) {
  async function init() {
    if (!allowed) {
      container.innerHTML = renderUserFormHtml({ mode, allowed: false });
      return;
    }
    container.innerHTML = `<div class="state-card"><div class="spinner"></div><p>Loading user form&hellip;</p></div>`;
    try {
      const [locations, existing] = await Promise.all([
        loadAllLocations(api),
        mode === "edit" ? api.getUser(userId) : Promise.resolve(null)
      ]);
      const user = existing?.data ?? null;
      const values = user
        ? {
            username: user.username,
            displayName: user.displayName,
            employeeNumber: user.employeeNumber ?? "",
            positionTitle: user.positionTitle ?? "",
            joinDate: user.joinDate ?? "",
            profilePhotoRef: user.profilePhotoRef ?? "",
            role: user.role,
            status: user.status
          }
        : { role: "TECHNICIAN", status: "ACTIVE" };

      function render(errors = {}, formError = null, currentValues = values) {
        container.innerHTML = renderUserFormHtml({
          mode,
          values: currentValues,
          errors,
          formError,
          locations,
          allowed
        });
        const form = container.querySelector("#user-form");
        form?.addEventListener("submit", async (e) => {
          e.preventDefault();
          const formData = new FormData(form);
          const payloadValues = {
            username: String(formData.get("username") ?? "").trim(),
            displayName: String(formData.get("displayName") ?? "").trim(),
            employeeNumber: String(formData.get("employeeNumber") ?? "").trim(),
            positionTitle: String(formData.get("positionTitle") ?? "").trim(),
            joinDate: String(formData.get("joinDate") ?? "").trim(),
            profilePhotoRef: String(formData.get("profilePhotoRef") ?? "").trim(),
            role: String(formData.get("role") ?? "").toUpperCase(),
            status: String(formData.get("status") ?? "").toUpperCase(),
            reason: String(formData.get("reason") ?? "").trim(),
            workLocationIds: formData.getAll("workLocationIds").map(String)
          };
          const validationErrors = validateUserForm(payloadValues, { isEdit: mode === "edit" });
          if (Object.keys(validationErrors).length > 0) {
            render(validationErrors, null, payloadValues);
            return;
          }
          const saveBtn = container.querySelector("#user-save-btn");
          if (saveBtn) saveBtn.disabled = true;
          try {
            if (mode === "create") {
              const res = await api.createUser({
                username: payloadValues.username,
                displayName: payloadValues.displayName,
                employeeNumber: payloadValues.employeeNumber || undefined,
                positionTitle: payloadValues.positionTitle || undefined,
                joinDate: payloadValues.joinDate || undefined,
                profilePhotoRef: payloadValues.profilePhotoRef || undefined,
                role: payloadValues.role,
                status: payloadValues.status,
                workLocationIds: payloadValues.workLocationIds,
                reason: payloadValues.reason || undefined
              });
              notify?.(`User "${res.data.displayName}" created. Issue an activation code next.`, "success");
              onNavigate?.(`#/admin/users/${encodeURIComponent(res.data.userId)}`);
            } else {
              await api.updateUser(userId, {
                displayName: payloadValues.displayName,
                employeeNumber: payloadValues.employeeNumber || null,
                positionTitle: payloadValues.positionTitle || null,
                joinDate: payloadValues.joinDate || null,
                profilePhotoRef: payloadValues.profilePhotoRef || null,
                role: payloadValues.role,
                status: payloadValues.status,
                reason: payloadValues.reason || undefined,
                expectedVersion: user.version
              });
              notify?.("User updated.", "success");
              onNavigate?.(`#/admin/users/${encodeURIComponent(userId)}`);
            }
          } catch (err2) {
            render(err2.fieldErrors ?? {}, err2.message || "Could not save user.", payloadValues);
          }
        });
      }
      render();
    } catch (err) {
      container.innerHTML = renderUserFormHtml({ mode, allowed, formError: err.message || "Could not load user form." });
    }
  }
  return init();
}
