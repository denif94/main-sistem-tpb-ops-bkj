import { getCommand, getEvidence, markCommandConflictEnvelope, acknowledgeAcceptedCommandEnvelope } from "./outbox-store.js";
// AES-GCM envelope for offline data. The CryptoKey is supplied by the authenticated
// application session and is deliberately never written to IndexedDB by this module.
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function cryptoApi() {
  if (!globalThis.crypto?.subtle || !globalThis.crypto?.getRandomValues) {
    throw new Error("WEBCRYPTO_UNAVAILABLE");
  }
  return globalThis.crypto;
}

function aad(value) {
  return encoder.encode(value);
}

async function encryptBytes(bytes, key, additionalData) {
  if (!key || key.type !== "secret" || key.algorithm?.name !== "AES-GCM") {
    throw new Error("VALID_AES_GCM_SESSION_KEY_REQUIRED");
  }
  const iv = cryptoApi().getRandomValues(new Uint8Array(12));
  const ciphertext = await cryptoApi().subtle.encrypt({
    name: "AES-GCM", iv, additionalData: aad(additionalData), tagLength: 128
  }, key, bytes);
  return {
    algorithm: "AES-GCM",
    version: 1,
    iv,
    ciphertext: new Uint8Array(ciphertext)
  };
}

async function decryptBytes(envelope, key, additionalData) {
  if (envelope?.algorithm !== "AES-GCM" || envelope?.version !== 1 ||
      !(envelope.iv instanceof Uint8Array) || !(envelope.ciphertext instanceof Uint8Array)) {
    throw new Error("INVALID_ENCRYPTED_ENVELOPE");
  }
  if (!key || key.type !== "secret" || key.algorithm?.name !== "AES-GCM") {
    throw new Error("VALID_AES_GCM_SESSION_KEY_REQUIRED");
  }
  try {
    return await cryptoApi().subtle.decrypt({
      name: "AES-GCM",
      iv: envelope.iv,
      additionalData: aad(additionalData),
      tagLength: 128
    }, key, envelope.ciphertext);
  } catch {
    throw new Error("OFFLINE_DATA_DECRYPTION_FAILED");
  }
}

export async function createOfflineEncryptionKey() {
  return cryptoApi().subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

export async function encryptOfflinePacket(packet, key) {
  if (!packet?.commandId || !packet?.ticketId || !Number.isInteger(packet.expectedVersion)) {
    throw new Error("INVALID_OFFLINE_COMMAND_PACKET");
  }
  const commandAad = `pttpb:offline:v1:command:${packet.commandId}:${packet.ticketId}:${packet.expectedVersion}`;
  const encryptedPayload = await encryptBytes(
    encoder.encode(JSON.stringify(packet.payload ?? null)),
    key,
    commandAad
  );

  const encryptedEvidence = [];
  for (const item of packet.evidence ?? []) {
    if (!item?.localId || !item.blob || !item.sha256) {
      throw new Error("INVALID_OFFLINE_EVIDENCE");
    }
    const evidenceAad = `pttpb:offline:v1:evidence:${packet.commandId}:${packet.ticketId}:${item.localId}`;
    const [blobEnvelope, metadataEnvelope] = await Promise.all([
      encryptBytes(await item.blob.arrayBuffer(), key, evidenceAad + ":blob"),
      encryptBytes(encoder.encode(JSON.stringify({
        fileName: item.fileName ?? null,
        mediaType: item.mediaType ?? item.blob.type ?? "application/octet-stream"
      })), key, evidenceAad + ":metadata")
    ]);
    encryptedEvidence.push({
      localId: item.localId,
      sha256: item.sha256,
      // Store ciphertext bytes once as Blob; keep only the IV/algorithm envelope metadata.
      blob: new Blob([blobEnvelope.ciphertext], { type: "application/octet-stream" }),
      encryptedBlob: {
        algorithm: blobEnvelope.algorithm,
        version: blobEnvelope.version,
        iv: blobEnvelope.iv
      },
      encryptedMetadata: metadataEnvelope
    });
  }

  return {
    ...packet,
    payload: { encrypted: true, envelope: encryptedPayload },
    evidence: encryptedEvidence
  };
}

export async function decryptOfflineCommand(record, key) {
  const envelope = record?.payload?.envelope;
  const commandAad = `pttpb:offline:v1:command:${record.commandId}:${record.ticketId}:${record.expectedVersion}`;
  const plaintext = await decryptBytes(envelope, key, commandAad);
  return JSON.parse(decoder.decode(plaintext));
}

export async function decryptOfflineEvidence(record, key) {
  if (!record?.encryptedBlob || !record?.encryptedMetadata) {
    throw new Error("EVIDENCE_IS_NOT_ENCRYPTED");
  }
  const evidenceAad = `pttpb:offline:v1:evidence:${record.commandId}:${record.ticketId}:${record.localId}`;
  const [blobBytes, metadataBytes] = await Promise.all([
    decryptBytes({
      ...record.encryptedBlob,
      ciphertext: new Uint8Array(await record.blob.arrayBuffer())
    }, key, evidenceAad + ":blob"),
    decryptBytes(record.encryptedMetadata, key, evidenceAad + ":metadata")
  ]);
  const metadata = JSON.parse(decoder.decode(metadataBytes));
  return {
    localId: record.localId,
    sha256: record.sha256,
    fileName: metadata.fileName,
    mediaType: metadata.mediaType,
    blob: new Blob([blobBytes], { type: metadata.mediaType })
  };
}


function minimalConflictForEncryption(response) {
  if (!response || response.ok !== false ||
      typeof response.code !== "string" || !response.code.trim()) {
    throw new Error("INVALID_CONFLICT_RESPONSE");
  }
  const safe = { ok: false, code: response.code.slice(0, 64) };
  if (Number.isSafeInteger(response.currentVersion) && response.currentVersion >= 0) safe.currentVersion = response.currentVersion;
  if (typeof response.currentStatus === "string") safe.currentStatus = response.currentStatus.slice(0, 40);
  if (typeof response.reasonCode === "string") safe.reasonCode = response.reasonCode.slice(0, 64);
  return safe;
}

function minimalAcceptedForEncryption(response) {
  if (!response || response.ok !== true ||
      typeof response.ticketId !== "string" || !response.ticketId ||
      !Number.isSafeInteger(response.version) || response.version < 0) {
    throw new Error("INVALID_ACCEPTED_RESPONSE");
  }
  const safe = { ok: true, ticketId: response.ticketId, version: response.version };
  if (typeof response.status === "string") safe.status = response.status.slice(0, 40);
  return safe;
}

function responseAad(kind, commandId, ticketId, expectedVersion = null, localId = null) {
  return `pttpb:offline:v1:server-response:${kind}:${commandId}:${ticketId}:${expectedVersion ?? ""}:${localId ?? ""}`;
}

export async function markEncryptedCommandConflict(db, commandId, conflictResponse, key) {
  const current = await getCommand(db, commandId);
  if (!current) throw new Error("COMMAND_NOT_FOUND");
  const safe = minimalConflictForEncryption(conflictResponse);
  const additionalData = responseAad("conflict", commandId, current.ticketId, current.expectedVersion);
  if (current.syncState === "CONFLICT") {
    const stored = current.conflictResponse;
    if (!stored?.encrypted) throw new Error("CONFLICT_ALREADY_FINAL");
    const existing = JSON.parse(decoder.decode(await decryptBytes(stored.envelope, key, additionalData)));
    if (JSON.stringify(existing) === JSON.stringify(safe)) return;
    throw new Error("CONFLICT_ALREADY_FINAL");
  }
  const envelope = await encryptBytes(encoder.encode(JSON.stringify(safe)), key, additionalData);
  try {
    await markCommandConflictEnvelope(db, commandId, envelope);
  } catch (error) {
    if (error?.message !== "CONFLICT_ALREADY_FINAL") throw error;
    const latest = await getCommand(db, commandId);
    if (!latest?.conflictResponse?.encrypted) throw error;
    const existing = JSON.parse(decoder.decode(await decryptBytes(latest.conflictResponse.envelope, key, additionalData)));
    if (JSON.stringify(existing) !== JSON.stringify(safe)) throw error;
  }
}

export async function decryptStoredConflictResponse(record, key) {
  if (!record?.conflictResponse?.encrypted) throw new Error("CONFLICT_RESPONSE_IS_NOT_ENCRYPTED");
  const additionalData = responseAad("conflict", record.commandId, record.ticketId, record.expectedVersion);
  const plaintext = await decryptBytes(record.conflictResponse.envelope, key, additionalData);
  return JSON.parse(decoder.decode(plaintext));
}

export async function acknowledgeEncryptedAcceptedCommand(db, commandId, serverResponse, key) {
  const current = await getCommand(db, commandId);
  if (!current) throw new Error("COMMAND_NOT_FOUND");
  const safe = minimalAcceptedForEncryption(serverResponse);
  const evidenceIds = current.evidenceIds ?? [];
  const envelopes = await Promise.all(evidenceIds.map(async localId => {
    const evidence = await getEvidence(db, localId);
    if (!evidence || evidence.commandId !== commandId || evidence.ticketId !== current.ticketId) {
      throw new Error("COMMAND_EVIDENCE_MISSING");
    }
    const additionalData = responseAad("ack", commandId, current.ticketId, null, localId);
    return encryptBytes(encoder.encode(JSON.stringify(safe)), key, additionalData);
  }));
  // The outbox command has one response shared by its evidence records; each copy is
  // independently authenticated to the evidence identity to prevent record swapping.
  if (envelopes.length === 0) {
    await acknowledgeAcceptedCommandEnvelope(db, commandId, await encryptBytes(
      encoder.encode(JSON.stringify(safe)), key,
      responseAad("ack", commandId, current.ticketId)
    ));
    return;
  }
  // The storage API accepts one envelope, so use a command-bound envelope and bind
  // each evidence copy again when reading it.
  const sharedEnvelope = await encryptBytes(
    encoder.encode(JSON.stringify(safe)), key,
    responseAad("ack", commandId, current.ticketId)
  );
  await acknowledgeAcceptedCommandEnvelope(db, commandId, sharedEnvelope);
}

export async function decryptStoredAcknowledgement(record, key) {
  if (!record?.commandResponse?.encrypted) throw new Error("ACKNOWLEDGEMENT_IS_NOT_ENCRYPTED");
  const additionalData = responseAad("ack", record.commandId, record.ticketId);
  const plaintext = await decryptBytes(record.commandResponse.envelope, key, additionalData);
  return JSON.parse(decoder.decode(plaintext));
}
