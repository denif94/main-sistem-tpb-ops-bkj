export const WORK_STAGE_DEFINITIONS = Object.freeze([
  {
    code: "PREPARE",
    sequence: 1,
    label: "Work Preparation",
    outcomeCode: "PREPARED",
    guidance: "Confirm Ticket, Customer, Work Location, vehicle, assigned worker, tools/spares and permit/readiness.",
    reportGuidance: "Confirm report request scope, Customer, period and available source records.",
    categories: ["PREPARATION_CONTEXT", "WORK_DOCUMENT", "SOURCE_RECORD", "OTHER"],
    checklist: [
      { key: "scopeConfirmed", label: "Ticket/report scope and Customer confirmed" },
      { key: "toolsOrSourceReady", label: "Tools, spares or source records ready" },
      { key: "readinessChecked", label: "Permit, readiness or access checked" }
    ]
  },
  {
    code: "ARRIVE_CHECK",
    sequence: 2,
    label: "Arrival & Pre-Work Inspection",
    outcomeCode: "ARRIVE_CHECKED",
    guidance: "Confirm arrival at the target vehicle and safe work condition before intervention.",
    reportGuidance: "Collect source records/data and confirm the target information context.",
    categories: ["VEHICLE_CONTEXT", "WORK_TARGET", "SOURCE_RECORD", "OTHER"],
    checklist: [
      { key: "targetIdentified", label: "Target vehicle/site or report scope identified" },
      { key: "contextChecked", label: "Vehicle/cabin or source context captured" },
      { key: "safetyOrAccessChecked", label: "Safe work condition or data access checked" }
    ]
  },
  {
    code: "BASELINE",
    sequence: 3,
    label: "Initial Condition & Device Identification",
    outcomeCode: "BASELINE_RECORDED",
    guidance: "Capture before-condition and readable device identity SN/IMEI/Unit ID/GSM as applicable.",
    reportGuidance: "Inventory source records, analysis basis and existing conditions.",
    categories: ["DEVICE_LABEL", "BEFORE_CONDITION", "IDENTITY_OLD", "SOURCE_RECORD", "ANALYSIS_BASIS", "OTHER"],
    checklist: [
      { key: "baselineCaptured", label: "Initial/before condition or source inventory captured" },
      { key: "identityOrSourceRecorded", label: "Device identity or analysis basis recorded" }
    ]
  },
  {
    code: "EXECUTE",
    sequence: 4,
    label: "Work Execution",
    outcomeCode: "EXECUTION_RECORDED",
    guidance: "Capture actual work/action. When SN/IMEI/GSM changes, capture old and new value evidence. Record replacement parts/outcome.",
    reportGuidance: "Draft/compile the report from the recorded source data.",
    categories: [
      "WORK_ACTION",
      "REPLACEMENT_PART",
      "IDENTITY_OLD",
      "IDENTITY_NEW",
      "SOURCE_RECORD",
      "ANALYSIS_BASIS",
      "DRAFT_REPORT",
      "OTHER"
    ],
    checklist: [
      { key: "workPerformed", label: "Work action or report drafting performed" },
      { key: "outcomeRecorded", label: "Structured outcome, parts or draft recorded" }
    ]
  },
  {
    code: "TEST",
    sequence: 5,
    label: "Functional Testing & Validation",
    outcomeCode: "TEST_RECORDED",
    guidance: "Verify function/output, connection/configuration and selected repair result; capture test outcome.",
    reportGuidance: "Perform internal quality check and reconciliation of the report data.",
    categories: ["TEST_OUTCOME", "QUALITY_CHECK", "OTHER"],
    checklist: [
      { key: "functionOrQualityChecked", label: "Function test or quality check performed" },
      { key: "configurationOrReconciliationChecked", label: "Configuration or data reconciliation verified" }
    ]
  },
  {
    code: "HANDOVER",
    sequence: 6,
    label: "Final Documentation & Handover",
    outcomeCode: "HANDOVER_READY",
    guidance: "Capture final condition/device state and customer acknowledgement where available, then submit for verification.",
    reportGuidance: "Attach the final PDF output and complete handover/report documentation.",
    categories: ["FINAL_CONDITION", "HANDOVER_ACK", "FINAL_DOCUMENT", "OTHER"],
    checklist: [
      { key: "finalConditionCaptured", label: "Final condition or final report captured" },
      { key: "documentationComplete", label: "Documentation complete (Report: final PDF attached)" },
      { key: "handoverAcknowledged", label: "Handover/acknowledgement recorded where available" }
    ]
  }
]);

export const STAGE_CODES = Object.freeze(WORK_STAGE_DEFINITIONS.map((s) => s.code));

export const EVIDENCE_CATEGORY_LABELS = Object.freeze({
  PREPARATION_CONTEXT: "Preparation / context",
  WORK_DOCUMENT: "Work document / permit",
  VEHICLE_CONTEXT: "Vehicle / cabin context",
  WORK_TARGET: "Work target",
  DEVICE_LABEL: "Device label / identity",
  BEFORE_CONDITION: "Before / initial condition",
  IDENTITY_OLD: "Old identity value evidence",
  IDENTITY_NEW: "New identity value evidence",
  WORK_ACTION: "Work action",
  REPLACEMENT_PART: "Replacement part / component",
  TEST_OUTCOME: "Test outcome",
  FINAL_CONDITION: "Final condition",
  HANDOVER_ACK: "Handover acknowledgement",
  SOURCE_RECORD: "Source record / data",
  ANALYSIS_BASIS: "Analysis basis",
  DRAFT_REPORT: "Draft report",
  QUALITY_CHECK: "Quality check / reconciliation",
  FINAL_DOCUMENT: "Final report document (PDF)",
  OTHER: "Other (explanation required)"
});

export const IDENTITY_FIELDS = Object.freeze(["SN", "IMEI", "GSM"]);

export const TYPE_STAGE_GUIDANCE = Object.freeze({
  INSTALLATION: {
    PREPARE: "Preparation/context and required permit/readiness.",
    ARRIVE_CHECK: "Vehicle and cabin context before installation.",
    BASELINE: "Device label and existing SN/IMEI/Unit ID/GSM before installation where applicable.",
    EXECUTE: "Mounting, wiring/power and installed position. Old/new identity evidence when SN/IMEI/GSM changes.",
    TEST: "GPS/dashcam function, configuration and connection.",
    HANDOVER: "Final installed condition and handover."
  },
  MAINTENANCE_PM: {
    PREPARE: "PM scope, tools and spares readiness.",
    ARRIVE_CHECK: "Vehicle and device context.",
    BASELINE: "Before condition and current device identity.",
    EXECUTE: "Checklist-based maintenance actions and any selected repair/parts; old/new identity evidence if replaced.",
    TEST: "Functional test and checklist result.",
    HANDOVER: "Final condition, maintenance date and handover."
  },
  MAINTENANCE_UNPLANNED: {
    PREPARE: "Fault report, tools and spares readiness.",
    ARRIVE_CHECK: "Vehicle and fault context.",
    BASELINE: "Fault/diagnostic condition and device identity.",
    EXECUTE: "Selected repair outcome and parts; old/new identity photos for replacement.",
    TEST: "Functional test proving the repair outcome.",
    HANDOVER: "Final condition, repair summary and handover."
  },
  DISMANTLE: {
    PREPARE: "Dismantle authorization and readiness.",
    ARRIVE_CHECK: "Vehicle and device context.",
    BASELINE: "Active device identity and before condition.",
    EXECUTE: "Safe removal and device/part identity evidence.",
    TEST: "Confirm device removed and system state.",
    HANDOVER: "Removed device, vehicle after-condition and linked Dismantle transaction reference."
  },
  DOWNLOAD_LOG_DATA: {
    PREPARE: "Request, log period, tools and access readiness.",
    ARRIVE_CHECK: "Vehicle and device context.",
    BASELINE: "Device identity and requested log period.",
    EXECUTE: "Download action.",
    TEST: "Validate file/output completeness.",
    HANDOVER: "Attach output file/reference and handover."
  },
  REPORT: {
    PREPARE: "Request scope, Customer and period.",
    ARRIVE_CHECK: "Source records/data collection.",
    BASELINE: "Source inventory and analysis basis.",
    EXECUTE: "Draft/compile report.",
    TEST: "Internal quality check and reconciliation.",
    HANDOVER: "Final PDF output and handover."
  }
});

export const ATTACHMENT_LIMITS = Object.freeze({
  JPEG_MAX_BYTES: 1024 * 1024,
  PDF_MAX_BYTES: 5 * 1024 * 1024,
  JPEG_MAX_DIMENSION: 960,
  MAX_PHOTOS_PER_TICKET: 20,
  MAX_PDFS_PER_TICKET: 5,
  UPLOAD_TOKEN_TTL_MS: 15 * 60 * 1000
});

export function getStageDefinition(stageCode) {
  return WORK_STAGE_DEFINITIONS.find((stage) => stage.code === stageCode) ?? null;
}

export function allowedCategoriesForStage(stageCode) {
  return getStageDefinition(stageCode)?.categories ?? [];
}

export function getStageRequirements(ticketType, ticketKind) {
  const typeKey = ticketKind === "REPORT" ? "REPORT" : ticketType;
  const guidanceMap = TYPE_STAGE_GUIDANCE[typeKey] ?? TYPE_STAGE_GUIDANCE[ticketType] ?? {};
  return WORK_STAGE_DEFINITIONS.map((stage) => ({
    code: stage.code,
    sequence: stage.sequence,
    label: stage.label,
    outcomeCode: stage.outcomeCode,
    guidance: guidanceMap[stage.code] ?? stage.guidance,
    categories: [...stage.categories],
    checklist: stage.checklist.map((item) => ({ ...item })),
    minEvidence: ticketKind === "REPORT" ? "At least one document/source evidence file; final stage requires a PDF." : "At least one readable JPEG photo."
  }));
}
