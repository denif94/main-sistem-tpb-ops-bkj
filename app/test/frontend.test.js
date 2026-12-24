import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { ApiClientError, createApiClient } from "../public/js/api.js";
import { escapeHtml, formatWita, validateCustomerForm, validateLocationForm } from "../public/js/validation.js";
import { renderCustomerDetailHtml } from "../public/js/views/customer-detail.js";
import { renderCustomerFormHtml } from "../public/js/views/customer-form.js";
import { renderCustomerListHtml } from "../public/js/views/customer-list.js";
import { renderLocationFormHtml } from "../public/js/views/location-form.js";
import worker from "../src/index.js";

describe("Frontend Validation, Rendering States & Responsive Layout", () => {
  it("validates Customer form fields including PIC2 pair rule", () => {
    const emptyErrors = validateCustomerForm({});
    expect(emptyErrors.customerName).toBeTruthy();
    expect(emptyErrors.customerCode).toBeTruthy();
    expect(emptyErrors.pic1Name).toBeTruthy();
    expect(emptyErrors.pic1Phone).toBeTruthy();

    const halfPic2 = validateCustomerForm({
      customerName: "PT Test",
      customerCode: "TST-01",
      pic1Name: "Ali",
      pic1Phone: "+62 812 3456 7890",
      pic2Name: "Budi",
      pic2Phone: ""
    });
    expect(halfPic2.pic2Phone).toBeTruthy();

    const validEdit = validateCustomerForm(
      {
        customerName: "PT Test",
        customerCode: "",
        pic1Name: "Ali",
        pic1Phone: "+62 812 3456 7890",
        pic2Name: "",
        pic2Phone: ""
      },
      { isEdit: true }
    );
    expect(Object.keys(validEdit)).toHaveLength(0);
  });

  it("validates Work Location form fields", () => {
    const errs = validateLocationForm({ locationName: "", locationCode: "bad code!" });
    expect(errs.locationName).toBeTruthy();
    expect(errs.locationCode).toBeTruthy();

    const ok = validateLocationForm({ locationName: "Site Workshop", locationCode: "SITE-01" });
    expect(Object.keys(ok)).toHaveLength(0);
  });

  it("escapes HTML safely to prevent XSS and formats WITA timestamps", () => {
    expect(escapeHtml('<script>alert("x")</script>')).toBe("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
    expect(formatWita(1766534400000)).toContain("WITA");
  });

  it("renders Customer List empty state and populated responsive table + mobile cards", () => {
    const emptyHtml = renderCustomerListHtml({ items: [], total: 0, canWrite: true });
    expect(emptyHtml).toContain("customer-empty-state");
    expect(emptyHtml).toContain("Create First Customer");

    const filteredEmpty = renderCustomerListHtml({ items: [], total: 0, search: "missing", canWrite: true });
    expect(filteredEmpty).toContain("Reset Filters");

    const populated = renderCustomerListHtml({
      items: [
        {
          customerId: "c1",
          customerName: "PT Alpha <Test>",
          customerCode: "ALPHA-01",
          pic1Name: "Budi",
          pic1Phone: "+62 812 0000 0001",
          workLocationCount: 3,
          status: "ACTIVE"
        }
      ],
      total: 1,
      canWrite: true
    });
    expect(populated).toContain("PT Alpha &lt;Test&gt;");
    expect(populated).not.toContain("PT Alpha <Test>");
    expect(populated).toContain("ALPHA-01");
    expect(populated).toContain("desktop-table");
    expect(populated).toContain("mobile-cards");
    expect(populated).toContain("badge-count\">3<");
  });

  it("renders Customer Detail with empty Work Locations state and no manual device counts", () => {
    const html = renderCustomerDetailHtml({
      customer: {
        customerId: "c1",
        customerName: "PT Detail",
        customerCode: "DET-01",
        pic1Name: "PIC One",
        pic1Phone: "+62 812 1111 2222",
        pic2Name: null,
        pic2Phone: null,
        status: "ACTIVE",
        version: 1,
        updatedAt: 1766534400000,
        workLocationCount: 0,
        workLocations: [],
        picHistory: [],
        auditEvents: []
      },
      canWrite: true
    });
    expect(html).toContain("locations-empty-state");
    expect(html).toContain("Archive Customer");
    expect(html).toContain("derived strictly from validated device records");
    expect(html).not.toContain('name="activeGpsCount"');
  });

  it("renders immutable Customer Code on edit and locked Customer on Work Location form", () => {
    const custEditHtml = renderCustomerFormHtml({
      mode: "edit",
      values: { customerId: "c1", customerCode: "IMMUT-01", customerName: "PT Edit" },
      errors: { pic1Name: "PIC1 Name is required." },
      formError: "Validation failed"
    });
    expect(custEditHtml).toContain('readonly aria-readonly="true"');
    expect(custEditHtml).toContain("PIC1 Name is required.");
    expect(custEditHtml).toContain("customer-form-error");

    const locHtml = renderLocationFormHtml({
      mode: "edit",
      customer: { customerId: "c1", customerCode: "IMMUT-01", customerName: "PT Edit" },
      values: { locationName: "Pit 1", locationCode: "SITE-01", status: "ACTIVE" },
      errors: { locationCode: "Location Code must be unique within this Customer." }
    });
    expect(locHtml).toContain('id="customerDisplay"');
    expect(locHtml).toContain('readonly');
    expect(locHtml).toContain("cannot be reassigned");
    expect(locHtml).toContain("Location Code must be unique within this Customer.");
  });

  it("API client parses errors cleanly and omits dev headers when dev adapter is disabled", async () => {
    let seenHeaders = null;
    const client = createApiClient({
      isDevAdapter: () => false,
      fetchImpl: async (_url, init) => {
        seenHeaders = init.headers;
        return new Response(
          JSON.stringify({
            error: { code: "FORBIDDEN", message: "Forbidden", fieldErrors: { role: "Superuser only" } }
          }),
          { status: 403, headers: { "Content-Type": "application/json", "X-Correlation-Id": "req-123" } }
        );
      }
    });

    await expect(client.createCustomer({})).rejects.toBeInstanceOf(ApiClientError);
    expect(seenHeaders["X-Dev-User-Role"]).toBeUndefined();
  });

  it("serves index.html with loading state and styles.css with responsive mobile breakpoints", async () => {
    const htmlRes = await worker.fetch(new Request("http://localhost/"), env);
    expect(htmlRes.status).toBe(200);
    const html = await htmlRes.text();
    expect(html).toContain("Loading PT TPB Master Data");
    expect(html).toContain("confirm-dialog");
    expect(html).toContain("toast-region");

    const cssRes = await worker.fetch(new Request("http://localhost/styles.css"), env);
    expect(cssRes.status).toBe(200);
    const stylesCss = await cssRes.text();
    expect(stylesCss).toContain("@media (max-width: 720px)");
    expect(stylesCss).toContain(".mobile-cards");
    expect(stylesCss).toContain(".desktop-table");
  });
});
