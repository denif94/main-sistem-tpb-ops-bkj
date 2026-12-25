import { ApiError, ERROR_CODES } from "./errors.js";
import {
  OPERATIONAL_TICKET_TYPES,
  PENDING_REASONS,
  REVISION_REASONS,
  REPORT_CATEGORIES,
  TICKET_PRIORITIES
} from "./ticket-constants.js";
import { isValidWitaDate } from "./wita.js";

const MAX_SHORT_TEXT = 200;
const MAX_SUMMARY = 2000;
const MAX_NOTE = 1000;
const MAX_REASON = 500;
const MAX_VEHICLE_ID = 80;
const MAX_EVIDENCE_REFS = 10;

function trimmedString(value) {
  return typeof value === "string" ? value.trim() : "";
}

function optionalTrimmed(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") return "__INVALID__";
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function fail(message, fieldErrors, code = ERROR_CODES.VALIDATION_ERROR) {
  throw new ApiError(400, code, message, fieldErrors ?? null);
}

const OPERATIONAL_CREATE_KEYS = new Set([
  "ticketKind",
  "customerId",
  "workLocationId",
  "vehicleId",
  "ticketType",
  "priority",
  "summary",
  "verifierUserId"
]);

const REPORT_CREATE_KEYS = new Set([
  "ticketKind",
  "customerId",
  "reportTitle",
  "reportingCategory",
  "reportingPeriod",
  "requestSource",
  "requestorName",
  "requestorContact",
  "summary",
  "verifierUserId"
]);

export function validateCreateTicketPayload(payload) {
  const fieldErrors = {};
  const ticketKind = trimmedString(payload.ticketKind).toUpperCase();

  if (ticketKind !== "OPERATIONAL" && ticketKind !== "REPORT") {
    fieldErrors.ticketKind = "Ticket kind must be OPERATIONAL or REPORT.";
  }

  const customerId = trimmedString(payload.customerId);
  if (!customerId) fieldErrors.customerId = "Customer is required.";

  const summary = trimmedString(payload.summary);
  if (!summary) {
    fieldErrors.summary = "Summary is required.";
  } else if (summary.length > MAX_SUMMARY) {
    fieldErrors.summary = `Summary must be at most ${MAX_SUMMARY} characters.`;
  }

  const verifierUserId = trimmedString(payload.verifierUserId);
  if (!verifierUserId) fieldErrors.verifierUserId = "Supervisor verifier is required.";
  else if (verifierUserId.length > 80) fieldErrors.verifierUserId = "Supervisor verifier is invalid.";

  const allowedKeys = ticketKind === "REPORT" ? REPORT_CREATE_KEYS : OPERATIONAL_CREATE_KEYS;
  if (ticketKind === "REPORT" || ticketKind === "OPERATIONAL") {
    const extra = Object.keys(payload).filter((k) => !allowedKeys.has(k));
    if (extra.length > 0) {
      throw new ApiError(
        400,
        ERROR_CODES.VALIDATION_ERROR,
        `Unsupported field(s) for ${ticketKind} Ticket: ${extra.join(", ")}.`
      );
    }
  }

  if (ticketKind === "OPERATIONAL") {
    const ticketType = trimmedString(payload.ticketType).toUpperCase();
    if (!OPERATIONAL_TICKET_TYPES.includes(ticketType)) {
      fieldErrors.ticketType =
        "Ticket type must be Installation, Maintenance (PM), Maintenance (Unplanned), Dismantle, or Download Log Data.";
    }

    const workLocationId = trimmedString(payload.workLocationId);
    if (!workLocationId) fieldErrors.workLocationId = "Work Location is required for an Operational Ticket.";

    const vehicleId = trimmedString(payload.vehicleId);
    if (!vehicleId) {
      fieldErrors.vehicleId = "Vehicle ID is required for an Operational Ticket.";
    } else if (vehicleId.length > MAX_VEHICLE_ID) {
      fieldErrors.vehicleId = `Vehicle ID must be at most ${MAX_VEHICLE_ID} characters.`;
    }

    const priority = trimmedString(payload.priority || "NORMAL").toUpperCase();
    if (!TICKET_PRIORITIES.includes(priority)) {
      fieldErrors.priority = "Priority must be NORMAL or URGENT.";
    }

    if (Object.keys(fieldErrors).length > 0) {
      fail("Ticket validation failed.", fieldErrors);
    }

    return {
      ticketKind: "OPERATIONAL",
      ticketType,
      customerId,
      workLocationId,
      vehicleId,
      priority,
      summary,
      verifierUserId,
      report: null
    };
  }

  // REPORT Ticket: Customer only for operational association; no Vehicle ID / Work Location.
  const reportTitle = trimmedString(payload.reportTitle);
  if (!reportTitle) {
    fieldErrors.reportTitle = "Report Title is required.";
  } else if (reportTitle.length > MAX_SHORT_TEXT) {
    fieldErrors.reportTitle = `Report Title must be at most ${MAX_SHORT_TEXT} characters.`;
  }

  const reportingCategory = trimmedString(payload.reportingCategory).toUpperCase();
  if (!REPORT_CATEGORIES.includes(reportingCategory)) {
    fieldErrors.reportingCategory = "Report category must be DAILY, WEEKLY, MONTHLY, or AD_HOC.";
  }

  const reportPeriod = payload.reportingPeriod;
  let startDate = null;
  let endDate = null;
  if (!reportPeriod || typeof reportPeriod !== "object" || Array.isArray(reportPeriod)) {
    fieldErrors.reportingPeriod = "Reporting period with startDate and endDate is required.";
  } else {
    const extraPeriodKeys = Object.keys(reportPeriod).filter((k) => !["startDate", "endDate"].includes(k));
    if (extraPeriodKeys.length > 0) {
      fieldErrors.reportingPeriod = "Reporting period accepts only startDate and endDate.";
    }
    startDate = trimmedString(reportPeriod.startDate);
    endDate = trimmedString(reportPeriod.endDate);
    if (!isValidWitaDate(startDate)) {
      fieldErrors.periodStart = "Period Start must be a valid WITA date (YYYY-MM-DD).";
    }
    if (!isValidWitaDate(endDate)) {
      fieldErrors.periodEnd = "Period End must be a valid WITA date (YYYY-MM-DD).";
    }
    if (isValidWitaDate(startDate) && isValidWitaDate(endDate) && startDate > endDate) {
      fieldErrors.periodEnd = "Period End must be on or after Period Start.";
    }
  }

  const requestSource = optionalTrimmed(payload.requestSource);
  const requestorName = optionalTrimmed(payload.requestorName);
  const requestorContact = optionalTrimmed(payload.requestorContact);
  for (const [key, value] of [
    ["requestSource", requestSource],
    ["requestorName", requestorName],
    ["requestorContact", requestorContact]
  ]) {
    if (value === "__INVALID__") fieldErrors[key] = `${key} must be text.`;
    else if (value && value.length > MAX_SHORT_TEXT) fieldErrors[key] = `${key} must be at most ${MAX_SHORT_TEXT} characters.`;
  }

  const priority = trimmedString(payload.priority || "NORMAL").toUpperCase();
  if (!TICKET_PRIORITIES.includes(priority)) {
    fieldErrors.priority = "Priority must be NORMAL or URGENT.";
  }

  if (Object.keys(fieldErrors).length > 0) {
    fail("Report Ticket validation failed.", fieldErrors);
  }

  return {
    ticketKind: "REPORT",
    ticketType: "REPORT",
    customerId,
    workLocationId: null,
    vehicleId: null,
    priority: "NORMAL",
    summary,
    verifierUserId,
    report: {
      reportTitle,
      reportCategory: reportingCategory,
      periodStart: startDate,
      periodEnd: endDate,
      requestSource: requestSource ?? null,
      requestorName: requestorName ?? null,
      requestorContact: requestorContact ?? null
    }
  };
}

export function validateReleasePayload(payload) {
  const extra = Object.keys(payload).filter((k) => k !== "reasonCode");
  if (extra.length > 0) fail(`Unsupported payload field(s): ${extra.join(", ")}.`);
  const reasonCode = optionalTrimmed(payload.reasonCode);
  if (reasonCode === "__INVALID__") fail("reasonCode must be text.", { reasonCode: "Reason code must be text." });
  if (reasonCode && reasonCode.length > MAX_REASON) {
    fail("Reason is too long.", { reasonCode: `Reason must be at most ${MAX_REASON} characters.` });
  }
  return { reasonCode };
}

export function validatePendingPayload(payload) {
  const extra = Object.keys(payload).filter((k) => k !== "reasonCode");
  if (extra.length > 0) fail(`Unsupported payload field(s): ${extra.join(", ")}.`);
  const reasonCode = trimmedString(payload.reasonCode).toUpperCase();
  if (!reasonCode) {
    fail("A controlled Pending reason is required.", { reasonCode: "Select a Pending reason." }, ERROR_CODES.REASON_REQUIRED);
  }
  if (!Object.prototype.hasOwnProperty.call(PENDING_REASONS, reasonCode)) {
    fail("Pending reason is not an approved controlled value.", {
      reasonCode: "Select an approved Pending reason."
    });
  }
  return { reasonCode };
}

export function validateCompletionPayload(payload) {
  const allowed = new Set(["evidenceRefs", "attachmentIds", "finalOutputRef", "finalOutputAttachmentId", "note"]);
  const extra = Object.keys(payload).filter((k) => !allowed.has(k));
  if (extra.length > 0) fail(`Unsupported payload field(s): ${extra.join(", ")}.`);

  const fieldErrors = {};
  const rawRefs = payload.evidenceRefs;
  const evidenceRefs = [];
  if (rawRefs !== undefined) {
    if (!Array.isArray(rawRefs) || rawRefs.length === 0) {
      fieldErrors.evidenceRefs = "At least one execution or submission evidence reference is required.";
    } else if (rawRefs.length > MAX_EVIDENCE_REFS) {
      fieldErrors.evidenceRefs = `At most ${MAX_EVIDENCE_REFS} evidence references are allowed per submission.`;
    } else {
      for (const item of rawRefs) {
        if (typeof item !== "string" || !item.trim()) {
          fieldErrors.evidenceRefs = "Every evidence reference must be non-empty text.";
          break;
        }
        const trimmed = item.trim();
        if (trimmed.length > MAX_SHORT_TEXT) {
          fieldErrors.evidenceRefs = `Each evidence reference must be at most ${MAX_SHORT_TEXT} characters.`;
          break;
        }
        evidenceRefs.push(trimmed);
      }
    }
  }

  const attachmentIds = [];
  if (payload.attachmentIds !== undefined) {
    if (!Array.isArray(payload.attachmentIds) || payload.attachmentIds.length === 0) {
      fieldErrors.attachmentIds = "attachmentIds must be a non-empty array when supplied.";
    } else if (payload.attachmentIds.length > 50) {
      fieldErrors.attachmentIds = "At most 50 attachment IDs are allowed per submission.";
    } else {
      const seen = new Set();
      for (const item of payload.attachmentIds) {
        if (typeof item !== "string" || !item.trim()) {
          fieldErrors.attachmentIds = "Every attachment ID must be non-empty text.";
          break;
        }
        const trimmed = item.trim();
        if (trimmed.length > 100) {
          fieldErrors.attachmentIds = "Each attachment ID must be at most 100 characters.";
          break;
        }
        if (seen.has(trimmed)) {
          fieldErrors.attachmentIds = "Duplicate attachment IDs are not allowed.";
          break;
        }
        seen.add(trimmed);
        attachmentIds.push(trimmed);
      }
    }
  }

  const finalOutputRef = optionalTrimmed(payload.finalOutputRef);
  if (finalOutputRef === "__INVALID__") {
    fieldErrors.finalOutputRef = "Final output reference must be text.";
  } else if (finalOutputRef && finalOutputRef.length > MAX_SHORT_TEXT) {
    fieldErrors.finalOutputRef = `Final output reference must be at most ${MAX_SHORT_TEXT} characters.`;
  }

  const finalOutputAttachmentId = optionalTrimmed(payload.finalOutputAttachmentId);
  if (finalOutputAttachmentId === "__INVALID__") {
    fieldErrors.finalOutputAttachmentId = "Final output attachment ID must be text.";
  } else if (finalOutputAttachmentId && finalOutputAttachmentId.length > 100) {
    fieldErrors.finalOutputAttachmentId = "Final output attachment ID must be at most 100 characters.";
  }

  const note = optionalTrimmed(payload.note);
  if (note === "__INVALID__") fieldErrors.note = "Note must be text.";
  else if (note && note.length > MAX_NOTE) fieldErrors.note = `Note must be at most ${MAX_NOTE} characters.`;

  if (Object.keys(fieldErrors).length > 0) {
    fail("Completion evidence is incomplete.", fieldErrors, ERROR_CODES.EVIDENCE_INCOMPLETE);
  }

  return {
    evidenceRefs,
    attachmentIds,
    finalOutputRef: finalOutputRef ?? null,
    finalOutputAttachmentId: finalOutputAttachmentId ?? null,
    note: note ?? null
  };
}

export function validateVerificationPayload(payload) {
  const extra = Object.keys(payload).filter((k) => !["decision", "reasonCode"].includes(k));
  if (extra.length > 0) fail(`Unsupported payload field(s): ${extra.join(", ")}.`);

  const decision = trimmedString(payload.decision).toUpperCase();
  if (decision !== "APPROVE" && decision !== "RETURN") {
    fail("Verification decision must be APPROVE or RETURN.", {
      decision: "Decision must be APPROVE or RETURN."
    });
  }

  let reasonCode = null;
  if (decision === "RETURN") {
    reasonCode = trimmedString(payload.reasonCode).toUpperCase();
    if (!reasonCode) {
      fail("A controlled Revision reason is required to return a Ticket.", {
        reasonCode: "Select a Revision reason."
      }, ERROR_CODES.REASON_REQUIRED);
    }
    if (!Object.prototype.hasOwnProperty.call(REVISION_REASONS, reasonCode)) {
      fail("Revision reason is not an approved controlled value.", {
        reasonCode: "Select an approved Revision reason."
      });
    }
  } else if (payload.reasonCode !== undefined && payload.reasonCode !== null && payload.reasonCode !== "") {
    fail("reasonCode is only allowed for RETURN decisions.", {
      reasonCode: "Remove reasonCode for APPROVE."
    });
  }

  return { decision, reasonCode };
}

export function validateCancelPayload(payload) {
  const extra = Object.keys(payload).filter((k) => k !== "reason");
  if (extra.length > 0) fail(`Unsupported payload field(s): ${extra.join(", ")}.`);
  const reason = trimmedString(payload.reason);
  if (!reason) {
    fail("A cancellation reason is required.", { reason: "Enter a cancellation reason." }, ERROR_CODES.REASON_REQUIRED);
  }
  if (reason.length > MAX_REASON) {
    fail("Cancellation reason is too long.", { reason: `Reason must be at most ${MAX_REASON} characters.` });
  }
  return { reason };
}
export function validateDispatchPayload(payload) {
  const allowed = new Set(["technicianUserId"]);
  const extra = Object.keys(payload).filter((k) => !allowed.has(k));
  if (extra.length > 0) fail(`Unsupported payload field(s): ${extra.join(", ")}.`);
  const technicianUserId = trimmedString(payload.technicianUserId);
  if (!technicianUserId) {
    fail("A named Technician is required for dispatch.", {
      technicianUserId: "Select an active Technician assigned to this Work Location."
    });
  }
  if (technicianUserId.length > 80) {
    fail("Technician user ID is invalid.", { technicianUserId: "Technician user ID is invalid." });
  }
  return { technicianUserId };
}

export function validateForceReleasePayload(payload) {
  const extra = Object.keys(payload).filter((k) => k !== "reason");
  if (extra.length > 0) fail(`Unsupported payload field(s): ${extra.join(", ")}.`);
  const reason = trimmedString(payload.reason);
  if (!reason) {
    fail("A reason is required to force release a claim.", { reason: "Enter the force-release reason." }, ERROR_CODES.REASON_REQUIRED);
  }
  if (reason.length > MAX_REASON) {
    fail("Force-release reason is too long.", { reason: `Reason must be at most ${MAX_REASON} characters.` });
  }
  return { reason };
}

export function validateReassignVerifierPayload(payload) {
  const allowed = new Set(["verifierUserId", "reason"]);
  const extra = Object.keys(payload).filter((k) => !allowed.has(k));
  if (extra.length > 0) fail(`Unsupported payload field(s): ${extra.join(", ")}.`);
  const fieldErrors = {};
  const verifierUserId = trimmedString(payload.verifierUserId);
  if (!verifierUserId) fieldErrors.verifierUserId = "Select an eligible independent Supervisor.";
  else if (verifierUserId.length > 80) fieldErrors.verifierUserId = "Verifier user ID is invalid.";
  const reason = trimmedString(payload.reason);
  if (!reason) fieldErrors.reason = "Enter the verifier reassignment reason.";
  else if (reason.length > MAX_REASON) fieldErrors.reason = `Reason must be at most ${MAX_REASON} characters.`;
  if (Object.keys(fieldErrors).length > 0) {
    fail("Verifier reassignment validation failed.", fieldErrors, fieldErrors.reason && !fieldErrors.verifierUserId ? ERROR_CODES.REASON_REQUIRED : ERROR_CODES.VALIDATION_ERROR);
  }
  return { verifierUserId, reason };
}
