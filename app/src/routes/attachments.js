import { requireAuthenticated } from "../auth/authorization.js";
import {
  confirmAttachment,
  createUploadIntent,
  getAttachmentBytes,
  getAttachmentMetadata,
  uploadAttachmentContent
} from "../db/attachment-repository.js";
import { ApiError, ERROR_CODES } from "../lib/errors.js";
import { jsonResponse, readJsonBody } from "../lib/response.js";
import { validateUploadIntentPayload } from "../lib/evidence-validation.js";

function uploadTokenFrom(request) {
  const header = request.headers.get("X-Upload-Token");
  return header ? header.trim() : null;
}

async function optionalActor(request, env, authAdapter, { allowUploadToken = false } = {}) {
  try {
    return await requireAuthenticated(request, env, authAdapter);
  } catch (err) {
    if (allowUploadToken && uploadTokenFrom(request)) {
      return null;
    }
    throw err;
  }
}

export async function handleCreateUploadIntent(request, env, correlationId, authAdapter) {
  const actor = await requireAuthenticated(request, env, authAdapter);
  const body = await readJsonBody(request);
  const input = validateUploadIntentPayload(body);
  const result = await createUploadIntent(env.DB, input, actor, correlationId);
  return jsonResponse(result.body, result.status, correlationId);
}

export async function handleUploadAttachmentContent(request, env, attachmentId, correlationId, authAdapter) {
  const actor = await optionalActor(request, env, authAdapter, { allowUploadToken: true });
  const contentLength = request.headers.get("Content-Length");
  if (contentLength !== null && Number(contentLength) > 5 * 1024 * 1024 + 1024) {
    throw new ApiError(413, ERROR_CODES.ATTACHMENT_POLICY_REJECTED, "Uploaded evidence is too large.");
  }
  const raw = await request.arrayBuffer();
  const bytes = new Uint8Array(raw);
  const result = await uploadAttachmentContent(env, attachmentId, bytes, actor, {
    uploadToken: uploadTokenFrom(request),
    correlationId
  });
  return jsonResponse(result.body, result.status, correlationId);
}

export async function handleConfirmAttachment(request, env, attachmentId, correlationId, authAdapter) {
  const actor = await optionalActor(request, env, authAdapter, { allowUploadToken: true });
  const result = await confirmAttachment(env, attachmentId, actor, correlationId, {
    uploadToken: uploadTokenFrom(request)
  });
  return jsonResponse(result.body, result.status, correlationId);
}

export async function handleGetAttachment(request, env, attachmentId, correlationId, authAdapter) {
  const actor = await requireAuthenticated(request, env, authAdapter);
  const metadata = await getAttachmentMetadata(env.DB, attachmentId, actor);
  if (!metadata) {
    throw new ApiError(404, ERROR_CODES.ATTACHMENT_NOT_FOUND, "Attachment was not found.");
  }
  return jsonResponse({ data: metadata }, 200, correlationId);
}

export async function handleGetAttachmentContent(request, env, attachmentId, correlationId, authAdapter) {
  const actor = await requireAuthenticated(request, env, authAdapter);
  const result = await getAttachmentBytes(env, attachmentId, actor);
  if (!result) {
    throw new ApiError(404, ERROR_CODES.ATTACHMENT_NOT_FOUND, "Attachment was not found.");
  }
  const { row, bytes } = result;
  const safeName = (row.file_name || `${row.attachment_id}.${row.media_type === "application/pdf" ? "pdf" : "jpg"}`).replace(/["\r\n]/g, "_");
  const headers = new Headers({
    "Content-Type": row.media_type,
    "Content-Length": String(bytes.length),
    "Content-Disposition": `inline; filename="${safeName}"`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin"
  });
  if (correlationId) headers.set("X-Correlation-Id", correlationId);
  return new Response(bytes, { status: 200, headers });
}

export async function handleDeleteAttachment() {
  throw new ApiError(
    405,
    ERROR_CODES.ATTACHMENT_HARD_DELETE_FORBIDDEN,
    "Evidence attachments cannot be deleted. Preserve evidence history."
  );
}
