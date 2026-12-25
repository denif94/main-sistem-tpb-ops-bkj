import { ApiError, ERROR_CODES } from "./errors.js";

export const USER_ROLES = Object.freeze(["TECHNICIAN", "SUPERVISOR", "MANAGER", "SUPERUSER"]);
export const USER_STATUSES = Object.freeze(["ACTIVE", "INACTIVE", "SUSPENDED"]);

const USERNAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._@-]{2,79}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function trimmed(value) {
  return typeof value === "string" ? value.trim() : "";
}

function optionalTrimmed(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") return "__INVALID__";
  const t = value.trim();
  return t.length ? t : null;
}

function rejectUnknownFields(body, allowed) {
  const disallowed = Object.keys(body).filter((k) => !allowed.has(k));
  if (disallowed.length > 0) {
    throw new ApiError(
      400,
      ERROR_CODES.VALIDATION_ERROR,
      `Unsupported field(s) provided: ${disallowed.join(", ")}.`
    );
  }
}

export function isValidIsoDate(value) {
  if (!DATE_PATTERN.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function validatePassword(password, username = "") {
  if (typeof password !== "string") return "Password must be text.";
  if (password.length < 8) return "Password must be at least 8 characters.";
  if (password.length > 128) return "Password must be at most 128 characters.";
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    return "Password must contain at least one letter and one number.";
  }
  if (username && password.toLowerCase() === String(username).toLowerCase()) {
    return "Password must not equal the username.";
  }
  return null;
}

const CREATE_KEYS = new Set([
  "username",
  "displayName",
  "role",
  "employeeNumber",
  "positionTitle",
  "joinDate",
  "profilePhotoRef",
  "status",
  "workLocationIds",
  "reason"
]);

const UPDATE_KEYS = new Set([
  "displayName",
  "role",
  "status",
  "employeeNumber",
  "positionTitle",
  "joinDate",
  "profilePhotoRef",
  "expectedVersion",
  "reason"
]);

function validateCommonProfile(fieldErrors, input) {
  if (!input.displayName) fieldErrors.displayName = "Display Name is required.";
  else if (input.displayName.length > 150) fieldErrors.displayName = "Display Name must be at most 150 characters.";

  if (input.employeeNumber === "__INVALID__") {
    fieldErrors.employeeNumber = "Employee Number must be text.";
  } else if (input.employeeNumber && input.employeeNumber.length > 50) {
    fieldErrors.employeeNumber = "Employee Number must be at most 50 characters.";
  }

  if (input.positionTitle === "__INVALID__") {
    fieldErrors.positionTitle = "Title or position must be text.";
  } else if (input.positionTitle && input.positionTitle.length > 100) {
    fieldErrors.positionTitle = "Title or position must be at most 100 characters.";
  }

  if (input.profilePhotoRef === "__INVALID__") {
    fieldErrors.profilePhotoRef = "Profile photo reference must be text.";
  } else if (input.profilePhotoRef && input.profilePhotoRef.length > 300) {
    fieldErrors.profilePhotoRef = "Profile photo reference must be at most 300 characters.";
  }

  if (input.joinDate === "__INVALID__") {
    fieldErrors.joinDate = "Join date must be text.";
  } else if (input.joinDate && !isValidIsoDate(input.joinDate)) {
    fieldErrors.joinDate = "Join date must be a valid YYYY-MM-DD date.";
  }
}

export function validateCreateUser(body) {
  rejectUnknownFields(body, CREATE_KEYS);
  const fieldErrors = {};
  const username = trimmed(body.username);
  if (!username) fieldErrors.username = "Username is required.";
  else if (!USERNAME_PATTERN.test(username)) {
    fieldErrors.username = "Username must be 3-80 characters: letters, numbers, dots, underscores, @ or hyphens.";
  }
  const role = trimmed(body.role).toUpperCase();
  if (!USER_ROLES.includes(role)) fieldErrors.role = "Role must be TECHNICIAN, SUPERVISOR, MANAGER, or SUPERUSER.";
  const status = trimmed(body.status || "ACTIVE").toUpperCase();
  if (!USER_STATUSES.includes(status)) fieldErrors.status = "Status must be ACTIVE, INACTIVE, or SUSPENDED.";

  const input = {
    username,
    role,
    status,
    displayName: trimmed(body.displayName),
    employeeNumber: optionalTrimmed(body.employeeNumber),
    positionTitle: optionalTrimmed(body.positionTitle),
    joinDate: optionalTrimmed(body.joinDate),
    profilePhotoRef: optionalTrimmed(body.profilePhotoRef),
    reason: optionalTrimmed(body.reason)
  };
  validateCommonProfile(fieldErrors, input);

  let workLocationIds = [];
  if (body.workLocationIds !== undefined) {
    if (!Array.isArray(body.workLocationIds) || body.workLocationIds.length > 100) {
      fieldErrors.workLocationIds = "workLocationIds must be an array of at most 100 Work Location IDs.";
    } else {
      const cleaned = body.workLocationIds.map((v) => (typeof v === "string" ? v.trim() : ""));
      if (cleaned.some((v) => !v)) fieldErrors.workLocationIds = "Every Work Location ID must be non-empty text.";
      workLocationIds = [...new Set(cleaned.filter(Boolean))];
    }
  }

  if (input.reason && input.reason.length > 250) fieldErrors.reason = "Reason must be at most 250 characters.";

  if (Object.keys(fieldErrors).length > 0) {
    throw new ApiError(400, ERROR_CODES.VALIDATION_ERROR, "User validation failed.", fieldErrors);
  }
  return { ...input, workLocationIds };
}

export function validateUpdateUser(body, existingUser) {
  rejectUnknownFields(body, UPDATE_KEYS);
  const fieldErrors = {};
  const has = (k) => Object.prototype.hasOwnProperty.call(body, k);

  const ev = body.expectedVersion;
  if (typeof ev !== "number" || !Number.isInteger(ev) || ev < 1) {
    fieldErrors.expectedVersion = "expectedVersion must be a positive integer.";
  }

  const input = {
    displayName: has("displayName") ? trimmed(body.displayName) : existingUser.display_name,
    employeeNumber: has("employeeNumber") ? optionalTrimmed(body.employeeNumber) : existingUser.employee_number ?? null,
    positionTitle: has("positionTitle") ? optionalTrimmed(body.positionTitle) : existingUser.position_title ?? null,
    joinDate: has("joinDate") ? optionalTrimmed(body.joinDate) : existingUser.join_date ?? null,
    profilePhotoRef: has("profilePhotoRef")
      ? optionalTrimmed(body.profilePhotoRef)
      : existingUser.profile_photo_ref ?? null,
    role: has("role") ? trimmed(body.role).toUpperCase() : existingUser.role,
    status: has("status") ? trimmed(body.status).toUpperCase() : existingUser.status,
    reason: optionalTrimmed(body.reason)
  };
  if (!USER_ROLES.includes(input.role)) fieldErrors.role = "Role must be TECHNICIAN, SUPERVISOR, MANAGER, or SUPERUSER.";
  if (!USER_STATUSES.includes(input.status)) fieldErrors.status = "Status must be ACTIVE, INACTIVE, or SUSPENDED.";
  if (input.reason && input.reason.length > 250) fieldErrors.reason = "Reason must be at most 250 characters.";
  validateCommonProfile(fieldErrors, input);

  if (Object.keys(fieldErrors).length > 0) {
    throw new ApiError(400, ERROR_CODES.VALIDATION_ERROR, "User update validation failed.", fieldErrors);
  }
  return { ...input, expectedVersion: ev };
}

export function validateWorkLocationScopePayload(body) {
  rejectUnknownFields(body, new Set(["workLocationIds", "reason"]));
  const fieldErrors = {};
  if (!Array.isArray(body.workLocationIds)) {
    fieldErrors.workLocationIds = "workLocationIds must be an array.";
  } else if (body.workLocationIds.length > 100) {
    fieldErrors.workLocationIds = "At most 100 Work Locations can be assigned.";
  }
  const reason = optionalTrimmed(body.reason);
  if (reason === "__INVALID__") fieldErrors.reason = "Reason must be text.";
  else if (reason && reason.length > 250) fieldErrors.reason = "Reason must be at most 250 characters.";
  if (Object.keys(fieldErrors).length > 0) {
    throw new ApiError(400, ERROR_CODES.VALIDATION_ERROR, "Location scope validation failed.", fieldErrors);
  }
  const ids = body.workLocationIds.map((v) => (typeof v === "string" ? v.trim() : ""));
  if (ids.some((v) => !v)) {
    throw new ApiError(400, ERROR_CODES.VALIDATION_ERROR, "Location scope validation failed.", {
      workLocationIds: "Every Work Location ID must be non-empty text."
    });
  }
  return { workLocationIds: [...new Set(ids)], reason };
}

export function validateLoginPayload(body) {
  rejectUnknownFields(body, new Set(["username", "password"]));
  const username = trimmed(body.username);
  const password = typeof body.password === "string" ? body.password : "";
  if (!username || !password) {
    throw new ApiError(400, ERROR_CODES.VALIDATION_ERROR, "Username and password are required.");
  }
  return { username, password };
}

export function validateActivationPayload(body) {
  rejectUnknownFields(body, new Set(["username", "activationCode", "newPassword"]));
  const username = trimmed(body.username);
  const activationCode = trimmed(body.activationCode).toUpperCase();
  const newPassword = typeof body.newPassword === "string" ? body.newPassword : "";
  if (!username || !activationCode || !newPassword) {
    throw new ApiError(400, ERROR_CODES.VALIDATION_ERROR, "Username, activation code, and new password are required.");
  }
  const passwordError = validatePassword(newPassword, username);
  if (passwordError) {
    throw new ApiError(400, ERROR_CODES.VALIDATION_ERROR, "Password validation failed.", { newPassword: passwordError });
  }
  return { username, activationCode, newPassword };
}

export function validateChangePasswordPayload(body) {
  rejectUnknownFields(body, new Set(["currentPassword", "newPassword"]));
  const currentPassword = typeof body.currentPassword === "string" ? body.currentPassword : "";
  const newPassword = typeof body.newPassword === "string" ? body.newPassword : "";
  if (!currentPassword || !newPassword) {
    throw new ApiError(400, ERROR_CODES.VALIDATION_ERROR, "Current password and new password are required.");
  }
  return { currentPassword, newPassword };
}
