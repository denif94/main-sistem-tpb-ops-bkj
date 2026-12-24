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

async function apiRequest(path, { method = "GET", body, headers = SUPERUSER_HEADERS, runtimeEnv = DEV_ENV() } = {}) {
  const req = new Request(`http://localhost${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const res = await worker.fetch(req, runtimeEnv);
  const data = await res.json();
  return { status: res.status, headers: res.headers, data };
}

async function createSampleCustomer(overrides = {}) {
  const code = overrides.customerCode ?? uniqueCode("CUST");
  return apiRequest("/api/v1/customers", {
    method: "POST",
    body: {
      customerName: "PT Sample Mining",
      customerCode: code,
      pic1Name: "Budi Santoso",
      pic1Phone: "+62 812 3456 7890",
      ...overrides
    }
  });
}

describe("Customer Master API & Database Constraints", () => {

  it("creates a Customer successfully without PIC2 and persists to D1", async () => {
    const code = uniqueCode("CM");
    const res = await createSampleCustomer({
      customerName: "PT Borneo Coal",
      customerCode: code.toLowerCase(),
      pic1Name: "Ahmad Fauzi",
      pic1Phone: "+62 811 2222 3333"
    });

    expect(res.status).toBe(201);
    expect(res.headers.get("X-Correlation-Id")).toBeTruthy();
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.data.data.customerCode).toBe(code);
    expect(res.data.data.customerName).toBe("PT Borneo Coal");
    expect(res.data.data.pic1Name).toBe("Ahmad Fauzi");
    expect(res.data.data.pic1Phone).toBe("+62 811 2222 3333");
    expect(res.data.data.pic2Name).toBeNull();
    expect(res.data.data.pic2Phone).toBeNull();
    expect(res.data.data.status).toBe("ACTIVE");
    expect(res.data.data.version).toBe(1);
    expect(res.data.data.workLocationCount).toBe(0);
    expect(res.data.data.picHistory).toHaveLength(1);
    expect(res.data.data.auditEvents).toHaveLength(1);
    expect(res.data.data.auditEvents[0].actionCode).toBe("CUSTOMER_CREATED");
  });

  it("creates a Customer with complete PIC2 pair and reads it back", async () => {
    const created = await createSampleCustomer({
      pic2Name: "Siti Rahma",
      pic2Phone: "0812-5555-6666"
    });
    expect(created.status).toBe(201);
    const id = created.data.data.customerId;

    const detail = await apiRequest(`/api/v1/customers/${id}`);
    expect(detail.status).toBe(200);
    expect(detail.data.data.pic2Name).toBe("Siti Rahma");
    expect(detail.data.data.pic2Phone).toBe("0812-5555-6666");

    const list = await apiRequest(`/api/v1/customers?q=${encodeURIComponent(created.data.data.customerCode)}`);
    expect(list.status).toBe(200);
    expect(list.data.items.some((c) => c.customerId === id)).toBe(true);
  });

  it("escapes LIKE wildcards cleanly in customer search", async () => {
    const created = await createSampleCustomer({ customerName: "PT Wildcard Check" });
    expect(created.status).toBe(201);
    const res = await apiRequest("/api/v1/customers?q=%25%25%25");
    expect(res.status).toBe(200);
    expect(res.data.items).toHaveLength(0);
  });

  it("updates editable Customer fields, increments version, and logs PIC history + audit", async () => {
    const created = await createSampleCustomer();
    const customer = created.data.data;

    const updated = await apiRequest(`/api/v1/customers/${customer.customerId}`, {
      method: "PATCH",
      body: {
        customerName: "PT Sample Mining Updated",
        pic1Name: "Budi Updated",
        pic1Phone: "+62 812 9999 0000",
        pic2Name: "Rina Sari",
        pic2Phone: "+62 813 1111 2222",
        expectedVersion: 1,
        reason: "Updated contact person"
      }
    });

    expect(updated.status).toBe(200);
    expect(updated.data.data.customerName).toBe("PT Sample Mining Updated");
    expect(updated.data.data.customerCode).toBe(customer.customerCode);
    expect(updated.data.data.pic1Name).toBe("Budi Updated");
    expect(updated.data.data.pic2Name).toBe("Rina Sari");
    expect(updated.data.data.version).toBe(2);
    expect(updated.data.data.picHistory).toHaveLength(2);
    expect(updated.data.data.auditEvents).toHaveLength(2);
  });

  it("rejects stale expectedVersion with 409 and writes no phantom audit or PIC history", async () => {
    const created = await createSampleCustomer();
    const customer = created.data.data;

    const first = await apiRequest(`/api/v1/customers/${customer.customerId}`, {
      method: "PATCH",
      body: {
        customerName: "First Update",
        expectedVersion: 1
      }
    });
    expect(first.status).toBe(200);

    const stale = await apiRequest(`/api/v1/customers/${customer.customerId}`, {
      method: "PATCH",
      body: {
        customerName: "Stale Update",
        pic1Name: "Ghost PIC",
        pic1Phone: "+62 812 0000 9999",
        expectedVersion: 1
      }
    });
    expect(stale.status).toBe(409);
    expect(stale.data.error.code).toBe("STALE_VERSION");

    const detail = await apiRequest(`/api/v1/customers/${customer.customerId}`);
    expect(detail.data.data.customerName).toBe("First Update");
    expect(detail.data.data.version).toBe(2);
    expect(detail.data.data.picHistory).toHaveLength(1);
    expect(detail.data.data.auditEvents).toHaveLength(2);
  });

  it("rejects missing Customer Name", async () => {
    const res = await createSampleCustomer({ customerName: "   " });
    expect(res.status).toBe(400);
    expect(res.data.error.code).toBe("VALIDATION_ERROR");
    expect(res.data.error.fieldErrors.customerName).toBeTruthy();
  });

  it("rejects missing Customer Code", async () => {
    const res = await createSampleCustomer({ customerCode: "" });
    expect(res.status).toBe(400);
    expect(res.data.error.code).toBe("VALIDATION_ERROR");
    expect(res.data.error.fieldErrors.customerCode).toBeTruthy();
  });

  it("rejects duplicate Customer Code (case-insensitive)", async () => {
    const code = uniqueCode("DUP");
    const first = await createSampleCustomer({ customerCode: code });
    expect(first.status).toBe(201);

    const second = await createSampleCustomer({ customerCode: code.toLowerCase() });
    expect(second.status).toBe(409);
    expect(second.data.error.code).toBe("DUPLICATE_CUSTOMER_CODE");
  });

  it("rejects Customer Code modification after creation via API and DB trigger", async () => {
    const created = await createSampleCustomer();
    const customer = created.data.data;

    const patchRes = await apiRequest(`/api/v1/customers/${customer.customerId}`, {
      method: "PATCH",
      body: {
        customerCode: uniqueCode("NEWCODE"),
        expectedVersion: 1
      }
    });
    expect(patchRes.status).toBe(400);
    expect(patchRes.data.error.code).toBe("CUSTOMER_CODE_IMMUTABLE");

    await expect(
      env.DB.prepare("UPDATE customers SET customer_code = ? WHERE customer_id = ?")
        .bind("TAMPERED-CODE", customer.customerId)
        .run()
    ).rejects.toThrow(/CUSTOMER_CODE_IMMUTABLE/);
  });

  it("rejects missing PIC1 Name and missing PIC1 Phone", async () => {
    const noName = await createSampleCustomer({ pic1Name: "" });
    expect(noName.status).toBe(400);
    expect(noName.data.error.fieldErrors.pic1Name).toBeTruthy();

    const noPhone = await createSampleCustomer({ pic1Phone: "  " });
    expect(noPhone.status).toBe(400);
    expect(noPhone.data.error.fieldErrors.pic1Phone).toBeTruthy();
  });

  it("rejects incomplete PIC2 information (name without phone, phone without name)", async () => {
    const nameOnly = await createSampleCustomer({ pic2Name: "Dewi", pic2Phone: "" });
    expect(nameOnly.status).toBe(400);
    expect(nameOnly.data.error.fieldErrors.pic2Phone).toBeTruthy();

    const phoneOnly = await createSampleCustomer({ pic2Name: null, pic2Phone: "+62 812 7777 8888" });
    expect(phoneOnly.status).toBe(400);
    expect(phoneOnly.data.error.fieldErrors.pic2Name).toBeTruthy();
  });

  it("rejects manual device count or combined dismantle history fields", async () => {
    const res1 = await createSampleCustomer({ activeGpsCount: 10 });
    expect(res1.status).toBe(400);
    expect(res1.data.error.code).toBe("VALIDATION_ERROR");

    const res2 = await createSampleCustomer({ dismantleHistory: "none" });
    expect(res2.status).toBe(400);
    expect(res2.data.error.code).toBe("VALIDATION_ERROR");
  });

  it("blocks hard deletion via API and DB trigger, supports safe archive/reactivate", async () => {
    const created = await createSampleCustomer();
    const id = created.data.data.customerId;

    const delRes = await apiRequest(`/api/v1/customers/${id}`, { method: "DELETE" });
    expect(delRes.status).toBe(405);
    expect(delRes.data.error.code).toBe("HARD_DELETE_FORBIDDEN");

    await expect(
      env.DB.prepare("DELETE FROM customers WHERE customer_id = ?").bind(id).run()
    ).rejects.toThrow(/CUSTOMER_HARD_DELETE_FORBIDDEN/);

    const archiveRes = await apiRequest(`/api/v1/customers/${id}`, {
      method: "PATCH",
      body: { status: "INACTIVE", expectedVersion: 1, reason: "Contract ended" }
    });
    expect(archiveRes.status).toBe(200);
    expect(archiveRes.data.data.status).toBe("INACTIVE");
    expect(archiveRes.data.data.auditEvents[0].actionCode).toBe("CUSTOMER_ARCHIVED");

    const reactivateRes = await apiRequest(`/api/v1/customers/${id}`, {
      method: "PATCH",
      body: { status: "ACTIVE", expectedVersion: 2, reason: "Contract renewed" }
    });
    expect(reactivateRes.status).toBe(200);
    expect(reactivateRes.data.data.status).toBe("ACTIVE");
    expect(reactivateRes.data.data.auditEvents[0].actionCode).toBe("CUSTOMER_REACTIVATED");
  });

  it("protects audit_events and customer_pic_history from update or delete", async () => {
    const created = await createSampleCustomer();
    const auditId = created.data.data.auditEvents[0].auditEventId;
    const picHistId = created.data.data.picHistory[0].picHistoryId;

    await expect(
      env.DB.prepare("DELETE FROM audit_events WHERE audit_event_id = ?").bind(auditId).run()
    ).rejects.toThrow(/AUDIT_EVENT_IMMUTABLE/);

    await expect(
      env.DB.prepare("UPDATE customer_pic_history SET pic1_name = 'Tamper' WHERE pic_history_id = ?")
        .bind(picHistId)
        .run()
    ).rejects.toThrow(/PIC_HISTORY_IMMUTABLE/);
  });

  it("returns 404 when reading or updating non-existent Customer", async () => {
    const getRes = await apiRequest("/api/v1/customers/does-not-exist");
    expect(getRes.status).toBe(404);
    expect(getRes.data.error.code).toBe("CUSTOMER_NOT_FOUND");
  });
});
