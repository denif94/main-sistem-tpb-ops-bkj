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
