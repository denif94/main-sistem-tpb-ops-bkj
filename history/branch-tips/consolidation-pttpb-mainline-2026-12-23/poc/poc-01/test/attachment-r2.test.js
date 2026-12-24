import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import {
  sha256Hex,
  storeAcceptedAttachment,
  verifyStoredAttachment
} from "../offline/attachment-r2-store.js";

const db = env.DDL_DB;
const bucket = env.ATTACHMENTS_BUCKET;
const baseTime = 7000000;
const objectKeys = new Set();
const attachmentIds = new Set();

async function seedMaster() {
  await db.batch([
    db.prepare("INSERT INTO customers (customer_id, customer_code, customer_name, status, created_at, updated_at) VALUES (?,?,?,?,?,?)")
      .bind("r2-customer", "R2-CUSTOMER", "R2 Synthetic Customer", "ACTIVE", baseTime, baseTime),
    db.prepare("INSERT INTO users (user_id, auth_subject, employee_number, display_name, role, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)")
      .bind("r2-user", "r2-auth-user", "R2-USER", "R2 Synthetic User", "TECHNICIAN", "ACTIVE", baseTime, baseTime),
    db.prepare("INSERT INTO work_locations (work_location_id, customer_id, location_code, location_name, site_name, area_name, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)")
      .bind("r2-location", "r2-customer", "R2-LOC", "R2 Location", "Site", "Area", "ACTIVE", baseTime, baseTime),
    db.prepare("INSERT INTO ticket_types (ticket_type_id, type_code, type_name, status, created_at, updated_at) VALUES (?,?,?,?,?,?)")
      .bind("r2-type", "R2-TYPE", "R2 Attachment Type", "ACTIVE", baseTime, baseTime),
    db.prepare("INSERT INTO tickets (ticket_id, ticket_ref, customer_id, work_location_id, ticket_type_id, priority, status, summary, created_by, created_at, updated_at, due_at, version, pending_reason_code, revision_reason_code, closed_at, cancelled_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind("r2-ticket", null, "r2-customer", "r2-location", "r2-type", "NORMAL", "IN_PROGRESS", "R2 attachment fixture", "r2-user", baseTime, baseTime, null, 2, null, null, null, null)
  ]);
}

async function createLocalAttachment(attachmentId, bytes, mediaType = "image/jpeg") {
  attachmentIds.add(attachmentId);
  const contentSha256 = await sha256Hex(bytes);
  await db.prepare(
    "INSERT INTO attachments (attachment_id, ticket_id, user_skill_id, uploaded_by, category, object_key, content_sha256, byte_size, media_type, upload_state, created_at, verified_at) VALUES (?,? ,NULL,?,?,NULL,?,?,?,?,?,NULL)"
  ).bind(
    attachmentId, "r2-ticket", "r2-user", "WORK_PHOTO",
    contentSha256, bytes.byteLength, mediaType, "LOCAL_PENDING", baseTime
  ).run();
  return contentSha256;
}

async function setUploaded(attachmentId, objectKey, hash, size) {
  const result = await db.prepare(
    "UPDATE attachments SET object_key=?,upload_state='UPLOADED' WHERE attachment_id=? AND upload_state='LOCAL_PENDING' AND content_sha256=? AND byte_size=?"
  ).bind(objectKey, attachmentId, hash, size).run();
  expect(Number(result.meta?.changes ?? 0)).toBe(1);
}

async function setVerified(attachmentId, objectKey, hash) {
  const result = await db.prepare(
    "UPDATE attachments SET upload_state='VERIFIED',verified_at=? WHERE attachment_id=? AND upload_state='UPLOADED' AND object_key=? AND content_sha256=?"
  ).bind(baseTime + 1, attachmentId, objectKey, hash).run();
  expect(Number(result.meta?.changes ?? 0)).toBe(1);
}

beforeAll(seedMaster);

describe("PT TPB R2 attachment protocol — local binding only", () => {
  it("does not upload evidence until the related server command is accepted", async () => {
    const attachmentId = "r2-not-accepted";
    const objectKey = "attachments/r2-not-accepted";
    objectKeys.add(objectKey);
    const bytes = new TextEncoder().encode("synthetic photo bytes");
    const hash = await createLocalAttachment(attachmentId, bytes);

    await expect(storeAcceptedAttachment(bucket, {
      commandAccepted: false,
      attachmentId,
      objectKey,
      bytes,
      expectedSha256: hash,
      mediaType: "image/jpeg"
    })).rejects.toThrow("COMMAND_NOT_ACCEPTED");

    expect(await bucket.head(objectKey)).toBeNull();
    const row = await db.prepare(
      "SELECT upload_state, object_key FROM attachments WHERE attachment_id=?"
    ).bind(attachmentId).first();
    expect(row.upload_state).toBe("LOCAL_PENDING");
    expect(row.object_key).toBeNull();
  });

  it("stores, re-reads, hashes, and marks D1 metadata VERIFIED only after integrity verification", async () => {
    const attachmentId = "r2-verified";
    const objectKey = "attachments/r2-verified";
    objectKeys.add(objectKey);
    const bytes = new TextEncoder().encode("synthetic GPS installation evidence image");
    const hash = await createLocalAttachment(attachmentId, bytes);

    const uploaded = await storeAcceptedAttachment(bucket, {
      commandAccepted: true, attachmentId, objectKey, bytes,
      expectedSha256: hash, mediaType: "image/jpeg"
    });
    expect(uploaded.state).toBe("UPLOADED");
    await setUploaded(attachmentId, objectKey, hash, bytes.byteLength);

    const verified = await verifyStoredAttachment(bucket, {
      attachmentId, objectKey, expectedSha256: hash, expectedSize: bytes.byteLength
    });
    expect(verified.verified).toBe(true);
    expect(verified.sha256).toBe(hash);
    expect(verified.mediaType).toBe("image/jpeg");
    await setVerified(attachmentId, objectKey, hash);

    const row = await db.prepare(
      "SELECT upload_state, object_key, content_sha256, byte_size, verified_at FROM attachments WHERE attachment_id=?"
    ).bind(attachmentId).first();
    expect(row.upload_state).toBe("VERIFIED");
    expect(row.object_key).toBe(objectKey);
    expect(row.content_sha256).toBe(hash);
    expect(Number(row.byte_size)).toBe(bytes.byteLength);
    expect(row.verified_at).not.toBeNull();
  });

  it("reconciles an R2 object after a simulated lost D1 acknowledgement without duplicating or overwriting it", async () => {
    const attachmentId = "r2-lost-ack";
    const objectKey = "attachments/r2-lost-ack";
    objectKeys.add(objectKey);
    const bytes = new TextEncoder().encode("synthetic retry evidence");
    const hash = await createLocalAttachment(attachmentId, bytes);

    const first = await storeAcceptedAttachment(bucket, {
      commandAccepted: true, attachmentId, objectKey, bytes,
      expectedSha256: hash, mediaType: "image/jpeg"
    });
    expect(first.state).toBe("UPLOADED");
    // Simulate a lost acknowledgement before the D1 attachment row is updated.
    const beforeRetry = await db.prepare(
      "SELECT upload_state, object_key FROM attachments WHERE attachment_id=?"
    ).bind(attachmentId).first();
    expect(beforeRetry.upload_state).toBe("LOCAL_PENDING");
    expect(beforeRetry.object_key).toBeNull();

    const retry = await storeAcceptedAttachment(bucket, {
      commandAccepted: true, attachmentId, objectKey, bytes,
      expectedSha256: hash, mediaType: "image/jpeg"
    });
    expect(retry.state).toBe("ALREADY_PRESENT");
    await setUploaded(attachmentId, objectKey, hash, bytes.byteLength);

    const stored = await bucket.get(objectKey);
    expect(new TextDecoder().decode(await stored.arrayBuffer())).toBe("synthetic retry evidence");
  });

  it("rejects client hash mismatch before writing any R2 object", async () => {
    const attachmentId = "r2-hash-mismatch";
    const objectKey = "attachments/r2-hash-mismatch";
    objectKeys.add(objectKey);
    const original = new TextEncoder().encode("original bytes");
    const tampered = new TextEncoder().encode("tampered bytes");
    const hash = await createLocalAttachment(attachmentId, original);

    await expect(storeAcceptedAttachment(bucket, {
      commandAccepted: true, attachmentId, objectKey, bytes: tampered,
      expectedSha256: hash, mediaType: "image/jpeg"
    })).rejects.toThrow("ATTACHMENT_HASH_MISMATCH");
    expect(await bucket.head(objectKey)).toBeNull();
  });

  it("rejects reuse of an object key for different content", async () => {
    const attachmentId = "r2-key-collision";
    const objectKey = "attachments/r2-key-collision";
    objectKeys.add(objectKey);
    const original = new TextEncoder().encode("first file");
    const different = new TextEncoder().encode("different file");
    const hash = await createLocalAttachment(attachmentId, original);
    await storeAcceptedAttachment(bucket, {
      commandAccepted: true, attachmentId, objectKey, bytes: original,
      expectedSha256: hash, mediaType: "image/jpeg"
    });

    await expect(storeAcceptedAttachment(bucket, {
      commandAccepted: true, attachmentId, objectKey, bytes: different,
      expectedSha256: await sha256Hex(different), mediaType: "image/jpeg"
    })).rejects.toThrow("OBJECT_KEY_CONFLICT");

    const verified = await verifyStoredAttachment(bucket, {
      attachmentId, objectKey, expectedSha256: hash, expectedSize: original.byteLength
    });
    expect(verified.sha256).toBe(hash);
  });

  it("does not mark D1 metadata VERIFIED when stored object bytes fail server-side hash verification", async () => {
    const attachmentId = "r2-corrupted";
    const objectKey = "attachments/r2-corrupted";
    objectKeys.add(objectKey);
    const original = new TextEncoder().encode("valid evidence bytes");
    const corrupted = new TextEncoder().encode("corrupted evidence bytes");
    const hash = await createLocalAttachment(attachmentId, original);

    await storeAcceptedAttachment(bucket, {
      commandAccepted: true, attachmentId, objectKey, bytes: original,
      expectedSha256: hash, mediaType: "image/jpeg"
    });
    await setUploaded(attachmentId, objectKey, hash, original.byteLength);

    // Simulate corruption or unexpected overwrite in the object store.
    await bucket.put(objectKey, corrupted, {
      httpMetadata: { contentType: "image/jpeg" },
      customMetadata: { attachmentId, sha256: hash }
    });

    await expect(verifyStoredAttachment(bucket, {
      attachmentId, objectKey, expectedSha256: hash, expectedSize: original.byteLength
    })).rejects.toThrow("R2_OBJECT_INTEGRITY_MISMATCH");

    const row = await db.prepare(
      "SELECT upload_state FROM attachments WHERE attachment_id=?"
    ).bind(attachmentId).first();
    expect(row.upload_state).toBe("UPLOADED");
  });
});

afterEach(async () => {
  for (const attachmentId of attachmentIds) {
    await db.prepare("DELETE FROM attachments WHERE attachment_id=?").bind(attachmentId).run();
  }
  attachmentIds.clear();
  for (const key of objectKeys) {
    await bucket.delete(key);
  }
  objectKeys.clear();
});
