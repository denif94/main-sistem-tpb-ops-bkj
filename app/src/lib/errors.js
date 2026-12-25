/**
 * Structured API error class with safe public messages and stable error codes.
 * Raw SQL errors, stack traces, and internal details are never returned to clients.
 */
export class ApiError extends Error {
  constructor(status, code, message, fieldErrors = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.fieldErrors = fieldErrors;
  }
}

export const ERROR_CODES = Object.freeze({
  UNAUTHENTICATED: "UNAUTHENTICATED",
  AUTH_CONFIG_INVALID: "AUTH_CONFIG_INVALID",
  FORBIDDEN: "FORBIDDEN",
  VALIDATION_ERROR: "VALIDATION_ERROR",
  CUSTOMER_NOT_FOUND: "CUSTOMER_NOT_FOUND",
  CUSTOMER_INACTIVE: "CUSTOMER_INACTIVE",
  LOCATION_NOT_FOUND: "LOCATION_NOT_FOUND",
  LOCATION_INACTIVE: "LOCATION_INACTIVE",
  CUSTOMER_LOCATION_MISMATCH: "CUSTOMER_LOCATION_MISMATCH",
  DUPLICATE_CUSTOMER_CODE: "DUPLICATE_CUSTOMER_CODE",
  DUPLICATE_LOCATION_CODE: "DUPLICATE_LOCATION_CODE",
  CUSTOMER_CODE_IMMUTABLE: "CUSTOMER_CODE_IMMUTABLE",
  CUSTOMER_REASSIGNMENT_FORBIDDEN: "CUSTOMER_REASSIGNMENT_FORBIDDEN",
  HARD_DELETE_FORBIDDEN: "HARD_DELETE_FORBIDDEN",
  TICKET_HARD_DELETE_FORBIDDEN: "TICKET_HARD_DELETE_FORBIDDEN",
  STALE_VERSION: "STALE_VERSION",
  IDEMPOTENCY_KEY_REUSED: "IDEMPOTENCY_KEY_REUSED",
  TICKET_NOT_FOUND: "TICKET_NOT_FOUND",
  TICKET_NOT_ACTIONABLE: "TICKET_NOT_ACTIONABLE",
  INVALID_STATE_TRANSITION: "INVALID_STATE_TRANSITION",
  ALREADY_CLAIMED: "ALREADY_CLAIMED",
  CLAIM_MISSING: "CLAIM_MISSING",
  CLAIM_NOT_OWNED: "CLAIM_NOT_OWNED",
  EXECUTION_ACTIVE: "EXECUTION_ACTIVE",
  EXECUTION_MISSING: "EXECUTION_MISSING",
  VERIFIER_FORBIDDEN: "VERIFIER_FORBIDDEN",
  FORCE_RELEASE_PROTECTED: "FORCE_RELEASE_PROTECTED",
  CSRF_ORIGIN_REJECTED: "CSRF_ORIGIN_REJECTED",
  REASON_REQUIRED: "REASON_REQUIRED",
  EVIDENCE_INCOMPLETE: "EVIDENCE_INCOMPLETE",
  AUTOMATIC_VALIDATION_FAILED: "AUTOMATIC_VALIDATION_FAILED",
  CURSOR_INVALID: "CURSOR_INVALID",
  BATCH_NOT_FOUND: "BATCH_NOT_FOUND",
  BATCH_HARD_DELETE_FORBIDDEN: "BATCH_HARD_DELETE_FORBIDDEN",
  BATCH_NOT_ADDABLE: "BATCH_NOT_ADDABLE",
  BATCH_MODIFY_FORBIDDEN: "BATCH_MODIFY_FORBIDDEN",
  BATCH_OPERATION_FORBIDDEN: "BATCH_OPERATION_FORBIDDEN",
  BATCH_CLOSE_BLOCKED: "BATCH_CLOSE_BLOCKED",
  BATCH_MEMBERSHIP_NOT_FOUND: "BATCH_MEMBERSHIP_NOT_FOUND",
  DUPLICATE_BATCH_MEMBERSHIP: "DUPLICATE_BATCH_MEMBERSHIP",
  TICKET_ALREADY_IN_ACTIVE_BATCH: "TICKET_ALREADY_IN_ACTIVE_BATCH",
  TICKET_NOT_ELIGIBLE_FOR_BATCH: "TICKET_NOT_ELIGIBLE_FOR_BATCH",
  PIC_FORBIDDEN: "PIC_FORBIDDEN",
  PIC_INVALID: "PIC_INVALID",
  BATCH_REF_CONFLICT: "BATCH_REF_CONFLICT",
  INVALID_CREDENTIALS: "INVALID_CREDENTIALS",
  ACCOUNT_INACTIVE: "ACCOUNT_INACTIVE",
  ACCOUNT_NOT_ACTIVATED: "ACCOUNT_NOT_ACTIVATED",
  TOO_MANY_ATTEMPTS: "TOO_MANY_ATTEMPTS",
  ACTIVATION_CODE_INVALID: "ACTIVATION_CODE_INVALID",
  ACTIVATION_CODE_EXPIRED: "ACTIVATION_CODE_EXPIRED",
  CURRENT_PASSWORD_INVALID: "CURRENT_PASSWORD_INVALID",
  USER_NOT_FOUND: "USER_NOT_FOUND",
  USER_HARD_DELETE_FORBIDDEN: "USER_HARD_DELETE_FORBIDDEN",
  DUPLICATE_USERNAME: "DUPLICATE_USERNAME",
  DUPLICATE_EMPLOYEE_NUMBER: "DUPLICATE_EMPLOYEE_NUMBER",
  SELF_ROLE_CHANGE_FORBIDDEN: "SELF_ROLE_CHANGE_FORBIDDEN",
  LAST_SUPERUSER_FORBIDDEN: "LAST_SUPERUSER_FORBIDDEN",
  BOOTSTRAP_ALREADY_DONE: "BOOTSTRAP_ALREADY_DONE",
  ATTACHMENT_NOT_FOUND: "ATTACHMENT_NOT_FOUND",
  ATTACHMENT_NOT_READY: "ATTACHMENT_NOT_READY",
  ATTACHMENT_POLICY_REJECTED: "ATTACHMENT_POLICY_REJECTED",
  ATTACHMENT_INTEGRITY_FAILED: "ATTACHMENT_INTEGRITY_FAILED",
  DUPLICATE_EVIDENCE: "DUPLICATE_EVIDENCE",
  OBJECT_KEY_CONFLICT: "OBJECT_KEY_CONFLICT",
  ATTACHMENT_HARD_DELETE_FORBIDDEN: "ATTACHMENT_HARD_DELETE_FORBIDDEN",
  STAGE_ALREADY_COMPLETED: "STAGE_ALREADY_COMPLETED",
  STAGE_OUT_OF_ORDER: "STAGE_OUT_OF_ORDER",
  TICKET_WORK_STAGE_IMMUTABLE: "TICKET_WORK_STAGE_IMMUTABLE",
  OFFLINE_OPERATION_FORBIDDEN: "OFFLINE_OPERATION_FORBIDDEN",
  BACKUP_NOT_FOUND: "BACKUP_NOT_FOUND",
  BACKUP_INCOMPLETE: "BACKUP_INCOMPLETE",
  BACKUP_INVALID: "BACKUP_INVALID",
  BACKUP_CREATE_FAILED: "BACKUP_CREATE_FAILED",
  RESTORE_TARGET_NOT_EMPTY: "RESTORE_TARGET_NOT_EMPTY",
  RESTORE_SCHEMA_MISMATCH: "RESTORE_SCHEMA_MISMATCH",
  RESTORE_CONFIRMATION_REQUIRED: "RESTORE_CONFIRMATION_REQUIRED",
  RESTORE_FAILED: "RESTORE_FAILED",
  RESTORE_VERIFICATION_FAILED: "RESTORE_VERIFICATION_FAILED",
  FEATURE_DISABLED: "FEATURE_DISABLED",
  METHOD_NOT_ALLOWED: "METHOD_NOT_ALLOWED",
  NOT_FOUND: "NOT_FOUND",
  INVALID_JSON: "INVALID_JSON",
  INTERNAL_ERROR: "INTERNAL_ERROR"
});

/**
 * Maps known SQLite/D1 constraint errors to safe ApiError instances without leaking SQL text.
 */
export function mapDatabaseError(err) {
  const msg = String(err?.message ?? "");
  if (msg.includes("CUSTOMER_CODE_IMMUTABLE")) {
    return new ApiError(
      400,
      ERROR_CODES.CUSTOMER_CODE_IMMUTABLE,
      "Customer Code cannot be modified after creation.",
      { customerCode: "Customer Code is immutable after creation." }
    );
  }
  if (msg.includes("CUSTOMER_REASSIGNMENT_FORBIDDEN")) {
    return new ApiError(
      400,
      ERROR_CODES.CUSTOMER_REASSIGNMENT_FORBIDDEN,
      "A Work Location cannot be moved to another Customer through ordinary editing.",
      { customerId: "Customer association cannot be changed." }
    );
  }
  if (msg.includes("HARD_DELETE_FORBIDDEN")) {
    return new ApiError(
      405,
      ERROR_CODES.HARD_DELETE_FORBIDDEN,
      "Hard deletion is not permitted. Archive the record by setting status to INACTIVE."
    );
  }
  if (msg.includes("UNIQUE constraint failed") && msg.includes("customers.customer_code")) {
    return new ApiError(
      409,
      ERROR_CODES.DUPLICATE_CUSTOMER_CODE,
      "A Customer with this Customer Code already exists.",
      { customerCode: "Customer Code must be unique." }
    );
  }
  if (
    msg.includes("UNIQUE constraint failed") &&
    msg.includes("work_locations.customer_id") &&
    msg.includes("work_locations.location_code")
  ) {
    return new ApiError(
      409,
      ERROR_CODES.DUPLICATE_LOCATION_CODE,
      "A Work Location with this Location Code already exists for this Customer.",
      { locationCode: "Location Code must be unique within this Customer." }
    );
  }
  if (msg.includes("FOREIGN KEY constraint failed")) {
    return new ApiError(
      400,
      ERROR_CODES.CUSTOMER_NOT_FOUND,
      "Referenced Customer does not exist.",
      { customerId: "Select a valid existing Customer." }
    );
  }
  if (msg.includes("REPORT_FINAL_OUTPUT_REQUIRED")) {
    return new ApiError(
      400,
      ERROR_CODES.EVIDENCE_INCOMPLETE,
      "A Report Ticket completion requires a final PDF output reference.",
      { finalOutputRef: "Final PDF output reference is required for a Report Ticket." }
    );
  }
  if (msg.includes("BATCH_HARD_DELETE_FORBIDDEN")) {
    return new ApiError(
      405,
      ERROR_CODES.BATCH_HARD_DELETE_FORBIDDEN,
      "Mobilization Batches cannot be hard-deleted. Preserve batch history."
    );
  }
  if (msg.includes("BATCH_TICKET_INELIGIBLE")) {
    return new ApiError(
      409,
      ERROR_CODES.TICKET_NOT_ELIGIBLE_FOR_BATCH,
      "This Ticket is not eligible to join the Batch. It must be an actionable Operational Ticket matching the Batch Customer and exact Work Location."
    );
  }
  if (msg.includes("BATCH_INVALID_STATE_TRANSITION") || msg.includes("BATCH_TERMINAL_IMMUTABLE")) {
    return new ApiError(409, ERROR_CODES.INVALID_STATE_TRANSITION, "This Batch state transition is not allowed.");
  }
  if (msg.includes("BATCH_IDENTITY_IMMUTABLE")) {
    return new ApiError(400, ERROR_CODES.VALIDATION_ERROR, "Batch identity fields cannot be modified.");
  }
  if (msg.includes("BATCH_EVIDENCE_IMMUTABLE")) {
    return new ApiError(400, ERROR_CODES.VALIDATION_ERROR, "Batch evidence references cannot be modified.");
  }
  if (msg.includes("BATCH_MEMBERSHIP_IMMUTABLE") || msg.includes("BATCH_MEMBERSHIP_HISTORY_IMMUTABLE")) {
    return new ApiError(400, ERROR_CODES.VALIDATION_ERROR, "Batch membership history records are immutable.");
  }
  if (msg.includes("MOBILIZATION_EVENT_IMMUTABLE")) {
    return new ApiError(400, ERROR_CODES.VALIDATION_ERROR, "Batch events are immutable.");
  }
  if (
    msg.includes("idx_batch_memberships_one_active_pair") ||
    (msg.includes("UNIQUE constraint failed") &&
      msg.includes("mobilization_ticket_memberships.batch_id") &&
      msg.includes("mobilization_ticket_memberships.ticket_id"))
  ) {
    return new ApiError(409, ERROR_CODES.DUPLICATE_BATCH_MEMBERSHIP, "This Ticket is already an active member of this Batch.");
  }
  if (
    msg.includes("idx_batch_memberships_one_active_ticket") ||
    (msg.includes("UNIQUE constraint failed") && msg.includes("mobilization_ticket_memberships.ticket_id"))
  ) {
    return new ApiError(409, ERROR_CODES.TICKET_ALREADY_IN_ACTIVE_BATCH, "This Ticket already has an active membership in another Batch.");
  }
  if (msg.includes("UNIQUE constraint failed") && msg.includes("mobilization_batches.batch_ref")) {
    return new ApiError(409, ERROR_CODES.BATCH_REF_CONFLICT, "Batch reference allocation conflicted. Retry with a new command.");
  }
  if (msg.includes("USER_HARD_DELETE_FORBIDDEN")) {
    return new ApiError(
      405,
      ERROR_CODES.USER_HARD_DELETE_FORBIDDEN,
      "Users with account history cannot be hard-deleted. Deactivate the account instead."
    );
  }
  if (msg.includes("UNIQUE constraint failed") && msg.includes("users.username")) {
    return new ApiError(
      409,
      ERROR_CODES.DUPLICATE_USERNAME,
      "A user with this username already exists.",
      { username: "Username must be unique." }
    );
  }
  if (msg.includes("UNIQUE constraint failed") && msg.includes("users.employee_number")) {
    return new ApiError(
      409,
      ERROR_CODES.DUPLICATE_EMPLOYEE_NUMBER,
      "A user with this Employee Number already exists.",
      { employeeNumber: "Employee Number must be unique." }
    );
  }
  if (msg.includes("USER_IDENTITY_IMMUTABLE")) {
    return new ApiError(400, ERROR_CODES.VALIDATION_ERROR, "User identity fields cannot be modified.");
  }
  if (msg.includes("USER_SCOPE_HISTORY_IMMUTABLE") || msg.includes("USER_SCOPE_IDENTITY_IMMUTABLE")) {
    return new ApiError(400, ERROR_CODES.VALIDATION_ERROR, "User location scope history is immutable.");
  }
  if (msg.includes("ATTACHMENT_HARD_DELETE_FORBIDDEN")) {
    return new ApiError(405, ERROR_CODES.ATTACHMENT_HARD_DELETE_FORBIDDEN, "Evidence attachments cannot be deleted. Preserve evidence history.");
  }
  if (msg.includes("ATTACHMENT_INVALID_STATE_TRANSITION")) {
    return new ApiError(409, ERROR_CODES.ATTACHMENT_NOT_READY, "Attachment state transition is not allowed.");
  }
  if (msg.includes("ATTACHMENT_POLICY_REJECTED")) {
    return new ApiError(400, ERROR_CODES.ATTACHMENT_POLICY_REJECTED, "Evidence does not meet the evidence policy or ticket limit.");
  }
  if (msg.includes("ATTACHMENT_IMMUTABLE")) {
    return new ApiError(400, ERROR_CODES.VALIDATION_ERROR, "Attachment metadata is immutable.");
  }
  if (msg.includes("TICKET_WORK_STAGE_IMMUTABLE")) {
    return new ApiError(400, ERROR_CODES.TICKET_WORK_STAGE_IMMUTABLE, "Completed work stage records are immutable.");
  }
  if (msg.includes("UNIQUE constraint failed") && msg.includes("attachments.ticket_id")) {
    return new ApiError(409, ERROR_CODES.DUPLICATE_EVIDENCE, "This exact evidence already exists for the Ticket.");
  }
  if (msg.includes("UNIQUE constraint failed") && msg.includes("attachments.uploaded_by")) {
    return new ApiError(409, ERROR_CODES.IDEMPOTENCY_KEY_REUSED, "This clientAttachmentId was already used with different evidence metadata.");
  }
  if (msg.includes("TICKET_HARD_DELETE_FORBIDDEN")) {
    return new ApiError(
      405,
      ERROR_CODES.TICKET_HARD_DELETE_FORBIDDEN,
      "Tickets cannot be hard-deleted. Cancelled tickets remain in history."
    );
  }
  if (msg.includes("TICKET_REF_IMMUTABLE") || msg.includes("TICKET_IDENTITY_IMMUTABLE")) {
    return new ApiError(
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Ticket identity fields cannot be modified."
    );
  }
  if (msg.includes("TICKET_HISTORY_IMMUTABLE") || msg.includes("TICKET_EVENT_IMMUTABLE") || msg.includes("TICKET_SUBMISSION_IMMUTABLE")) {
    return new ApiError(
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Ticket history records are immutable."
    );
  }
  if (msg.includes("idx_ticket_claims_one_active") || (msg.includes("UNIQUE constraint failed") && msg.includes("ticket_claims.ticket_id"))) {
    return new ApiError(
      409,
      ERROR_CODES.ALREADY_CLAIMED,
      "This Ticket already has an active claim."
    );
  }
  if (msg.includes("idx_ticket_executions_one_active")) {
    return new ApiError(
      409,
      ERROR_CODES.EXECUTION_ACTIVE,
      "This Ticket already has an active execution."
    );
  }
  if (msg.includes("UNIQUE constraint failed") && msg.includes("tickets.ticket_ref")) {
    return new ApiError(
      409,
      ERROR_CODES.IDEMPOTENCY_KEY_REUSED,
      "Ticket reference allocation conflicted. Retry with a new command.",
      null
    );
  }
  return null;
}
