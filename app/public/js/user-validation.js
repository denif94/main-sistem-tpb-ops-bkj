export const USER_ROLES = Object.freeze(["TECHNICIAN", "SUPERVISOR", "MANAGER", "SUPERUSER"]);
export const USER_STATUSES = Object.freeze(["ACTIVE", "INACTIVE", "SUSPENDED"]);
export const ROLE_LABELS = Object.freeze({
  TECHNICIAN: "Technician",
  SUPERVISOR: "Supervisor",
  MANAGER: "Manager",
  SUPERUSER: "Superuser"
});

export function validateUserForm(values, { isEdit = false } = {}) {
  const errors = {};
  const username = String(values.username ?? "").trim();
  const displayName = String(values.displayName ?? "").trim();
  const joinDate = String(values.joinDate ?? "").trim();
  if (!isEdit) {
    if (!username) errors.username = "Username is required.";
    else if (!/^[A-Za-z0-9][A-Za-z0-9._@-]{2,79}$/.test(username)) {
      errors.username = "Username must be 3-80 safe characters.";
    }
  }
  if (!displayName) errors.displayName = "Display Name is required.";
  if (joinDate && !/^\d{4}-\d{2}-\d{2}$/.test(joinDate)) errors.joinDate = "Join date must be YYYY-MM-DD.";
  if (!USER_ROLES.includes(String(values.role ?? "").toUpperCase())) errors.role = "Select a valid role.";
  if (!USER_STATUSES.includes(String(values.status ?? "").toUpperCase())) errors.status = "Select a valid status.";
  return errors;
}
