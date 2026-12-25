/**
 * Loads all Customers and their Work Locations for assignment checkboxes.
 * Admin-only views; backend still enforces Superuser write permission.
 */
export async function loadAllLocations(api) {
  const customersRes = await api.listCustomers({ status: "ALL", limit: 100 });
  const customers = customersRes.items ?? [];
  const details = await Promise.all(
    customers.map(async (c) => {
      try {
        const res = await api.getCustomer(c.customerId);
        return res.data;
      } catch {
        return null;
      }
    })
  );
  const locations = [];
  for (const customer of details) {
    if (!customer) continue;
    for (const loc of customer.workLocations ?? []) {
      locations.push({
        workLocationId: loc.workLocationId,
        locationCode: loc.locationCode,
        locationName: loc.locationName,
        status: loc.status,
        customerId: customer.customerId,
        customerName: customer.customerName,
        customerCode: customer.customerCode
      });
    }
  }
  return locations;
}

export function renderLocationCheckboxesHtml(locations, selectedIds = []) {
  const selected = new Set(selectedIds);
  if (!locations.length) {
    return `<p class="field-help">No Work Locations exist yet. Create them in Customer Master first.</p>`;
  }
  return `<div class="checkbox-grid">${locations
    .map(
      (loc) => `
      <label class="checkbox-row">
        <input type="checkbox" name="workLocationIds" value="${escapeAttr(loc.workLocationId)}" ${
          selected.has(loc.workLocationId) ? "checked" : ""
        } />
        <span>${escapeHtml(loc.customerName)} — ${escapeHtml(loc.locationName)} (${escapeHtml(loc.locationCode)})${
          loc.status !== "ACTIVE" ? " [INACTIVE]" : ""
        }</span>
      </label>`
    )
    .join("")}</div>`;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeAttr(value) {
  return escapeHtml(value);
}
