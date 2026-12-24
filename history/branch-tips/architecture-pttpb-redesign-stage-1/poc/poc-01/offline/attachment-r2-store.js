// Local R2 attachment protocol prototype. Not a production Worker endpoint.
export async function sha256Hex(value) {
  const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function storeAcceptedAttachment(bucket, {
  commandAccepted,
  attachmentId,
  objectKey,
  bytes,
  expectedSha256,
  mediaType
}) {
  if (!commandAccepted) throw new Error("COMMAND_NOT_ACCEPTED");
  if (!attachmentId || !objectKey || !mediaType) throw new Error("ATTACHMENT_METADATA_REQUIRED");
  if (!/^[a-f0-9]{64}$/i.test(expectedSha256 || "")) throw new Error("INVALID_EXPECTED_HASH");

  const body = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (body.byteLength === 0) throw new Error("EMPTY_ATTACHMENT");
  const actualSha256 = await sha256Hex(body);
  if (actualSha256 !== expectedSha256.toLowerCase()) throw new Error("ATTACHMENT_HASH_MISMATCH");

  // A previous R2 write may have succeeded even if the D1 metadata update/ACK was lost.
  // Reuse the object only when its identity, hash, and size exactly match.
  const existing = await bucket.head(objectKey);
  if (existing) {
    if (
      existing.size !== body.byteLength ||
      existing.customMetadata?.attachmentId !== attachmentId ||
      existing.customMetadata?.sha256 !== actualSha256
    ) {
      throw new Error("OBJECT_KEY_CONFLICT");
    }
    return {
      state: "ALREADY_PRESENT",
      objectKey,
      size: existing.size,
      sha256: actualSha256
    };
  }

  await bucket.put(objectKey, body, {
    httpMetadata: { contentType: mediaType },
    customMetadata: {
      attachmentId,
      sha256: actualSha256
    }
  });

  const stored = await bucket.head(objectKey);
  if (
    !stored ||
    stored.size !== body.byteLength ||
    stored.customMetadata?.attachmentId !== attachmentId ||
    stored.customMetadata?.sha256 !== actualSha256
  ) {
    throw new Error("R2_WRITE_VERIFICATION_FAILED");
  }

  return {
    state: "UPLOADED",
    objectKey,
    size: stored.size,
    sha256: actualSha256
  };
}

export async function verifyStoredAttachment(bucket, {
  attachmentId,
  objectKey,
  expectedSha256,
  expectedSize
}) {
  const object = await bucket.get(objectKey);
  if (!object) throw new Error("R2_OBJECT_NOT_FOUND");
  const bytes = new Uint8Array(await object.arrayBuffer());
  const actualSha256 = await sha256Hex(bytes);

  if (
    actualSha256 !== expectedSha256.toLowerCase() ||
    bytes.byteLength !== expectedSize ||
    object.customMetadata?.attachmentId !== attachmentId ||
    object.customMetadata?.sha256 !== actualSha256
  ) {
    throw new Error("R2_OBJECT_INTEGRITY_MISMATCH");
  }

  return {
    verified: true,
    objectKey,
    size: bytes.byteLength,
    sha256: actualSha256,
    mediaType: object.httpMetadata?.contentType || null
  };
}
