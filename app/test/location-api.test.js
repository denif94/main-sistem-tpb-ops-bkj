import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import worker from "../src/index.js";

const DEV_ENV = () => ({
  ...env,
  ENVIRONMENT: "development",
  ALLOW_DEV_AUTH_ADAPTER: "true"
});

const SUPERUSER_HEADERS = {
  "Content-Type": "application/json",
  "X-Dev-User-Id": "test-superuser",
  "X-Dev-User-Role": "SUPERUSER",
  "X-Dev-User-Name": "Test Superuser"
};

let seq = 0;
function uniqueCode(prefix) {
  seq += 1;
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${seq}`;
}

async function apiRequest(path, { method = "GET", body, headers = SUPERUSER_HEADERS } = {}) {
  const req = new Request(`http://localhost${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const res = await worker.fetch(req, DEV_ENV());
  const data = await res.json();
  return { status: res.status, data };
}

async function createCustomer(label) {
  const res = await apiRequest("/api/v1/customers", {
    method: "POST",
    body: {
      customerName: `Customer ${label}`,
      customerCode: uniqueCode(label),
      pic1Name: "PIC One",
      pic1Phone: "+62 812 0000 1234"
    }
  });
  expect(res.status).toBe(201);
  return res.data.data;
}

describe("Work Location API & Database Constraints", () => {
  it("creates, reads, and updates a Work Location and updates derived Customer count", async () => {
    const cust = await createCustomer("LOCA");
    const locCode = uniqueCode("SITE");

    const created = await apiRequest(`/api/v1/customers/${cust.customerId}/locations`, {
      method: "POST",
      body: {
        locationName: "Main Pit Workshop",
        locationCode: locCode.toLowerCase(),
        reason: "Initial site"
      }
    });
    expect(created.status).toBe(201);
    expect(created.data.data.locationCode).toBe(locCode);
    expect(created.data.data.customerId).toBe(cust.customerId);
    expect(created.data.data.status).toBe("ACTIVE");
    expect(created.data.data.version).toBe(1);

    const locId = created.data.data.workLocationId;

    const readOne = await apiRequest(`/api/v1/locations/${locId}`);
    expect(readOne.status).toBe(200);
    expect(readOne.data.data.locationName).toBe("Main Pit Workshop");
    expect(readOne.data.data.customerCode).toBe(cust.customerCode);

    const readList = await apiRequest(`/api/v1/customers/${cust.customerId}/locations`);
    expect(readList.status).toBe(200);
    expect(readList.data.items).toHaveLength(1);

    const custDetail = await apiRequest(`/api/v1/customers/${cust.customerId}`);
    expect(custDetail.data.data.workLocationCount).toBe(1);

    const updated = await apiRequest(`/api/v1/locations/${locId}`, {
      method: "PATCH",
      body: {
        locationName: "Main Pit Workshop North",
        locationCode: `${locCode}-N`,
        status: "INACTIVE",
        expectedVersion: 1,
        reason: "Temporary closure"
      }
    });
    expect(updated.status).toBe(200);
    expect(updated.data.data.locationName).toBe("Main Pit Workshop North");
    expect(updated.data.data.locationCode).toBe(`${locCode}-N`);
    expect(updated.data.data.status).toBe("INACTIVE");
    expect(updated.data.data.version).toBe(2);
  });

  it("allows identical Location Codes under different Customers (no global uniqueness)", async () => {
    const custA = await createCustomer("ALPHA");
    const custB = await createCustomer("BETA");
    const sharedCode = uniqueCode("SITE01");

    const locA = await apiRequest(`/api/v1/customers/${custA.customerId}/locations`, {
      method: "POST",
      body: { locationName: "Alpha Site 01", locationCode: sharedCode }
    });
    const locB = await apiRequest(`/api/v1/customers/${custB.customerId}/locations`, {
      method: "POST",
      body: { locationName: "Beta Site 01", locationCode: sharedCode }
    });

    expect(locA.status).toBe(201);
    expect(locB.status).toBe(201);
    expect(locA.data.data.locationCode).toBe(sharedCode);
    expect(locB.data.data.locationCode).toBe(sharedCode);
    expect(locA.data.data.customerId).not.toBe(locB.data.data.customerId);
  });

  it("rejects duplicate Location Code within the same Customer (case-insensitive)", async () => {
    const cust = await createCustomer("DUPWL");
    const code = uniqueCode("PIT");

    const first = await apiRequest(`/api/v1/customers/${cust.customerId}/locations`, {
      method: "POST",
      body: { locationName: "Pit One", locationCode: code }
    });
    expect(first.status).toBe(201);

    const dup = await apiRequest(`/api/v1/customers/${cust.customerId}/locations`, {
      method: "POST",
      body: { locationName: "Pit Duplicate", locationCode: code.toLowerCase() }
    });
    expect(dup.status).toBe(409);
    expect(dup.data.error.code).toBe("DUPLICATE_LOCATION_CODE");
  });

  it("rejects missing Location Name and missing Location Code", async () => {
    const cust = await createCustomer("VALWL");

    const noName = await apiRequest(`/api/v1/customers/${cust.customerId}/locations`, {
      method: "POST",
      body: { locationName: " ", locationCode: "SITE-01" }
    });
    expect(noName.status).toBe(400);
    expect(noName.data.error.fieldErrors.locationName).toBeTruthy();

    const noCode = await apiRequest(`/api/v1/customers/${cust.customerId}/locations`, {
      method: "POST",
      body: { locationName: "Workshop", locationCode: "" }
    });
    expect(noCode.status).toBe(400);
    expect(noCode.data.error.fieldErrors.locationCode).toBeTruthy();
  });

  it("rejects invalid Customer reference via API and DB foreign key constraint", async () => {
    const res = await apiRequest("/api/v1/customers/non-existent-cust/locations", {
      method: "POST",
      body: { locationName: "Orphan Site", locationCode: "ORPHAN-1" }
    });
    expect(res.status).toBe(404);
    expect(res.data.error.code).toBe("CUSTOMER_NOT_FOUND");

    await expect(
      env.DB.prepare(
        `INSERT INTO work_locations (work_location_id, customer_id, location_code, location_name, status, version, created_at, updated_at)
         VALUES ('loc-orphan', 'no-such-customer', 'X1', 'Orphan', 'ACTIVE', 1, 1000, 1000)`
      ).run()
    ).rejects.toThrow(/FOREIGN KEY constraint failed/);
  });

  it("prevents moving a Work Location to another Customer via API and DB trigger", async () => {
    const custA = await createCustomer("MOVEA");
    const custB = await createCustomer("MOVEB");

    const loc = await apiRequest(`/api/v1/customers/${custA.customerId}/locations`, {
      method: "POST",
      body: { locationName: "Locked Site", locationCode: uniqueCode("LCK") }
    });
    const locId = loc.data.data.workLocationId;

    const patchRes = await apiRequest(`/api/v1/locations/${locId}`, {
      method: "PATCH",
      body: {
        customerId: custB.customerId,
        locationName: "Locked Site",
        expectedVersion: 1
      }
    });
    expect(patchRes.status).toBe(400);
    expect(patchRes.data.error.code).toBe("CUSTOMER_REASSIGNMENT_FORBIDDEN");

    await expect(
      env.DB.prepare("UPDATE work_locations SET customer_id = ? WHERE work_location_id = ?")
        .bind(custB.customerId, locId)
        .run()
    ).rejects.toThrow(/CUSTOMER_REASSIGNMENT_FORBIDDEN/);
  });

  it("rejects stale expectedVersion on Work Location update and blocks hard delete", async () => {
    const cust = await createCustomer("CONWL");
    const loc = await apiRequest(`/api/v1/customers/${cust.customerId}/locations`, {
      method: "POST",
      body: { locationName: "Initial", locationCode: uniqueCode("CON") }
    });
    const locId = loc.data.data.workLocationId;

    const ok = await apiRequest(`/api/v1/locations/${locId}`, {
      method: "PATCH",
      body: { locationName: "Updated", expectedVersion: 1 }
    });
    expect(ok.status).toBe(200);

    const stale = await apiRequest(`/api/v1/locations/${locId}`, {
      method: "PATCH",
      body: { locationName: "Stale", expectedVersion: 1 }
    });
    expect(stale.status).toBe(409);
    expect(stale.data.error.code).toBe("STALE_VERSION");

    const del = await apiRequest(`/api/v1/locations/${locId}`, { method: "DELETE" });
    expect(del.status).toBe(405);
    expect(del.data.error.code).toBe("HARD_DELETE_FORBIDDEN");
  });
});
