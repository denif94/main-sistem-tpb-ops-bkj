import { ApiError, ERROR_CODES } from "./errors.js";
import { logEvent } from "./logger.js";

const SECURITY_HEADERS = Object.freeze({
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "Permissions-Policy": "camera=(self), microphone=(), geolocation=(self), payment=(), usb=()",
  "Cache-Control": "no-store"
});

export function jsonResponse(body, status = 200, correlationId = null, extraHeaders = {}) {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    ...SECURITY_HEADERS,
    ...extraHeaders
  });
  if (correlationId) {
    headers.set("X-Correlation-Id", correlationId);
  }
  return new Response(JSON.stringify(body), { status, headers });
}

export function errorResponse(err, correlationId = null) {
  if (err instanceof ApiError) {
    // Command-envelope errors (Ticket mutations) use the canonical flat error contract.
    if (Object.prototype.hasOwnProperty.call(err, "commandId")) {
      const payload = {
        ok: false,
        errorCode: err.code,
        message: err.message,
        retryable: Boolean(err.retryable),
        commandId: err.commandId ?? null,
        preserveLocalPayload: Boolean(err.preserveLocalPayload),
        ...(err.fieldErrors ? { fieldErrors: err.fieldErrors } : {}),
        ...(err.canonical ? { canonical: err.canonical } : {}),
        ...(correlationId ? { correlationId } : {})
      };
      return jsonResponse(payload, err.status, correlationId);
    }

    const payload = {
      error: {
        code: err.code,
        message: err.message,
        ...(err.fieldErrors ? { fieldErrors: err.fieldErrors } : {}),
        ...(correlationId ? { correlationId } : {})
      }
    };
    return jsonResponse(payload, err.status, correlationId);
  }

  logEvent("error", "unhandled_api_error", {
    correlationId,
    errorName: err?.name ?? "Error"
  });

  return jsonResponse(
    {
      error: {
        code: ERROR_CODES.INTERNAL_ERROR,
        message: "An unexpected server error occurred. Please try again.",
        ...(correlationId ? { correlationId } : {})
      }
    },
    500,
    correlationId
  );
}

/**
 * Parses a bounded JSON request body safely without risking unhandled exceptions or huge payloads.
 */
const MAX_JSON_BODY_BYTES = 64 * 1024;

export async function readJsonBody(request) {
  const contentLengthHeader = request.headers.get("Content-Length");
  if (contentLengthHeader) {
    const len = Number(contentLengthHeader);
    if (Number.isFinite(len) && len > MAX_JSON_BODY_BYTES) {
      throw new ApiError(413, ERROR_CODES.VALIDATION_ERROR, "Request body is too large.");
    }
  }

  let raw;
  try {
    raw = await request.text();
  } catch {
    throw new ApiError(400, ERROR_CODES.INVALID_JSON, "Could not read request body.");
  }

  if (raw.length > MAX_JSON_BODY_BYTES) {
    throw new ApiError(413, ERROR_CODES.VALIDATION_ERROR, "Request body is too large.");
  }
  if (!raw.trim()) {
    throw new ApiError(400, ERROR_CODES.INVALID_JSON, "Request body must be valid JSON.");
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ApiError(400, ERROR_CODES.INVALID_JSON, "Request body must be valid JSON.");
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new ApiError(400, ERROR_CODES.INVALID_JSON, "Request body must be a JSON object.");
  }
  return parsed;
}
