export const TICKET_STATUS_LABELS = Object.freeze({
  QUEUED: "QUEUED",
  IN_PROGRESS: "IN PROGRESS",
  PENDING: "PENDING",
  AWAITING_VERIFICATION: "AWAITING VERIFICATION",
  REVISION: "REVISION",
  CLOSED: "CLOSED",
  CANCELLED: "CANCELLED"
});

export const OPERATIONAL_TYPES = Object.freeze([
  { value: "INSTALLATION", label: "Installation" },
  { value: "MAINTENANCE_PM", label: "Maintenance (PM)" },
  { value: "MAINTENANCE_UNPLANNED", label: "Maintenance (Unplanned)" },
  { value: "DISMANTLE", label: "Dismantle" },
  { value: "DOWNLOAD_LOG_DATA", label: "Download Log Data" }
]);

export const REPORT_CATEGORIES = Object.freeze([
  { value: "DAILY", label: "Daily" },
  { value: "WEEKLY", label: "Weekly" },
  { value: "MONTHLY", label: "Monthly" },
  { value: "AD_HOC", label: "Ad Hoc" }
]);

export const PENDING_REASONS = Object.freeze([
  ["NO_VEHICLE_BREAKDOWN", "No Vehicle (Breakdown)"],
  ["NO_VEHICLE_OPERATIONAL", "No Vehicle (Operational)"],
  ["NO_VEHICLE_NOT_ON_SITE", "No Vehicle (Not on Site)"],
  ["RAINING", "Raining"],
  ["RESCHEDULE_BY_CUSTOMER", "Reschedule by Customer"],
  ["RESCHEDULE_BY_SUPERVISOR", "Reschedule by supervisor"],
  ["NOT_BRINGING_SPARE_PARTS", "Not Bringing Spare parts"],
  ["MODULE_ERROR", "Module Error"],
  ["USER_HEALTH_ISSUES", "User Health Issues"],
  ["PERMIT_BLOCKED", "permit Blocked"],
  ["NO_PICK_UP", "No Pick Up"],
  ["CUSTOMER_CANNOT_BE_REACHED", "Customer cannot be reached"],
  ["SITE_INCIDENT", "Site Incident"]
]);

export const REVISION_REASONS = Object.freeze([
  ["WRONG_SETTING", "Wrong Setting"],
  ["WRONG_PARTS", "Wrong Parts"],
  ["DETAIL_INCOMPLETE", "Detail incomplete"],
  ["FAKE_DOCUMENTATION", "Fake Documentation"]
]);

function text(value) {
  return String(value ?? "").trim();
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function validateTicketForm(values, kind = "OPERATIONAL") {
  const errors = {};
  const customerId = text(values.customerId);
  if (!customerId) errors.customerId = "Customer is required.";

  const summary = text(values.summary);
  if (!summary) errors.summary = "Summary is required.";

  const verifierUserId = text(values.verifierUserId);
  if (!verifierUserId) errors.verifierUserId = "Supervisor verifier is required.";

  if (kind === "REPORT") {
    const reportTitle = text(values.reportTitle);
    if (!reportTitle) errors.reportTitle = "Report Title is required.";
    const reportCategory = text(values.reportCategory);
    if (!reportCategory) errors.reportCategory = "Report category is required.";
    const startDate = text(values.periodStart);
    const endDate = text(values.periodEnd);
    if (!DATE_RE.test(startDate)) errors.periodStart = "Period Start must be a valid date (YYYY-MM-DD).";
    if (!DATE_RE.test(endDate)) errors.periodEnd = "Period End must be a valid date (YYYY-MM-DD).";
    if (DATE_RE.test(startDate) && DATE_RE.test(endDate) && startDate > endDate) {
      errors.periodEnd = "Period End must be on or after Period Start.";
    }
    return errors;
  }

  if (!text(values.workLocationId)) errors.workLocationId = "Work Location is required for an Operational Ticket.";
  if (!text(values.ticketType)) errors.ticketType = "Ticket Type is required.";
  if (!text(values.vehicleId)) errors.vehicleId = "Vehicle ID is required for an Operational Ticket.";
  const priority = text(values.priority || "NORMAL");
  if (!["NORMAL", "URGENT"].includes(priority)) errors.priority = "Priority must be NORMAL or URGENT.";
  return errors;
}
