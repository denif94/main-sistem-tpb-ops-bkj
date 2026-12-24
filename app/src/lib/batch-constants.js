export const BATCH_STATUSES = Object.freeze([
  "OPEN",
  "IN_PROGRESS",
  "RETURNING",
  "CLOSED",
  "CANCELLED"
]);

export const ACTIVE_BATCH_STATUSES = Object.freeze(["OPEN", "IN_PROGRESS"]);
export const TERMINAL_BATCH_STATUSES = Object.freeze(["CLOSED", "CANCELLED"]);

/**
 * Ticket statuses eligible for Batch suggestions and new membership.
 * These are the canonical actionable queue statuses.
 */
export const BATCH_ELIGIBLE_TICKET_STATUSES = Object.freeze(["REVISION", "QUEUED", "PENDING"]);

export const BATCH_END_TYPES = Object.freeze({
  DETACHED: "DETACHED",
  BATCH_CLOSED: "BATCH_CLOSED",
  BATCH_CANCELLED: "BATCH_CANCELLED"
});

export const BATCH_EVENT_TYPES = Object.freeze({
  CREATED: "BATCH_CREATED",
  STARTED: "STARTED",
  RETURN_STARTED: "RETURN_STARTED",
  CLOSED: "CLOSED",
  CANCELLED: "CANCELLED",
  PIC_CHANGED: "PIC_CHANGED",
  EXCEPTION: "EXCEPTION"
});

export const BATCH_STATUS_LABELS = Object.freeze({
  OPEN: "OPEN",
  IN_PROGRESS: "IN PROGRESS",
  RETURNING: "RETURNING",
  CLOSED: "CLOSED",
  CANCELLED: "CANCELLED"
});
