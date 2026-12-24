import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import worker from "../src/index.js";

const DEV_ENV = () => ({
  ...env,
  ENVIRONMENT: "development",
  ALLOW_DEV_AUTH_ADAPTER: "true"
});

function headersFor(role) {
  return {
    "Content-Type": "application/json",
    "X-Dev-User-Id": `dev-${role.toLowerCase()}`,
    "X-Dev-User-Role": role,
    "X-Dev-User-Name": `Dev ${role}`
  };
}

async function call(path, { method = "GET", body, headers = {}, runtimeEnv = DEV_ENV() } = {}) {
  const req = new Request(`http://localhost${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...headers
    },
    body: body !== undefined ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined
  });
  const res = await worker.fetch(req, runtimeEnv);
  const data = await res.json();
  return { status: res.status, data };
}

describe("Authorization Boundary & API Security", () => {
  it("fails closed by default when dev adapter is disabled even with spoofed SUPERUSER headers", async () => {
    const strictEnv = {
      ...env,
      ENVIRONMENT: "production",
      ALLOW_DEV_AUTH_ADAPTER: "false"
    };

    const listRes = await call("/api/v1/customers", {
      headers: headersFor("SUPERUSER"),
      runtimeEnv: strictEnv
    });
    expect(listRes.status).toBe(401);
    expect(listRes.data.error.code).toBe("UNAUTHENTICATED");

    const createRes = await call("/api/v1/customers", {
      method: "POST",
      headers: headersFor("SUPERUSER"),
      body: {
        customerName: "Unauthorized Attempt",
        customerCode: "NOPE-01",
        pic1Name: "Test",
        pic1Phone: "+62 812 1111 2222"
      },
      runtimeEnv: strictEnv
    });
    expect(createRes.status).toBe(401);
    expect(createRes.data.error.code).toBe("UNAUTHENTICATED");
  });

  it("refuses to enable dev auth adapter when ENVIRONMENT is production", async () => {
    const unsafeProdEnv = {
      ...env,
      ENVIRONMENT: "production",
      ALLOW_DEV_AUTH_ADAPTER: "true"
    };

    const res = await call("/api/v1/customers", {
      headers: headersFor("SUPERUSER"),
      runtimeEnv: unsafeProdEnv
    });
    expect(res.status).toBe(500);
    expect(res.data.error.code).toBe("AUTH_CONFIG_INVALID");
  });

  it("rejects missing or invalid role headers in dev mode", async () => {
    const missing = await call("/api/v1/customers", { headers: {} });
    expect(missing.status).toBe(401);

    const badRole = await call("/api/v1/customers", {
      headers: { "X-Dev-User-Id": "u1", "X-Dev-User-Role": "ADMIN" }
    });
    expect(badRole.status).toBe(401);
    expect(badRole.data.error.code).toBe("UNAUTHENTICATED");
  });

  it("blocks TECHNICIAN, SUPERVISOR, and MANAGER from creating or modifying Customers and Work Locations", async () => {
    // Setup one valid customer & location as SUPERUSER
    const code = `AUTH-${Date.now().toString(36).toUpperCase()}`;
    const custRes = await call("/api/v1/customers", {
      method: "POST",
      headers: headersFor("SUPERUSER"),
      body: {
        customerName: "Auth Guard Customer",
        customerCode: code,
        pic1Name: "Guard PIC",
        pic1Phone: "+62 812 3333 4444"
      }
    });
    expect(custRes.status).toBe(201);
    const custId = custRes.data.data.customerId;

    const locRes = await call(`/api/v1/customers/${custId}/locations`, {
      method: "POST",
      headers: headersFor("SUPERUSER"),
      body: { locationName: "Guard Site", locationCode: "SITE-AUTH" }
    });
    expect(locRes.status).toBe(201);
    const locId = locRes.data.data.workLocationId;

    for (const role of ["TECHNICIAN", "SUPERVISOR", "MANAGER"]) {
      const me = await call("/api/v1/me", { headers: headersFor(role) });
      expect(me.status).toBe(200);
      expect(me.data.canManageMasterData).toBe(false);

      // Allowed to read
      const readList = await call("/api/v1/customers", { headers: headersFor(role) });
      expect(readList.status).toBe(200);

      // Denied on all writes
      const postCust = await call("/api/v1/customers", {
        method: "POST",
        headers: headersFor(role),
        body: {
          customerName: `Blocked ${role}`,
          customerCode: `BLK-${role}-${Date.now()}`,
          pic1Name: "Blocked",
          pic1Phone: "+62 812 4444 5555"
        }
      });
      expect(postCust.status).toBe(403);
      expect(postCust.data.error.code).toBe("FORBIDDEN");

      const patchCust = await call(`/api/v1/customers/${custId}`, {
        method: "PATCH",
        headers: headersFor(role),
        body: { customerName: "Hijack", expectedVersion: 1 }
      });
      expect(patchCust.status).toBe(403);
      expect(patchCust.data.error.code).toBe("FORBIDDEN");

      const postLoc = await call(`/api/v1/customers/${custId}/locations`, {
        method: "POST",
        headers: headersFor(role),
        body: { locationName: "Blocked Loc", locationCode: `BLKL-${role}` }
      });
      expect(postLoc.status).toBe(403);
      expect(postLoc.data.error.code).toBe("FORBIDDEN");

      const patchLoc = await call(`/api/v1/locations/${locId}`, {
        method: "PATCH",
        headers: headersFor(role),
        body: { locationName: "Hijack Loc", expectedVersion: 1 }
      });
      expect(patchLoc.status).toBe(403);
      expect(patchLoc.data.error.code).toBe("FORBIDDEN");
    }
  });

  it("handles invalid JSON, non-object JSON, and unknown routes safely without leaking internals", async () => {
    const badJson = await call("/api/v1/customers", {
      method: "POST",
      headers: headersFor("SUPERUSER"),
      body: "{bad json"
    });
    expect(badJson.status).toBe(400);
    expect(badJson.data.error.code).toBe("INVALID_JSON");

    const arrayJson = await call("/api/v1/customers", {
      method: "POST",
      headers: headersFor("SUPERUSER"),
      body: "[]"
    });
    expect(arrayJson.status).toBe(400);
    expect(arrayJson.data.error.code).toBe("INVALID_JSON");

    const unknown = await call("/api/v1/does-not-exist", {
      headers: headersFor("SUPERUSER")
    });
    expect(unknown.status).toBe(404);
    expect(unknown.data.error.code).toBe("NOT_FOUND");
    expect(JSON.stringify(unknown.data)).not.toMatch(/SQL|SELECT|stack/i);
  });

  it("exposes safe health check and auth-mode metadata", async () => {
    const health = await call("/api/v1/health");
    expect(health.status).toBe(200);
    expect(health.data.status).toBe("ok");

    const authMode = await call("/api/v1/auth-mode", {
      runtimeEnv: { ...env, ENVIRONMENT: "production", ALLOW_DEV_AUTH_ADAPTER: "false" }
    });
    expect(authMode.status).toBe(200);
    expect(authMode.data.devAdapterEnabled).toBe(false);
    expect(authMode.data.productionSecurityApproved).toBe(false);
  });
});
