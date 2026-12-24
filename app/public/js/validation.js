const CODE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
const PHONE_ALLOWED_PATTERN = /^[0-9+\-()\s.]+$/;

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function formatWita(epochMs) {
  if (!epochMs) return "—";
  try {
    return (
      new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Makassar",
        year: "numeric",
        month: "short",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false
      }).format(new Date(epochMs)) + " WITA"
    );
  } catch {
    return new Date(epochMs).toISOString();
  }
}

function validatePhone(value, label) {
  if (!PHONE_ALLOWED_PATTERN.test(value)) {
    return `${label} may contain only digits, spaces, +, -, parentheses, or dots.`;
  }
  const digits = value.replace(/\D/g, "").length;
  if (digits < 6) {
    return `${label} must contain at least 6 digits.`;
  }
  if (value.length > 40) {
    return `${label} must be at most 40 characters.`;
  }
  return null;
}

function validateCode(value, label) {
  if (!value) return `${label} is required.`;
  if (value.length > 50) return `${label} must be at most 50 characters.`;
  if (!CODE_PATTERN.test(value)) {
    return `${label} may contain only letters, numbers, dots, underscores, slashes, or hyphens.`;
  }
  return null;
}

export function validateCustomerForm(values, { isEdit = false } = {}) {
  const errors = {};
  const customerName = String(values.customerName ?? "").trim();
  const customerCode = String(values.customerCode ?? "").trim();
  const pic1Name = String(values.pic1Name ?? "").trim();
  const pic1Phone = String(values.pic1Phone ?? "").trim();
  const pic2Name = String(values.pic2Name ?? "").trim();
  const pic2Phone = String(values.pic2Phone ?? "").trim();

  if (!customerName) errors.customerName = "Customer Name is required.";
  else if (customerName.length > 150) errors.customerName = "Customer Name must be at most 150 characters.";

  if (!isEdit) {
    const codeErr = validateCode(customerCode, "Customer Code");
    if (codeErr) errors.customerCode = codeErr;
  }

  if (!pic1Name) errors.pic1Name = "PIC1 Name is required.";
  else if (pic1Name.length > 150) errors.pic1Name = "PIC1 Name must be at most 150 characters.";

  if (!pic1Phone) errors.pic1Phone = "PIC1 Phone is required.";
  else {
    const phoneErr = validatePhone(pic1Phone, "PIC1 Phone");
    if (phoneErr) errors.pic1Phone = phoneErr;
  }

  if (pic2Name && !pic2Phone) {
    errors.pic2Phone = "PIC2 Phone is required when PIC2 Name is entered.";
  } else if (!pic2Name && pic2Phone) {
    errors.pic2Name = "PIC2 Name is required when PIC2 Phone is entered.";
  } else if (pic2Name && pic2Phone) {
    if (pic2Name.length > 150) errors.pic2Name = "PIC2 Name must be at most 150 characters.";
    const p2Err = validatePhone(pic2Phone, "PIC2 Phone");
    if (p2Err) errors.pic2Phone = p2Err;
  }

  return errors;
}

export function validateLocationForm(values) {
  const errors = {};
  const locationName = String(values.locationName ?? "").trim();
  const locationCode = String(values.locationCode ?? "").trim();

  if (!locationName) errors.locationName = "Location Name is required.";
  else if (locationName.length > 150) errors.locationName = "Location Name must be at most 150 characters.";

  const codeErr = validateCode(locationCode, "Location Code");
  if (codeErr) errors.locationCode = codeErr;

  return errors;
}
