import { ApiError, ERROR_CODES } from "./errors.js";

export const VALID_STATUSES = Object.freeze(["ACTIVE", "INACTIVE"]);

const MAX_NAME_LENGTH = 150;
const MAX_CODE_LENGTH = 50;
const MAX_PHONE_LENGTH = 40;
const MAX_REASON_LENGTH = 250;
const CODE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
const PHONE_ALLOWED_PATTERN = /^[0-9+\-()\s.]+$/;

function asTrimmedString(value) {
  if (typeof value !== "string") return "";
  return value.trim();
}

function asOptionalTrimmedString(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") return "__INVALID_TYPE__";
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function validatePhone(value, fieldLabel) {
  if (!PHONE_ALLOWED_PATTERN.test(value)) {
    return `${fieldLabel} may contain only digits, spaces, +, -, parentheses, or dots.`;
  }
  const digitCount = value.replace(/\D/g, "").length;
  if (digitCount < 6) {
    return `${fieldLabel} must contain at least 6 digits.`;
  }
  if (value.length > MAX_PHONE_LENGTH) {
    return `${fieldLabel} must be at most ${MAX_PHONE_LENGTH} characters.`;
  }
  return null;
}

function validateCode(value, fieldLabel) {
  if (!value) return `${fieldLabel} is required.`;
  if (value.length > MAX_CODE_LENGTH) return `${fieldLabel} must be at most ${MAX_CODE_LENGTH} characters.`;
  if (!CODE_PATTERN.test(value)) {
    return `${fieldLabel} may contain only letters, numbers, dots, underscores, slashes, or hyphens.`;
  }
  return null;
}

function validateName(value, fieldLabel) {
  if (!value) return `${fieldLabel} is required.`;
  if (value.length > MAX_NAME_LENGTH) return `${fieldLabel} must be at most ${MAX_NAME_LENGTH} characters.`;
  return null;
}

function normalizeCode(value) {
  return value.trim().toUpperCase();
}

function parseExpectedVersion(body) {
  const raw = body.expectedVersion;
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 1) {
    return {
      error: "expectedVersion must be a positive integer."
    };
  }
  return { value: raw };
}

function parseOptionalReason(body) {
  const raw = body.reason;
  if (raw === undefined || raw === null || raw === "") return { value: null };
  if (typeof raw !== "string") {
    return { error: "Reason must be text." };
  }
  const trimmed = raw.trim();
  if (trimmed.length > MAX_REASON_LENGTH) {
    return { error: `Reason must be at most ${MAX_REASON_LENGTH} characters.` };
  }
  return { value: trimmed || null };
}

function rejectUnknownFields(body, allowedKeys) {
  const disallowed = Object.keys(body).filter((k) => !allowedKeys.has(k));
  if (disallowed.length > 0) {
    throw new ApiError(
      400,
      ERROR_CODES.VALIDATION_ERROR,
      `Unsupported field(s) provided: ${disallowed.join(", ")}.`
    );
  }
}

const CUSTOMER_CREATE_KEYS = new Set([
  "customerName",
  "customerCode",
  "pic1Name",
  "pic1Phone",
  "pic2Name",
  "pic2Phone",
  "reason"
]);

const CUSTOMER_UPDATE_KEYS = new Set([
  "customerName",
  "customerCode",
  "pic1Name",
  "pic1Phone",
  "pic2Name",
  "pic2Phone",
  "status",
  "expectedVersion",
  "reason"
]);

export function validateCreateCustomer(body) {
  rejectUnknownFields(body, CUSTOMER_CREATE_KEYS);
  const fieldErrors = {};

  const customerName = asTrimmedString(body.customerName);
  const nameErr = validateName(customerName, "Customer Name");
  if (nameErr) fieldErrors.customerName = nameErr;

  const rawCode = asTrimmedString(body.customerCode);
  const codeErr = validateCode(rawCode, "Customer Code");
  if (codeErr) fieldErrors.customerCode = codeErr;

  const pic1Name = asTrimmedString(body.pic1Name);
  const pic1NameErr = validateName(pic1Name, "PIC1 Name");
  if (pic1NameErr) fieldErrors.pic1Name = pic1NameErr;

  const pic1Phone = asTrimmedString(body.pic1Phone);
  if (!pic1Phone) {
    fieldErrors.pic1Phone = "PIC1 Phone is required.";
  } else {
    const err = validatePhone(pic1Phone, "PIC1 Phone");
    if (err) fieldErrors.pic1Phone = err;
  }

  const pic2Name = asOptionalTrimmedString(body.pic2Name);
  const pic2Phone = asOptionalTrimmedString(body.pic2Phone);
  if (pic2Name === "__INVALID_TYPE__") fieldErrors.pic2Name = "PIC2 Name must be text.";
  if (pic2Phone === "__INVALID_TYPE__") fieldErrors.pic2Phone = "PIC2 Phone must be text.";

  if (!fieldErrors.pic2Name && !fieldErrors.pic2Phone) {
    if (pic2Name && !pic2Phone) {
      fieldErrors.pic2Phone = "PIC2 Phone is required when PIC2 Name is entered.";
    } else if (!pic2Name && pic2Phone) {
      fieldErrors.pic2Name = "PIC2 Name is required when PIC2 Phone is entered.";
    } else if (pic2Name && pic2Phone) {
      const p2NameErr = validateName(pic2Name, "PIC2 Name");
      if (p2NameErr) fieldErrors.pic2Name = p2NameErr;
      const p2PhoneErr = validatePhone(pic2Phone, "PIC2 Phone");
      if (p2PhoneErr) fieldErrors.pic2Phone = p2PhoneErr;
    }
  }

  const reasonResult = parseOptionalReason(body);
  if (reasonResult.error) fieldErrors.reason = reasonResult.error;

  if (Object.keys(fieldErrors).length > 0) {
    throw new ApiError(400, ERROR_CODES.VALIDATION_ERROR, "Customer validation failed.", fieldErrors);
  }

  return {
    customerName,
    customerCode: normalizeCode(rawCode),
    pic1Name,
    pic1Phone,
    pic2Name,
    pic2Phone,
    reason: reasonResult.value
  };
}

export function validateUpdateCustomer(body, existingCustomer) {
  rejectUnknownFields(body, CUSTOMER_UPDATE_KEYS);
  const fieldErrors = {};

  // Explicitly block any attempt to alter Customer Code after creation.
  if (Object.prototype.hasOwnProperty.call(body, "customerCode")) {
    const incomingCode = asTrimmedString(body.customerCode);
    if (!incomingCode || normalizeCode(incomingCode) !== existingCustomer.customer_code.toUpperCase()) {
      throw new ApiError(
        400,
        ERROR_CODES.CUSTOMER_CODE_IMMUTABLE,
        "Customer Code cannot be modified after creation.",
        { customerCode: "Customer Code is immutable after creation." }
      );
    }
  }

  const versionResult = parseExpectedVersion(body);
  if (versionResult.error) fieldErrors.expectedVersion = versionResult.error;

  const customerName = Object.prototype.hasOwnProperty.call(body, "customerName")
    ? asTrimmedString(body.customerName)
    : existingCustomer.customer_name;
  const nameErr = validateName(customerName, "Customer Name");
  if (nameErr) fieldErrors.customerName = nameErr;

  const pic1Name = Object.prototype.hasOwnProperty.call(body, "pic1Name")
    ? asTrimmedString(body.pic1Name)
    : existingCustomer.pic1_name;
  const pic1NameErr = validateName(pic1Name, "PIC1 Name");
  if (pic1NameErr) fieldErrors.pic1Name = pic1NameErr;

  const pic1Phone = Object.prototype.hasOwnProperty.call(body, "pic1Phone")
    ? asTrimmedString(body.pic1Phone)
    : existingCustomer.pic1_phone;
  if (!pic1Phone) {
    fieldErrors.pic1Phone = "PIC1 Phone is required.";
  } else {
    const err = validatePhone(pic1Phone, "PIC1 Phone");
    if (err) fieldErrors.pic1Phone = err;
  }

  const pic2Name = Object.prototype.hasOwnProperty.call(body, "pic2Name")
    ? asOptionalTrimmedString(body.pic2Name)
    : existingCustomer.pic2_name;
  const pic2Phone = Object.prototype.hasOwnProperty.call(body, "pic2Phone")
    ? asOptionalTrimmedString(body.pic2Phone)
    : existingCustomer.pic2_phone;

  if (pic2Name === "__INVALID_TYPE__") fieldErrors.pic2Name = "PIC2 Name must be text.";
  if (pic2Phone === "__INVALID_TYPE__") fieldErrors.pic2Phone = "PIC2 Phone must be text.";

  if (!fieldErrors.pic2Name && !fieldErrors.pic2Phone) {
    if (pic2Name && !pic2Phone) {
      fieldErrors.pic2Phone = "PIC2 Phone is required when PIC2 Name is entered.";
    } else if (!pic2Name && pic2Phone) {
      fieldErrors.pic2Name = "PIC2 Name is required when PIC2 Phone is entered.";
    } else if (pic2Name && pic2Phone) {
      const p2NameErr = validateName(pic2Name, "PIC2 Name");
      if (p2NameErr) fieldErrors.pic2Name = p2NameErr;
      const p2PhoneErr = validatePhone(pic2Phone, "PIC2 Phone");
      if (p2PhoneErr) fieldErrors.pic2Phone = p2PhoneErr;
    }
  }

  const status = Object.prototype.hasOwnProperty.call(body, "status")
    ? asTrimmedString(body.status).toUpperCase()
    : existingCustomer.status;
  if (!VALID_STATUSES.includes(status)) {
    fieldErrors.status = "Status must be ACTIVE or INACTIVE.";
  }

  const reasonResult = parseOptionalReason(body);
  if (reasonResult.error) fieldErrors.reason = reasonResult.error;

  if (Object.keys(fieldErrors).length > 0) {
    throw new ApiError(400, ERROR_CODES.VALIDATION_ERROR, "Customer update validation failed.", fieldErrors);
  }

  const picChanged =
    pic1Name !== existingCustomer.pic1_name ||
    pic1Phone !== existingCustomer.pic1_phone ||
    (pic2Name ?? null) !== (existingCustomer.pic2_name ?? null) ||
    (pic2Phone ?? null) !== (existingCustomer.pic2_phone ?? null);

  return {
    customerName,
    pic1Name,
    pic1Phone,
    pic2Name: pic2Name ?? null,
    pic2Phone: pic2Phone ?? null,
    status,
    expectedVersion: versionResult.value,
    reason: reasonResult.value,
    picChanged
  };
}

const LOCATION_CREATE_KEYS = new Set(["locationName", "locationCode", "reason"]);
const LOCATION_UPDATE_KEYS = new Set([
  "locationName",
  "locationCode",
  "customerId",
  "status",
  "expectedVersion",
  "reason"
]);

export function validateCreateLocation(body) {
  rejectUnknownFields(body, LOCATION_CREATE_KEYS);
  const fieldErrors = {};

  const locationName = asTrimmedString(body.locationName);
  const nameErr = validateName(locationName, "Location Name");
  if (nameErr) fieldErrors.locationName = nameErr;

  const rawCode = asTrimmedString(body.locationCode);
  const codeErr = validateCode(rawCode, "Location Code");
  if (codeErr) fieldErrors.locationCode = codeErr;

  const reasonResult = parseOptionalReason(body);
  if (reasonResult.error) fieldErrors.reason = reasonResult.error;

  if (Object.keys(fieldErrors).length > 0) {
    throw new ApiError(400, ERROR_CODES.VALIDATION_ERROR, "Work Location validation failed.", fieldErrors);
  }

  return {
    locationName,
    locationCode: normalizeCode(rawCode),
    reason: reasonResult.value
  };
}

export function validateUpdateLocation(body, existingLocation) {
  rejectUnknownFields(body, LOCATION_UPDATE_KEYS);
  const fieldErrors = {};

  // Explicitly block moving a Work Location between Customers.
  if (Object.prototype.hasOwnProperty.call(body, "customerId")) {
    const incomingCustomerId = asTrimmedString(body.customerId);
    if (!incomingCustomerId || incomingCustomerId !== existingLocation.customer_id) {
      throw new ApiError(
        400,
        ERROR_CODES.CUSTOMER_REASSIGNMENT_FORBIDDEN,
        "A Work Location cannot be moved to another Customer through ordinary editing.",
        { customerId: "Customer association cannot be changed." }
      );
    }
  }

  const versionResult = parseExpectedVersion(body);
  if (versionResult.error) fieldErrors.expectedVersion = versionResult.error;

  const locationName = Object.prototype.hasOwnProperty.call(body, "locationName")
    ? asTrimmedString(body.locationName)
    : existingLocation.location_name;
  const nameErr = validateName(locationName, "Location Name");
  if (nameErr) fieldErrors.locationName = nameErr;

  const locationCode = Object.prototype.hasOwnProperty.call(body, "locationCode")
    ? normalizeCode(asTrimmedString(body.locationCode))
    : existingLocation.location_code;
  const codeErr = validateCode(locationCode, "Location Code");
  if (codeErr) fieldErrors.locationCode = codeErr;

  const status = Object.prototype.hasOwnProperty.call(body, "status")
    ? asTrimmedString(body.status).toUpperCase()
    : existingLocation.status;
  if (!VALID_STATUSES.includes(status)) {
    fieldErrors.status = "Status must be ACTIVE or INACTIVE.";
  }

  const reasonResult = parseOptionalReason(body);
  if (reasonResult.error) fieldErrors.reason = reasonResult.error;

  if (Object.keys(fieldErrors).length > 0) {
    throw new ApiError(400, ERROR_CODES.VALIDATION_ERROR, "Work Location update validation failed.", fieldErrors);
  }

  return {
    locationName,
    locationCode,
    status,
    expectedVersion: versionResult.value,
    reason: reasonResult.value
  };
}

export function escapeLikePattern(term) {
  return term.replace(/[\\%_]/g, "\\$&");
}
