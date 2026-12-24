export const BATCH_STATUSES = Object.freeze([
  { value: "OPEN", label: "OPEN" },
  { value: "IN_PROGRESS", label: "IN PROGRESS" },
  { value: "RETURNING", label: "RETURNING" },
  { value: "CLOSED", label: "CLOSED" },
  { value: "CANCELLED", label: "CANCELLED" }
]);

export const BATCH_STATUS_LABELS = Object.freeze({
  OPEN: "OPEN",
  IN_PROGRESS: "IN PROGRESS",
  RETURNING: "RETURNING",
  CLOSED: "CLOSED",
  CANCELLED: "CANCELLED"
});

function text(value) {
  return String(value ?? "").trim();
}

export function validateBatchCreateForm(values) {
  const errors = {};
  if (!text(values.customerId)) errors.customerId = "Customer is required.";
  if (!text(values.workLocationId)) errors.workLocationId = "Work Location is required.";
  const picUserId = text(values.picUserId);
  if (picUserId.length > 80) errors.picUserId = "PIC user ID must be at most 80 characters.";
  return errors;
}

export function validatePhotoReference(value, label = "Photo reference") {
  const trimmed = text(value);
  if (!trimmed) return `${label} is required.`;
  if (trimmed.length > 500) return `${label} must be at most 500 characters.`;
  return null;
}

export function validateReason(value, label = "Reason") {
  const trimmed = text(value);
  if (trimmed.length > 500) return `${label} must be at most 500 characters.`;
  return null;
}
