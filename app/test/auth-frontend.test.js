import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import worker from "../src/index.js";
import { renderLoginHtml } from "../public/js/views/login.js";
import { renderProfileHtml } from "../public/js/views/profile.js";
import { renderUserListHtml } from "../public/js/views/user-list.js";
import { renderUserFormHtml } from "../public/js/views/user-form.js";
import { renderUserDetailHtml } from "../public/js/views/user-detail.js";
import { validateUserForm } from "../public/js/user-validation.js";

describe("Task 04 Frontend Views & Access-Denied States", () => {
  it("renders login and activation forms with required controls", () => {
    const html = renderLoginHtml({ error: "Bad <script>", message: "Activated" });
    expect(html).toContain('id="login-form"');
    expect(html).toContain('id="activation-form"');
    expect(html).toContain('id="login-username"');
    expect(html).toContain('id="activation-code"');
    expect(html).toContain("Bad &lt;script&gt;");
    expect(html).not.toContain("Bad <script>");
  });

  it("renders own profile without role/scope editing controls", () => {
    const html = renderProfileHtml({
      user: {
        displayName: "<img src=x onerror=alert(1)>",
        username: "synthetic.tech",
        role: "TECHNICIAN",
        status: "ACTIVE",
        employeeNumber: "EMP-01",
        positionTitle: "Technician",
        joinDate: "2026-01-10",
        profilePhotoRef: null,
        assignedLocations: [{ workLocationId: "l1", locationName: "Site <1>", locationCode: "S1" }]
      }
    });
    expect(html).toContain("My Profile");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("Site &lt;1&gt;");
    expect(html).toContain('id="change-password-form"');
    expect(html).not.toContain('id="user-role"');
    expect(html).not.toContain('id="user-scope-form"');
  });

  it("renders user list with access-denied state and escaped admin rows", () => {
    const denied = renderUserListHtml({ allowed: false });
    expect(denied).toContain("access-denied-state");
    expect(denied).toContain("Access Denied");

    const list = renderUserListHtml({
      allowed: true,
      items: [
        {
          userId: "u<script>",
          username: "tech<1>",
          displayName: "Display <b>",
          employeeNumber: "EMP-9",
          role: "TECHNICIAN",
          status: "ACTIVE",
          scopeCount: 2
        }
      ],
      total: 1,
      filters: { q: "", role: "ALL", status: "ALL" }
    });
    expect(list).toContain("Display &lt;b&gt;");
    expect(list).toContain("tech&lt;1&gt;");
    expect(list).not.toContain("Display <b>");
    expect(list).toContain("#/admin/users/u%3Cscript%3E");
    expect(list).toContain("New User");
  });

  it("renders create/edit user forms, scope checkboxes, and user detail activation panel", () => {
    const locations = [
      {
        workLocationId: "loc-1",
        locationCode: "SITE-1",
        locationName: "Workshop <A>",
        status: "ACTIVE",
        customerId: "c1",
        customerName: "PT Synthetic"
      }
    ];
    const createHtml = renderUserFormHtml({ mode: "create", values: {}, errors: {}, locations });
    expect(createHtml).toContain('id="user-form"');
    expect(createHtml).toContain('name="workLocationIds"');
    expect(createHtml).toContain("Workshop &lt;A&gt;");
    expect(createHtml).toContain("Create User");

    const editHtml = renderUserFormHtml({
      mode: "edit",
      values: { username: "fixed.username", displayName: "Edit Me", role: "SUPERVISOR", status: "ACTIVE" },
      errors: {},
      locations
    });
    expect(editHtml).toContain('readonly aria-readonly="true"');
    expect(editHtml).not.toContain('name="workLocationIds"');

    const detail = renderUserDetailHtml({
      user: {
        userId: "u1",
        username: "tech.one",
        displayName: "Tech <One>",
        role: "TECHNICIAN",
        status: "ACTIVE",
        version: 3,
        employeeNumber: "EMP-01",
        positionTitle: "Technician",
        joinDate: "2026-01-01",
        profilePhotoRef: null,
        credentials: { hasPassword: true, passwordChangedAt: 1766534400000 },
        locationScopes: [{ workLocationId: "loc-1", locationName: "Workshop <A>", locationCode: "SITE-1" }],
        scopeHistory: [
          {
            scopeId: "s1",
            workLocationId: "loc-1",
            locationName: "Workshop <A>",
            locationCode: "SITE-1",
            customerName: "PT Synthetic",
            status: "ACTIVE",
            validFrom: 1766534400000,
            validUntil: null,
            reasonCode: "ADMIN_ASSIGNMENT"
          }
        ]
      },
      locations,
      activation: { activationCode: "ABCD-EFGH-IJKL-MNOP-QRST", expiresAt: Date.now() + 1000 }
    });
    expect(detail).toContain("Tech &lt;One&gt;");
    expect(detail).toContain("Scope History");
    expect(detail).toContain('id="btn-issue-activation"');
    expect(detail).toContain("ABCD-EFGH-IJKL-MNOP-QRST");
    expect(detail).toContain('id="user-scope-form"');

    const denied = renderUserDetailHtml({ allowed: false });
    expect(denied).toContain("access-denied-state");
  });

  it("validates the user form", () => {
    const errors = validateUserForm({ username: "x", displayName: "", role: "BAD", status: "BAD", joinDate: "01-01-2026" });
    expect(errors.username).toBeTruthy();
    expect(errors.displayName).toBeTruthy();
    expect(errors.role).toBeTruthy();
    expect(errors.status).toBeTruthy();
    expect(errors.joinDate).toBeTruthy();
    const ok = validateUserForm(
      { username: "", displayName: "Valid Name", role: "SUPERVISOR", status: "ACTIVE", joinDate: "" },
      { isEdit: true }
    );
    expect(Object.keys(ok)).toHaveLength(0);
  });

  it("serves the updated index with auth navigation and styles", async () => {
    const htmlRes = await worker.fetch(new Request("http://localhost/"), env);
    expect(htmlRes.status).toBe(200);
    const html = await htmlRes.text();
    expect(html).toContain("nav-users");
    expect(html).toContain("nav-profile");
    expect(html).toContain("nav-login");
    expect(html).toContain("Loading PT TPB Master Data");

    const cssRes = await worker.fetch(new Request("http://localhost/styles.css"), env);
    const css = await cssRes.text();
    expect(css).toContain(".checkbox-grid");
    expect(css).toContain(".auth-card");
  });
});
