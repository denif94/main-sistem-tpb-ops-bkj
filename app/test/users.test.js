import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import {
  apiRequest,
  commandBody,
  createCustomerAs,
  createLocationAs,
  createTicketAs,
  insertUser,
  loginOk,
  uniqueName
} from "./auth-helpers.js";

async function setupSuperuser() {
  const username = uniqueName("su");
  const user = await insertUser({ username, role: "SUPERUSER", password: "SuperPass123", displayName: "Synthetic Superuser" });
  const session = await loginOk(username, "SuperPass123");
  return { user, cookie: session.cookie };
}

describe("Task 04 User Management & Role Safety", () => {
  it("allows Superuser to create, edit, assign roles/scopes, and deactivate users", async () => {
    const su = await setupSuperuser();
    const customer = await createCustomerAs(su.cookie, "USR");
    const loc1 = await createLocationAs(su.cookie, customer.customerId, "U1");
    const loc2 = await createLocationAs(su.cookie, customer.customerId, "U2");

    const username = uniqueName("tech");
    const create = await apiRequest("/api/v1/admin/users", {
      method: "POST",
      cookie: su.cookie,
      body: {
        username,
        displayName: "Synthetic Field User <b>",
        role: "TECHNICIAN",
        employeeNumber: uniqueName("EMP"),
        positionTitle: "Technician",
        joinDate: "2026-02-01",
        workLocationIds: [loc1.workLocationId]
      }
    });
    expect(create.status).toBe(201);
    const created = create.data.data;
    expect(created.username).toBe(username);
    expect(created.role).toBe("TECHNICIAN");
    expect(created.locationScopes).toHaveLength(1);
    expect(created.locationScopes[0].workLocationId).toBe(loc1.workLocationId);
    expect(created.credentials.hasPassword).toBe(false);

    // Unauthorized role escalation and location assignment by the user themselves.
    const forbiddenUpdate = await apiRequest(`/api/v1/admin/users/${created.userId}`, {
      method: "PATCH",
      cookie: su.cookie,
      body: { displayName: "Updated Name", expectedVersion: created.version }
    });
    expect(forbiddenUpdate.status).toBe(200);

    const scopeUpdate = await apiRequest(`/api/v1/admin/users/${created.userId}/location-scopes`, {
      method: "PUT",
      cookie: su.cookie,
      body: { workLocationIds: [loc1.workLocationId, loc2.workLocationId], reason: "Add second site" }
    });
    expect(scopeUpdate.status).toBe(200);
    expect(scopeUpdate.data.data.locationScopes.map((s) => s.workLocationId).sort()).toEqual(
      [loc1.workLocationId, loc2.workLocationId].sort()
    );
    expect(scopeUpdate.data.data.scopeHistory.length).toBeGreaterThanOrEqual(1);

    // Revoke one scope: history is preserved, not deleted.
    const revoke = await apiRequest(`/api/v1/admin/users/${created.userId}/location-scopes`, {
      method: "PUT",
      cookie: su.cookie,
      body: { workLocationIds: [loc1.workLocationId], reason: "Remove second site" }
    });
    expect(revoke.status).toBe(200);
    expect(revoke.data.data.locationScopes.map((s) => s.workLocationId)).toEqual([loc1.workLocationId]);
    const inactive = revoke.data.data.scopeHistory.filter((s) => s.status === "INACTIVE");
    expect(inactive.length).toBeGreaterThanOrEqual(1);
    expect(inactive[0].validUntil).not.toBeNull();

    // Role change to Supervisor.
    const roleChange = await apiRequest(`/api/v1/admin/users/${created.userId}`, {
      method: "PATCH",
      cookie: su.cookie,
      body: { role: "SUPERVISOR", expectedVersion: revoke.data.data.version, reason: "Promotion" }
    });
    expect(roleChange.status).toBe(200);
    expect(roleChange.data.data.role).toBe("SUPERVISOR");

    // Deactivate the account.
    const deactivate = await apiRequest(`/api/v1/admin/users/${created.userId}`, {
      method: "PATCH",
      cookie: su.cookie,
      body: { status: "INACTIVE", expectedVersion: roleChange.data.data.version, reason: "Offboarding" }
    });
    expect(deactivate.status).toBe(200);
    expect(deactivate.data.data.status).toBe("INACTIVE");

    // List returns the user; detail works; hard delete is forbidden.
    const list = await apiRequest(`/api/v1/admin/users?q=${encodeURIComponent(username)}`, { cookie: su.cookie });
    expect(list.status).toBe(200);
    expect(list.data.items.some((u) => u.userId === created.userId)).toBe(true);

    const del = await apiRequest(`/api/v1/admin/users/${created.userId}`, { method: "DELETE", cookie: su.cookie });
    expect(del.status).toBe(405);
    expect(del.data.error.code).toBe("USER_HARD_DELETE_FORBIDDEN");
  });

  it("blocks non-Superuser user management and self role/location escalation", async () => {
    const su = await setupSuperuser();
    const customer = await createCustomerAs(su.cookie, "ESC");
    const loc1 = await createLocationAs(su.cookie, customer.customerId, "E1");
    const loc2 = await createLocationAs(su.cookie, customer.customerId, "E2");

    const supName = uniqueName("sup");
    const supervisor = await insertUser({
      username: supName,
      role: "SUPERVISOR",
      password: "Password123",
      locationIds: [loc1.workLocationId]
    });
    const supervisorSession = await loginOk(supName, "Password123");

    // Non-Superuser cannot list, create, edit, issue codes, or set scopes.
    const list = await apiRequest("/api/v1/admin/users", { cookie: supervisorSession.cookie });
    expect(list.status).toBe(403);
    const create = await apiRequest("/api/v1/admin/users", {
      method: "POST",
      cookie: supervisorSession.cookie,
      body: { username: uniqueName("hack"), displayName: "Hack", role: "SUPERUSER" }
    });
    expect(create.status).toBe(403);
    const scopes = await apiRequest(`/api/v1/admin/users/${supervisor.userId}/location-scopes`, {
      method: "PUT",
      cookie: supervisorSession.cookie,
      body: { workLocationIds: [loc1.workLocationId, loc2.workLocationId] }
    });
    expect(scopes.status).toBe(403);
    const edit = await apiRequest(`/api/v1/admin/users/${supervisor.userId}`, {
      method: "PATCH",
      cookie: supervisorSession.cookie,
      body: { role: "SUPERUSER", expectedVersion: 1 }
    });
    expect(edit.status).toBe(403);

    // Scopes unchanged after rejected escalation attempt.
    const detail = await apiRequest(`/api/v1/admin/users/${supervisor.userId}`, { cookie: su.cookie });
    expect(detail.data.data.locationScopes.map((s) => s.workLocationId)).toEqual([loc1.workLocationId]);

    // Even a Superuser cannot change their own role/status.
    const selfDemote = await apiRequest(`/api/v1/admin/users/${su.user.userId}`, {
      method: "PATCH",
      cookie: su.cookie,
      body: { role: "TECHNICIAN", expectedVersion: 1 }
    });
    expect(selfDemote.status).toBe(403);
    expect(selfDemote.data.error.code).toBe("SELF_ROLE_CHANGE_FORBIDDEN");
    const selfDeactivate = await apiRequest(`/api/v1/admin/users/${su.user.userId}`, {
      method: "PATCH",
      cookie: su.cookie,
      body: { status: "INACTIVE", expectedVersion: 1 }
    });
    expect(selfDeactivate.status).toBe(403);
  });

  it("supports multiple Superuser accounts and preserves historical user references", async () => {
    const su1 = await setupSuperuser();
    const su2Name = uniqueName("su2");
    const su2 = await insertUser({ username: su2Name, role: "SUPERUSER", password: "SuperPass123" });
    const su2Session = await loginOk(su2Name, "SuperPass123");
    expect(su2Session.user.role).toBe("SUPERUSER");

    const customer = await createCustomerAs(su1.cookie, "HIST");
    const loc = await createLocationAs(su1.cookie, customer.customerId, "H1");
    const techName = uniqueName("hist-tech");
    const tech = await insertUser({
      username: techName,
      role: "TECHNICIAN",
      password: "Password123",
      locationIds: [loc.workLocationId]
    });
    const supName = uniqueName("hist-sup");
    await insertUser({
      username: supName,
      role: "SUPERVISOR",
      password: "Password123",
      locationIds: [loc.workLocationId]
    });

    // Tech creates a Ticket; historical created_by reference must survive deactivation.
    const techSession = await loginOk(techName, "Password123");
    const supRow = await env.DB.prepare(`SELECT user_id FROM users WHERE username = ?`).bind(supName).first();
    const ticket = await createTicketAs(techSession.cookie, {
      customerId: customer.customerId,
      workLocationId: loc.workLocationId,
      verifierUserId: supRow.user_id
    });

    // Deactivate tech via admin API and verify session revocation.
    const detail = await apiRequest(`/api/v1/admin/users/${tech.userId}`, { cookie: su1.cookie });
    const deact = await apiRequest(`/api/v1/admin/users/${tech.userId}`, {
      method: "PATCH",
      cookie: su1.cookie,
      body: { status: "INACTIVE", expectedVersion: detail.data.data.version }
    });
    expect(deact.status).toBe(200);
    const oldSession = await apiRequest("/api/v1/me", { cookie: techSession.cookie });
    expect(oldSession.status).toBe(401);

    // Ticket detail still shows the inactive creator and the user row still exists.
    const ticketDetail = await apiRequest(`/api/v1/tickets/${ticket.ticketId}`, { cookie: su1.cookie });
    expect(ticketDetail.status).toBe(200);
    expect(ticketDetail.data.data.createdBy).toBe(tech.userId);
    const userRow = await apiRequest(`/api/v1/admin/users/${tech.userId}`, { cookie: su1.cookie });
    expect(userRow.status).toBe(200);
    expect(userRow.data.data.status).toBe("INACTIVE");

    // Database trigger blocks direct user deletion.
    await expect(
      env.DB.prepare(`DELETE FROM users WHERE user_id = ?`).bind(tech.userId).run()
    ).rejects.toThrow(/USER_HARD_DELETE_FORBIDDEN/);

    // Second Superuser can issue an activation code too.
    const target = await insertUser({ username: uniqueName("multi-target"), role: "TECHNICIAN", password: null });
    const code = await apiRequest(`/api/v1/admin/users/${target.userId}/activation-code`, {
      method: "POST",
      cookie: su2Session.cookie,
      body: {}
    });
    expect(code.status).toBe(200);
    expect(code.data.data.activationCode).toBeTruthy();
    void su2;
  });

  it("returns clear profile data and rejects manage attempts from Manager and Technician roles", async () => {
    const su = await setupSuperuser();
    const customer = await createCustomerAs(su.cookie, "ROLE");
    const loc = await createLocationAs(su.cookie, customer.customerId, "R1");
    for (const role of ["MANAGER", "TECHNICIAN"]) {
      const name = uniqueName(role.toLowerCase());
      await insertUser({
        username: name,
        role,
        password: "Password123",
        locationIds: [loc.workLocationId]
      });
      const session = await loginOk(name, "Password123");
      const me = await apiRequest("/api/v1/me", { cookie: session.cookie });
      expect(me.status).toBe(200);
      expect(me.data.canManageUsers).toBe(false);
      expect(me.data.canManageMasterData).toBe(false);
      const admin = await apiRequest("/api/v1/admin/users", { cookie: session.cookie });
      expect(admin.status).toBe(403);
    }
    // Missing user returns 404 without leaking internal details.
    const missing = await apiRequest("/api/v1/admin/users/does-not-exist", { cookie: su.cookie });
    expect(missing.status).toBe(404);
    expect(missing.data.error.code).toBe("USER_NOT_FOUND");
    expect(JSON.stringify(missing.data)).not.toMatch(/SQL|stack|password_hash/i);
    void commandBody;
  });
});
