import { ApiError, ERROR_CODES } from "./errors.js";
import {
  ATTACHMENT_LIMITS,
  IDENTITY_FIELDS,
  allowedCategoriesForStage,
  getStageDefinition
} from "./evidence-constants.js";

const UPLOAD_KEYS = new Set([
  "clientAttachmentId",
  "entityType",
  "entityId",
  "workflowStage",
  "category",
  "otherDescription",
  "mediaType",
  "byteSize",
  "sha256",
  "capturedAt",
  "source",
  "fileName"
]);
const STAGE_KEYS = new Set([
  "stageCode",
  "outcomeCode",
  "checklist",
  "evidenceAttachmentIds",
  "identityChanges",
  "note"
]);
const IDENTITY_CHANGE_KEYS = new Set([
  "field",
  "oldValue",
  "newValue",
  "oldEvidenceAttachmentId",
  "newEvidenceAttachmentId"
]);
const CLIENT_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

function fail(status, code, message, fieldErrors = null) {
  throw new ApiError(status, code, message, fieldErrors ?? null);
}

function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

export function sanitizeFileName(value) {
  if (typeof value !== "string") return null;
  const base = value.replace(/\\/g, "/").split("/").pop() ?? "";
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[^A-Za-z0-9._() -]/g, "_")
    .trim()
    .slice(0, 120);
  return cleaned || null;
}

export function normalizeSha256(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

export function validateUploadIntentPayload(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    fail(400, ERROR_CODES.VALIDATION_ERROR, "Upload intent body must be a JSON object.");
  }
  const extra = Object.keys(raw).filter((key) => !UPLOAD_KEYS.has(key));
  if (extra.length > 0) {
    fail(400, ERROR_CODES.VALIDATION_ERROR, `Unsupported upload field(s): ${extra.join(", ")}.`);
  }

  const fieldErrors = {};
  const entityType = text(raw.entityType).toUpperCase();
  if (entityType !== "TICKET") {
    fieldErrors.entityType = "Only TICKET evidence is supported by this endpoint.";
  }
  const entityId = text(raw.entityId);
  if (!entityId || entityId.length > 100) fieldErrors.entityId = "entityId is required.";

  const clientAttachmentId = raw.clientAttachmentId === undefined ? null : text(raw.clientAttachmentId);
  if (clientAttachmentId !== null && !CLIENT_ID_PATTERN.test(clientAttachmentId)) {
    fieldErrors.clientAttachmentId = "clientAttachmentId must be 1-128 safe characters.";
  }

  const workflowStage = text(raw.workflowStage).toUpperCase();
  const stageDef = getStageDefinition(workflowStage);
  if (!stageDef) fieldErrors.workflowStage = "workflowStage must be a valid work stage.";

  const category = text(raw.category).toUpperCase();
  if (!category) {
    fieldErrors.category = "Evidence category is required.";
  } else if (stageDef && !allowedCategoriesForStage(workflowStage).includes(category)) {
    fieldErrors.category = `Category ${category} is not allowed for stage ${workflowStage}.`;
  }

  const otherDescription = raw.otherDescription === undefined || raw.otherDescription === null
    ? null
    : text(raw.otherDescription);
  if (category === "OTHER") {
    if (!otherDescription) fieldErrors.otherDescription = "An explanation is required when category is OTHER.";
    else if (otherDescription.length > 300) fieldErrors.otherDescription = "Other explanation must be at most 300 characters.";
  } else if (otherDescription !== null && otherDescription !== "") {
    fieldErrors.otherDescription = "otherDescription is only allowed when category is OTHER.";
  }

  const mediaType = text(raw.mediaType).toLowerCase();
  if (!["image/jpeg", "application/pdf"].includes(mediaType)) {
    fieldErrors.mediaType = "mediaType must be image/jpeg or application/pdf.";
  }
  const byteSize = raw.byteSize;
  if (!Number.isInteger(byteSize) || byteSize < 1) {
    fieldErrors.byteSize = "byteSize must be a positive integer.";
  } else if (mediaType === "image/jpeg" && byteSize > ATTACHMENT_LIMITS.JPEG_MAX_BYTES) {
    fieldErrors.byteSize = "JPEG photo must be at most 1 MB.";
  } else if (mediaType === "application/pdf" && byteSize > ATTACHMENT_LIMITS.PDF_MAX_BYTES) {
    fieldErrors.byteSize = "PDF document must be at most 5 MB.";
  }

  const sha256 = normalizeSha256(raw.sha256);
  if (!/^[0-9a-f]{64}$/.test(sha256)) {
    fieldErrors.sha256 = "sha256 must be a 64-character hex string.";
  }

  const capturedAt = raw.capturedAt;
  if (!Number.isInteger(capturedAt) || capturedAt <= 0) {
    fieldErrors.capturedAt = "capturedAt must be a positive Unix epoch millisecond value.";
  } else if (capturedAt > Date.now() + 10 * 60 * 1000) {
    fieldErrors.capturedAt = "capturedAt cannot be in the future.";
  }

  const source = text(raw.source || "FILE").toUpperCase();
  if (!["CAMERA", "FILE", "SYNC"].includes(source)) {
    fieldErrors.source = "source must be CAMERA, FILE, or SYNC.";
  }

  if (Object.keys(fieldErrors).length > 0) {
    fail(400, ERROR_CODES.VALIDATION_ERROR, "Evidence upload metadata is invalid.", fieldErrors);
  }

  if (category === "FINAL_DOCUMENT" && mediaType !== "application/pdf") {
    fail(400, ERROR_CODES.ATTACHMENT_POLICY_REJECTED, "Final report document evidence must be a PDF.", {
      mediaType: "Upload the final report as PDF."
    });
  }
  if (workflowStage === "HANDOVER" && category === "FINAL_DOCUMENT" && mediaType !== "application/pdf") {
    fail(400, ERROR_CODES.ATTACHMENT_POLICY_REJECTED, "Final report document evidence must be a PDF.");
  }

  return {
    entityType: "TICKET",
    entityId,
    clientAttachmentId,
    workflowStage,
    category,
    otherDescription: category === "OTHER" ? otherDescription : null,
    mediaType,
    byteSize,
    sha256,
    capturedAt,
    source,
    fileName: sanitizeFileName(raw.fileName)
  };
}

export function validateStagePayload(raw, ticketKind) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    fail(400, ERROR_CODES.VALIDATION_ERROR, "Stage payload must be a JSON object.");
  }
  const extra = Object.keys(raw).filter((key) => !STAGE_KEYS.has(key));
  if (extra.length > 0) {
    fail(400, ERROR_CODES.VALIDATION_ERROR, `Unsupported stage field(s): ${extra.join(", ")}.`);
  }
  const fieldErrors = {};
  const stageCode = text(raw.stageCode).toUpperCase();
  const stageDef = getStageDefinition(stageCode);
  if (!stageDef) fieldErrors.stageCode = "stageCode is required and must be a valid stage.";

  const outcomeCode = text(raw.outcomeCode).toUpperCase();
  if (!stageDef || outcomeCode !== stageDef.outcomeCode) {
    fieldErrors.outcomeCode = `outcomeCode must be ${stageDef?.outcomeCode ?? "the stage outcome code"}.`;
  }

  const checklist = raw.checklist;
  let normalizedChecklist = {};
  if (!checklist || typeof checklist !== "object" || Array.isArray(checklist)) {
    fieldErrors.checklist = "A structured checklist object is required.";
  } else if (stageDef) {
    const allowedKeys = new Set(stageDef.checklist.map((item) => item.key));
    const extraChecklist = Object.keys(checklist).filter((key) => !allowedKeys.has(key));
    if (extraChecklist.length > 0) {
      fieldErrors.checklist = `Unsupported checklist item(s): ${extraChecklist.join(", ")}.`;
    } else {
      for (const item of stageDef.checklist) {
        if (checklist[item.key] !== true) {
          fieldErrors[`checklist.${item.key}`] = `${item.label} must be confirmed.`;
        }
      }
      normalizedChecklist = Object.fromEntries(stageDef.checklist.map((item) => [item.key, true]));
    }
  }

  const evidenceAttachmentIds = [];
  if (!Array.isArray(raw.evidenceAttachmentIds) || raw.evidenceAttachmentIds.length === 0) {
    fieldErrors.evidenceAttachmentIds = "At least one verified evidence attachment is required.";
  } else if (raw.evidenceAttachmentIds.length > 20) {
    fieldErrors.evidenceAttachmentIds = "At most 20 evidence attachments can be referenced.";
  } else {
    const seen = new Set();
    for (const item of raw.evidenceAttachmentIds) {
      const id = text(item);
      if (!id || id.length > 100) {
        fieldErrors.evidenceAttachmentIds = "Every evidence attachment ID must be a non-empty identifier.";
        break;
      }
      if (seen.has(id)) {
        fieldErrors.evidenceAttachmentIds = "Duplicate evidence attachment IDs are not allowed.";
        break;
      }
      seen.add(id);
      evidenceAttachmentIds.push(id);
    }
  }

  const identityChanges = [];
  if (raw.identityChanges !== undefined && raw.identityChanges !== null) {
    if (!Array.isArray(raw.identityChanges)) {
      fieldErrors.identityChanges = "identityChanges must be an array.";
    } else if (raw.identityChanges.length > 0 && stageCode !== "EXECUTE") {
      fieldErrors.identityChanges = "Identity changes are recorded during the Work Execution stage.";
    } else if (raw.identityChanges.length > 10) {
      fieldErrors.identityChanges = "At most 10 identity changes are allowed.";
    } else {
      raw.identityChanges.forEach((change, index) => {
        const prefix = `identityChanges[${index}]`;
        if (!change || typeof change !== "object" || Array.isArray(change)) {
          fieldErrors[prefix] = "Identity change must be an object.";
          return;
        }
        const extraChange = Object.keys(change).filter((key) => !IDENTITY_CHANGE_KEYS.has(key));
        if (extraChange.length > 0) {
          fieldErrors[prefix] = `Unsupported identity change field(s): ${extraChange.join(", ")}.`;
          return;
        }
        const field = text(change.field).toUpperCase();
        if (!IDENTITY_FIELDS.includes(field)) {
          fieldErrors[`${prefix}.field`] = "Identity field must be SN, IMEI, or GSM.";
        }
        const oldValue = text(change.oldValue);
        const newValue = text(change.newValue);
        if (!oldValue || oldValue.length > 100) fieldErrors[`${prefix}.oldValue`] = "Old value is required.";
        if (!newValue || newValue.length > 100) fieldErrors[`${prefix}.newValue`] = "New value is required.";
        if (oldValue && newValue && oldValue === newValue) {
          fieldErrors[`${prefix}.newValue`] = "New value must differ from old value.";
        }
        const oldEvidenceAttachmentId = text(change.oldEvidenceAttachmentId);
        const newEvidenceAttachmentId = text(change.newEvidenceAttachmentId);
        if (!oldEvidenceAttachmentId) fieldErrors[`${prefix}.oldEvidenceAttachmentId`] = "Old-value evidence photo is required.";
        if (!newEvidenceAttachmentId) fieldErrors[`${prefix}.newEvidenceAttachmentId`] = "New-value evidence photo is required.";
        if (oldEvidenceAttachmentId && oldEvidenceAttachmentId === newEvidenceAttachmentId) {
          fieldErrors[`${prefix}.newEvidenceAttachmentId`] = "Old and new evidence must be separate photos.";
        }
        if (oldEvidenceAttachmentId && newEvidenceAttachmentId) {
          if (!evidenceAttachmentIds.includes(oldEvidenceAttachmentId)) {
            fieldErrors[`${prefix}.oldEvidenceAttachmentId`] = "Old-value evidence must be included in this stage evidence.";
          }
          if (!evidenceAttachmentIds.includes(newEvidenceAttachmentId)) {
            fieldErrors[`${prefix}.newEvidenceAttachmentId`] = "New-value evidence must be included in this stage evidence.";
          }
        }
        identityChanges.push({
          field,
          oldValue,
          newValue,
          oldEvidenceAttachmentId,
          newEvidenceAttachmentId
        });
      });
    }
  }

  const note = raw.note === undefined || raw.note === null ? null : text(raw.note);
  if (note !== null && note.length > 1000) {
    fieldErrors.note = "Note must be at most 1000 characters.";
  }
  if (note === "") fieldErrors.note = "Note must not be empty when supplied.";

  if (Object.keys(fieldErrors).length > 0) {
    fail(400, ERROR_CODES.VALIDATION_ERROR, "Work stage evidence is incomplete or invalid.", fieldErrors);
  }

  return {
    stageCode,
    stageSequence: stageDef.sequence,
    outcomeCode,
    checklist: normalizedChecklist,
    evidenceAttachmentIds,
    identityChanges,
    note,
    ticketKind
  };
}

/**
 * Basic structural JPEG integrity validation and dimension extraction.
 * It does not decode pixels or score image quality.
 */
export function inspectJpegBytes(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 4) {
    fail(400, ERROR_CODES.ATTACHMENT_POLICY_REJECTED, "File is not a valid JPEG image.");
  }
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    fail(400, ERROR_CODES.ATTACHMENT_POLICY_REJECTED, "File is not a valid JPEG image.");
  }
  let width = null;
  let height = null;
  let i = 2;
  while (i + 3 < bytes.length) {
    if (bytes[i] !== 0xff) {
      i += 1;
      continue;
    }
    let marker = bytes[i + 1];
    while (marker === 0xff && i + 2 < bytes.length) {
      i += 1;
      marker = bytes[i + 1];
    }
    if (marker === 0xd9) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    if (i + 3 >= bytes.length) break;
    const segLen = (bytes[i + 2] << 8) | bytes[i + 3];
    if (segLen < 2 || i + 2 + segLen > bytes.length) break;
    if (
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf)
    ) {
      if (i + 8 >= bytes.length) break;
      height = (bytes[i + 5] << 8) | bytes[i + 6];
      width = (bytes[i + 7] << 8) | bytes[i + 8];
    }
    if (marker === 0xda) break;
    i += 2 + segLen;
  }
  if (!width || !height) {
    fail(400, ERROR_CODES.ATTACHMENT_POLICY_REJECTED, "JPEG dimensions could not be read.");
  }
  if (width > ATTACHMENT_LIMITS.JPEG_MAX_DIMENSION || height > ATTACHMENT_LIMITS.JPEG_MAX_DIMENSION) {
    fail(400, ERROR_CODES.ATTACHMENT_POLICY_REJECTED, "JPEG photo must be at most 960 x 960 pixels.", {
      dimensions: `Image is ${width} x ${height}; maximum is 960 x 960.`
    });
  }
  let hasEnd = false;
  for (let j = bytes.length - 2; j >= Math.max(0, bytes.length - 64); j--) {
    if (bytes[j] === 0xff && bytes[j + 1] === 0xd9) {
      hasEnd = true;
      break;
    }
  }
  if (!hasEnd) {
    fail(400, ERROR_CODES.ATTACHMENT_POLICY_REJECTED, "JPEG file is truncated or corrupted.");
  }
  return { width, height };
}

export function inspectPdfBytes(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 8) {
    fail(400, ERROR_CODES.ATTACHMENT_POLICY_REJECTED, "File is not a valid PDF document.");
  }
  if (bytes.length > ATTACHMENT_LIMITS.PDF_MAX_BYTES) {
    fail(400, ERROR_CODES.ATTACHMENT_POLICY_REJECTED, "PDF document must be at most 5 MB.");
  }
  const head = new TextDecoder("latin1").decode(bytes.slice(0, 5));
  if (head !== "%PDF-") {
    fail(400, ERROR_CODES.ATTACHMENT_POLICY_REJECTED, "File is not a valid PDF document.");
  }
  const tailStart = Math.max(0, bytes.length - 1024);
  const tail = new TextDecoder("latin1").decode(bytes.slice(tailStart));
  if (!tail.includes("%%EOF")) {
    fail(400, ERROR_CODES.ATTACHMENT_POLICY_REJECTED, "PDF file is truncated or corrupted.");
  }
  return { width: null, height: null };
}

export function inspectEvidenceBytes(mediaType, bytes) {
  if (mediaType === "image/jpeg") {
    if (bytes.length > ATTACHMENT_LIMITS.JPEG_MAX_BYTES) {
      fail(400, ERROR_CODES.ATTACHMENT_POLICY_REJECTED, "JPEG photo must be at most 1 MB.");
    }
    return inspectJpegBytes(bytes);
  }
  if (mediaType === "application/pdf") {
    return inspectPdfBytes(bytes);
  }
  fail(400, ERROR_CODES.ATTACHMENT_POLICY_REJECTED, "Unsupported evidence media type.");
}

export function validateSyncCommandItem(item) {
  const errors = {};
  if (!item || typeof item !== "object" || Array.isArray(item)) {
    fail(400, ERROR_CODES.VALIDATION_ERROR, "Each sync command must be an object.");
  }
  const commandId = text(item.commandId);
  if (!/^[A-Za-z0-9._:-]{1,128}$/.test(commandId)) errors.commandId = "commandId is required and must be 1-128 safe characters.";
  if (item.schemaVersion !== 1) errors.schemaVersion = "schemaVersion must be exactly 1.";
  const ticketId = text(item.ticketId);
  if (!ticketId || ticketId.length > 100) errors.ticketId = "ticketId is required.";
  const expectedVersion = item.expectedVersion;
  if (!Number.isInteger(expectedVersion) || expectedVersion < 1) errors.expectedVersion = "expectedVersion must be a positive integer.";
  const commandType = text(item.commandType).toUpperCase();
  if (!commandType) errors.commandType = "commandType is required.";
  if (!item.payload || typeof item.payload !== "object" || Array.isArray(item.payload)) errors.payload = "payload must be a JSON object.";
  if (Object.keys(errors).length > 0) {
    fail(400, ERROR_CODES.VALIDATION_ERROR, "Sync command envelope is invalid.", errors);
  }
  return { commandId, ticketId, expectedVersion, commandType, payload: item.payload };
}
