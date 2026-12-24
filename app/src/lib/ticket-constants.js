export const TICKET_STATUSES = Object.freeze([
  "QUEUED",
  "IN_PROGRESS",
  "PENDING",
  "AWAITING_VERIFICATION",
  "REVISION",
  "CLOSED",
  "CANCELLED"
]);

export const ACTIONABLE_TICKET_STATUSES = Object.freeze(["REVISION", "QUEUED", "PENDING"]);
export const TERMINAL_TICKET_STATUSES = Object.freeze(["CLOSED", "CANCELLED"]);

export const TICKET_KINDS = Object.freeze({
  OPERATIONAL: "OPERATIONAL",
  REPORT: "REPORT"
});

export const OPERATIONAL_TICKET_TYPES = Object.freeze([
  "INSTALLATION",
  "MAINTENANCE_PM",
  "MAINTENANCE_UNPLANNED",
  "DISMANTLE",
  "DOWNLOAD_LOG_DATA"
]);

export const ALL_TICKET_TYPES = Object.freeze([...OPERATIONAL_TICKET_TYPES, "REPORT"]);

export const TICKET_TYPE_LABELS = Object.freeze({
  INSTALLATION: "Installation",
  MAINTENANCE_PM: "Maintenance (PM)",
  MAINTENANCE_UNPLANNED: "Maintenance (Unplanned)",
  DISMANTLE: "Dismantle",
  DOWNLOAD_LOG_DATA: "Download Log Data",
  REPORT: "Report Ticket"
});

/**
 * Priority values are not frozen in the canonical specification ("values to be frozen").
 * Interim local values: NORMAL and URGENT (URGENT appears in the UI wireframe).
 * Sorting never uses priority (accepted UI v2 queue order is REVISION, age, Ticket ID).
 */
export const TICKET_PRIORITIES = Object.freeze(["NORMAL", "URGENT"]);

export const REPORT_CATEGORIES = Object.freeze(["DAILY", "WEEKLY", "MONTHLY", "AD_HOC"]);
export const REPORT_CATEGORY_LABELS = Object.freeze({
  DAILY: "Daily",
  WEEKLY: "Weekly",
  MONTHLY: "Monthly",
  AD_HOC: "Ad Hoc"
});

/**
 * Controlled Pending reasons from PRD v2.0 / DEC-035.
 * AUTO_PENDING_DAY_BOUNDARY is system-only and cannot be supplied by a user command.
 */
export const PENDING_REASONS = Object.freeze({
  NO_VEHICLE_BREAKDOWN: "No Vehicle (Breakdown)",
  NO_VEHICLE_OPERATIONAL: "No Vehicle (Operational)",
  NO_VEHICLE_NOT_ON_SITE: "No Vehicle (Not on Site)",
  RAINING: "Raining",
  RESCHEDULE_BY_CUSTOMER: "Reschedule by Customer",
  RESCHEDULE_BY_SUPERVISOR: "Reschedule by supervisor",
  NOT_BRINGING_SPARE_PARTS: "Not Bringing Spare parts",
  MODULE_ERROR: "Module Error",
  USER_HEALTH_ISSUES: "User Health Issues",
  PERMIT_BLOCKED: "permit Blocked",
  NO_PICK_UP: "No Pick Up",
  CUSTOMER_CANNOT_BE_REACHED: "Customer cannot be reached",
  SITE_INCIDENT: "Site Incident"
});

export const AUTO_PENDING_DAY_BOUNDARY_REASON = "AUTO_PENDING_DAY_BOUNDARY";

/**
 * Controlled Revision reasons from PRD v2.0 / DEC-034.
 */
export const REVISION_REASONS = Object.freeze({
  WRONG_SETTING: "Wrong Setting",
  WRONG_PARTS: "Wrong Parts",
  DETAIL_INCOMPLETE: "Detail incomplete",
  FAKE_DOCUMENTATION: "Fake Documentation"
});
