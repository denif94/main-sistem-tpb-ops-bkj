/**
 * Local-development Supervisor directory.
 *
 * Task 01/02 do not include a production user directory or production identity provider.
 * The dev-only identity adapter accepts synthetic ids from request headers, so this static
 * list provides the "eligible Supervisor list" for local development and tests only.
 * Replace this module with the approved user directory when the identity provider is approved.
 */
export const LOCAL_DEV_SUPERVISORS = Object.freeze([
  Object.freeze({
    userId: "dev-supervisor-1",
    displayName: "Dev Supervisor (Local)",
    role: "SUPERVISOR",
    status: "ACTIVE"
  }),
  Object.freeze({
    userId: "dev-supervisor-2",
    displayName: "Dev Supervisor 2 (Local)",
    role: "SUPERVISOR",
    status: "ACTIVE"
  }),
  Object.freeze({
    userId: "dev-supervisor-3",
    displayName: "Dev Supervisor 3 (Local)",
    role: "SUPERVISOR",
    status: "ACTIVE"
  })
]);

export function listEligibleSupervisors() {
  return LOCAL_DEV_SUPERVISORS.filter((u) => u.status === "ACTIVE" && u.role === "SUPERVISOR").map(
    (u) => ({ userId: u.userId, displayName: u.displayName, role: u.role })
  );
}

export function isEligibleSupervisor(userId) {
  return LOCAL_DEV_SUPERVISORS.some(
    (u) => u.userId === userId && u.status === "ACTIVE" && u.role === "SUPERVISOR"
  );
}
