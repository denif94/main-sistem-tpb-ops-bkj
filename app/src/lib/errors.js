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
  LOCATION_NOT_FOUND: "LOCATION_NOT_FOUND",
  DUPLICATE_CUSTOMER_CODE: "DUPLICATE_CUSTOMER_CODE",
  DUPLICATE_LOCATION_CODE: "DUPLICATE_LOCATION_CODE",
  CUSTOMER_CODE_IMMUTABLE: "CUSTOMER_CODE_IMMUTABLE",
  CUSTOMER_REASSIGNMENT_FORBIDDEN: "CUSTOMER_REASSIGNMENT_FORBIDDEN",
  HARD_DELETE_FORBIDDEN: "HARD_DELETE_FORBIDDEN",
  STALE_VERSION: "STALE_VERSION",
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
  return null;
}
