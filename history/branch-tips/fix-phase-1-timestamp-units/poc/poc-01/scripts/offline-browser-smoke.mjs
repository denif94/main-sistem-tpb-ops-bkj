import { chromium } from "playwright";

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext();
const page = await context.newPage();

try {
  let ready = false;
  for (let attempt = 0; attempt < 30; attempt++) {
    try {
      const response = await page.goto("http://127.0.0.1:4173/offline-browser-test.html", { waitUntil: "domcontentloaded", timeout: 2000 });
      if (response?.ok()) { ready = true; break; }
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  if (!ready) throw new Error("VITE_TEST_SERVER_NOT_READY");

  await page.evaluate(async () => {
    window.__pttpbOfflineStore = await import("/offline/outbox-store.js");
    window.__pttpbSecureOutbox = await import("/offline/secure-outbox.js");
    window.__pttpbKeyVault = await import("/offline/key-vault.js");
  });
  await context.setOffline(true);
  const result = await page.evaluate(async () => {
    const {
      openOfflineStore, closeOfflineStore, enqueueCommand, getCommand, getEvidence,
      listReadyCommands, markCommandConflict
    } = window.__pttpbOfflineStore;

    const name = "pttpb-real-browser-" + crypto.randomUUID();
    let db = await openOfflineStore(name);
    const results = [];

    await new Promise((resolve, reject) => {
      const request = indexedDB.open(name + "-legacy", 1);
      request.onupgradeneeded = () => {
        const database = request.result;
        const commands = database.createObjectStore("commands", { keyPath: "commandId" });
        commands.createIndex("bySyncState", "syncState");
        commands.createIndex("byTicketId", "ticketId");
        const evidence = database.createObjectStore("evidence", { keyPath: "localId" });
        evidence.createIndex("byCommandId", "commandId");
        evidence.createIndex("byUploadState", "uploadState");
        commands.add({ commandId:"legacy-cmd", ticketId:"legacy-ticket", createdAt:1, syncState:"READY", evidenceIds:["legacy-photo"], payload:{kept:true} });
        evidence.add({ localId:"legacy-photo", ticketId:"legacy-ticket", commandId:"legacy-cmd", blob:new Blob(["legacy browser bytes"]), sha256:"b".repeat(64), uploadState:"LOCAL_ONLY", commandAcked:false });
      };
      request.onsuccess = () => { request.result.close(); resolve(); };
      request.onerror = () => reject(request.error);
    });
    const migrated = await openOfflineStore(name + "-legacy");
    const legacyCommand = await getCommand(migrated, "legacy-cmd");
    const legacyEvidence = await getEvidence(migrated, "legacy-photo");
    if (migrated.version !== 3 || !legacyCommand.payload.kept || await legacyEvidence.blob.text() !== "legacy browser bytes") {
      throw new Error("BROWSER_MIGRATION_DATA_LOSS");
    }
    results.push("version-1-to-2 migration preserved queued command and Blob");

    const packet = (id, createdAt) => ({
      commandId:id, ticketId:"ticket-"+id, commandType:"SAVE_DRAFT",
      expectedVersion:1, payloadSha256:"a".repeat(64), payload:{draft:true},
      createdAt, evidence:[{localId:"photo-"+id, sha256:"b".repeat(64), blob:new Blob(["offline photo bytes"],{type:"image/jpeg"}), fileName:"offline.jpg", mediaType:"image/jpeg"}]
    });
    await enqueueCommand(db, packet("cmd-b", 10));
    await enqueueCommand(db, packet("cmd-a", 10));
    const stored = await getEvidence(db, "photo-cmd-a");
    if (await stored.blob.text() !== "offline photo bytes") throw new Error("BROWSER_OFFLINE_BLOB_NOT_PERSISTED");
    results.push("IndexedDB accepted command and Blob while browser network was offline");

    let atomicFailureObserved = false;
    try {
      await enqueueCommand(db, {
        commandId: "cmd-atomic-fail", ticketId: "ticket-atomic-fail",
        commandType: "SAVE_DRAFT", expectedVersion: 1,
        payloadSha256: "c".repeat(64), payload: {draft:true}, createdAt: 20,
        evidence: [
          {localId:"duplicate-evidence", sha256:"d".repeat(64), blob:new Blob(["first"])},
          {localId:"duplicate-evidence", sha256:"d".repeat(64), blob:new Blob(["duplicate"])}
        ]
      });
    } catch {
      atomicFailureObserved = true;
    }
    if (!atomicFailureObserved) throw new Error("BROWSER_ATOMIC_FAILURE_NOT_REJECTED");
    const failedCommand = await getCommand(db, "cmd-atomic-fail");
    const failedEvidence = await getEvidence(db, "duplicate-evidence");
    if (failedCommand || failedEvidence) throw new Error("BROWSER_COMMAND_EVIDENCE_PARTIAL_COMMIT");
    results.push("duplicate evidence failure rolled back the command and all evidence atomically");
    const originalAdd = IDBObjectStore.prototype.add;
    let quotaFaultInjected = false;
    IDBObjectStore.prototype.add = function(value, key) {
      if (this.name === "evidence" && value?.localId === "quota-photo") {
        quotaFaultInjected = true;
        throw new DOMException("Synthetic browser quota exhaustion", "QuotaExceededError");
      }
      return originalAdd.call(this, value, key);
    };
    let quotaError = null;
    try {
      await enqueueCommand(db, {
        commandId:"quota-command", ticketId:"quota-ticket", commandType:"SAVE_DRAFT",
        expectedVersion:1, payloadSha256:"q".repeat(64), payload:{draft:true}, createdAt:21,
        evidence:[{localId:"quota-photo", sha256:"r".repeat(64), blob:new Blob(["quota bytes"])}]
      });
    } catch (error) {
      quotaError = error.message;
    } finally {
      IDBObjectStore.prototype.add = originalAdd;
    }
    if (!quotaFaultInjected || quotaError !== "OFFLINE_STORAGE_QUOTA_EXCEEDED" ||
        await getCommand(db, "quota-command") || await getEvidence(db, "quota-photo")) {
      throw new Error("BROWSER_QUOTA_FAILURE_ROLLBACK_FAILED");
    }
    results.push("injected storage-quota failure returned a stable error and rolled back command/evidence atomically");
    const quotaRecoveryAdd = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = function(value, key) {
      if (this.name === "evidence" && value?.localId === "abort-photo") {
        throw new DOMException("Synthetic interrupted transaction", "AbortError");
      }
      return quotaRecoveryAdd.call(this, value, key);
    };
    let abortError = null;
    try {
      await enqueueCommand(db, {
        commandId:"abort-command", ticketId:"abort-ticket", commandType:"SAVE_DRAFT",
        expectedVersion:1, payloadSha256:"s".repeat(64), payload:{draft:true}, createdAt:22,
        evidence:[{localId:"abort-photo", sha256:"t".repeat(64), blob:new Blob(["abort bytes"])}]
      });
    } catch (error) {
      abortError = error.message;
    } finally {
      IDBObjectStore.prototype.add = quotaRecoveryAdd;
    }
    if (abortError !== "OFFLINE_STORAGE_TRANSACTION_ABORTED" ||
        await getCommand(db, "abort-command") || await getEvidence(db, "abort-photo")) {
      throw new Error("BROWSER_INTERRUPTED_TRANSACTION_ROLLBACK_FAILED");
    }
    closeOfflineStore(db);
    db = await openOfflineStore(name);
    if (await getCommand(db, "abort-command") || await getEvidence(db, "abort-photo")) {
      throw new Error("BROWSER_INTERRUPTED_TRANSACTION_REOPEN_RECOVERY_FAILED");
    }
    results.push("injected interrupted write aborted atomically; database reopened without partial records");

    const page1 = await listReadyCommands(db, {limit:1});
    const page2 = await listReadyCommands(db, {limit:1, after:page1.nextCursor});
    if (page1.items[0].commandId !== "cmd-a" || page2.items[0].commandId !== "cmd-b" || !page1.hasMore || page2.hasMore) {
      throw new Error("BROWSER_KEYSET_PAGINATION_FAILED");
    }
    results.push("stable keyset pagination returned bounded ordered pages");

    await markCommandConflict(db, "cmd-a", {ok:false,code:"STALE_VERSION",currentVersion:2});
    if ((await getCommand(db,"cmd-a")).syncState !== "CONFLICT" || await (await getEvidence(db,"photo-cmd-a")).blob.text() !== "offline photo bytes") {
      throw new Error("BROWSER_CONFLICT_EVIDENCE_NOT_PRESERVED");
    }
    results.push("terminal conflict retained command packet and evidence");

    const secureName = "pttpb-secure-browser-" + crypto.randomUUID();
    const secureDb = await openOfflineStore(secureName);
    const {
      encryptOfflinePacket, decryptOfflineCommand, decryptOfflineEvidence,
      markEncryptedCommandConflict, decryptStoredConflictResponse,
      acknowledgeEncryptedAcceptedCommand, decryptStoredAcknowledgement,
      markEncryptedCommandRejected, decryptStoredRejectionResponse
    } = window.__pttpbSecureOutbox;
    const { createAndStoreOfflineKey } = window.__pttpbKeyVault;
    const secureContext = { userId: "browser-user-01", deviceId: "browser-device-01" };
    const unlockSecret = "PTTPB-browser-generated-recovery-secret-2026";
    window.__pttpbSessionKey = await createAndStoreOfflineKey(
      secureDb, "browser-offline-key-01", unlockSecret, secureContext
    );
    const securePacket = await encryptOfflinePacket({
      commandId:"secure-cmd", ticketId:"secure-ticket", commandType:"SAVE_DRAFT",
      expectedVersion:1, payloadSha256:"e".repeat(64),
      payload:{note:"confidential browser-only text"}, createdAt:30,
      evidence:[{localId:"secure-photo", sha256:"f".repeat(64),
        fileName:"private-photo.jpg", mediaType:"image/jpeg",
        blob:new Blob(["private browser photo bytes"],{type:"image/jpeg"})}]
    }, window.__pttpbSessionKey);
    await enqueueCommand(secureDb, securePacket);
    const secureCommand = await getCommand(secureDb, "secure-cmd");
    const secureEvidence = await getEvidence(secureDb, "secure-photo");
    if (!secureCommand.payload.encrypted ||
        JSON.stringify(secureCommand).includes("confidential browser-only text") ||
        await secureEvidence.blob.text() === "private browser photo bytes") {
      throw new Error("BROWSER_OFFLINE_ENCRYPTION_FAILED");
    }
    const clearCommand = await decryptOfflineCommand(secureCommand, window.__pttpbSessionKey);
    const clearEvidence = await decryptOfflineEvidence(secureEvidence, window.__pttpbSessionKey);
    if (clearCommand.note !== "confidential browser-only text" ||
        await clearEvidence.blob.text() !== "private browser photo bytes") {
      throw new Error("BROWSER_OFFLINE_DECRYPTION_FAILED");
    }
    results.push("AES-GCM encrypted command and photo at rest; authenticated session key decrypted them");

    await markEncryptedCommandConflict(secureDb, "secure-cmd", {
      ok:false, code:"STALE_VERSION", currentVersion:2, currentStatus:"IN_PROGRESS",
      customerName:"PRIVATE CUSTOMER"
    }, window.__pttpbSessionKey);
    const secureConflict = await getCommand(secureDb, "secure-cmd");
    if (!secureConflict.conflictResponse.encrypted ||
        JSON.stringify(secureConflict).includes("STALE_VERSION") ||
        JSON.stringify(secureConflict).includes("PRIVATE CUSTOMER") ||
        (await decryptStoredConflictResponse(secureConflict, window.__pttpbSessionKey)).code !== "STALE_VERSION") {
      throw new Error("BROWSER_ENCRYPTED_CONFLICT_RESPONSE_FAILED");
    }

    const ackPacket = await encryptOfflinePacket({
      commandId:"secure-ack-cmd", ticketId:"secure-ack-ticket", commandType:"SUBMIT_WORK",
      expectedVersion:1, payloadSha256:"1".repeat(64), payload:{note:"accepted"},
      createdAt:31, evidence:[{localId:"secure-ack-photo", sha256:"2".repeat(64),
        fileName:"ack.jpg", mediaType:"image/jpeg", blob:new Blob(["ack evidence"],{type:"image/jpeg"})}]
    }, window.__pttpbSessionKey);
    await enqueueCommand(secureDb, ackPacket);
    await acknowledgeEncryptedAcceptedCommand(secureDb, "secure-ack-cmd", {
      ok:true, ticketId:"secure-ack-ticket", version:2, status:"AWAITING_VERIFICATION",
      customerName:"PRIVATE ACK CUSTOMER"
    }, window.__pttpbSessionKey);
    const secureAck = await getEvidence(secureDb, "secure-ack-photo");
    if (!secureAck.commandResponse.encrypted ||
        JSON.stringify(secureAck).includes("AWAITING_VERIFICATION") ||
        JSON.stringify(secureAck).includes("PRIVATE ACK CUSTOMER") ||
        (await decryptStoredAcknowledgement(secureAck, window.__pttpbSessionKey)).version !== 2) {
      throw new Error("BROWSER_ENCRYPTED_ACK_RESPONSE_FAILED");
    }
    const rejectedPacket = await encryptOfflinePacket({
      commandId:"secure-rejected-cmd", ticketId:"secure-rejected-ticket",
      commandType:"SUBMIT_WORK", expectedVersion:1, payloadSha256:"3".repeat(64),
      payload:{note:"submitted"}, createdAt:32, evidence:[]
    }, window.__pttpbSessionKey);
    await enqueueCommand(secureDb, rejectedPacket);
    await markEncryptedCommandRejected(secureDb, "secure-rejected-cmd", {
      ok:false, code:"VALIDATION_REJECTED", reasonCode:"EVIDENCE_POLICY_FAILED",
      customerName:"PRIVATE REJECTED CUSTOMER"
    }, window.__pttpbSessionKey);
    const secureRejected = await getCommand(secureDb, "secure-rejected-cmd");
    if (secureRejected.syncState !== "REJECTED" ||
        !secureRejected.rejectionResponse.encrypted ||
        JSON.stringify(secureRejected).includes("VALIDATION_REJECTED") ||
        (await decryptStoredRejectionResponse(secureRejected, window.__pttpbSessionKey)).code !== "VALIDATION_REJECTED") {
      throw new Error("BROWSER_ENCRYPTED_REJECTION_RESPONSE_FAILED");
    }
    results.push("terminal rejected response remained ciphertext and was excluded from the READY sync queue");
    closeOfflineStore(secureDb);

    closeOfflineStore(db);
    closeOfflineStore(migrated);
    return { checks: results, databaseName: name, legacyDatabaseName: name + "-legacy", secureDatabaseName: secureName };
  });

  await context.setOffline(false);
  await page.reload({ waitUntil: "domcontentloaded" });
  const persistenceCheck = await page.evaluate(async ({ databaseName, secureDatabaseName }) => {
    const { openOfflineStore, closeOfflineStore, getCommand, getEvidence } =
      await import("/offline/outbox-store.js");
    const db = await openOfflineStore(databaseName);
    const command = await getCommand(db, "cmd-a");
    const evidence = await getEvidence(db, "photo-cmd-a");
    const persisted = command?.syncState === "CONFLICT" &&
      command?.conflictResponse?.code === "STALE_VERSION" &&
      evidence && await evidence.blob.text() === "offline photo bytes";
    closeOfflineStore(db);
    if (!persisted) throw new Error("BROWSER_RELOAD_PERSISTENCE_FAILED");
    const secureDb = await openOfflineStore(secureDatabaseName);
    const secureCommand = await getCommand(secureDb, "secure-cmd");
    const secureEvidence = await getEvidence(secureDb, "secure-photo");
    const secureAck = await getEvidence(secureDb, "secure-ack-photo");
    const secureRejected = await getCommand(secureDb, "secure-rejected-cmd");
    if (!secureCommand?.payload?.encrypted ||
        JSON.stringify(secureCommand).includes("confidential browser-only text") ||
        JSON.stringify(secureCommand).includes("STALE_VERSION") ||
        !secureCommand.conflictResponse?.encrypted ||
        JSON.stringify(secureAck).includes("AWAITING_VERIFICATION") ||
        !secureAck?.commandResponse?.encrypted ||
        secureRejected?.syncState !== "REJECTED" ||
        !secureRejected?.rejectionResponse?.encrypted ||
        JSON.stringify(secureRejected).includes("VALIDATION_REJECTED") ||
        await secureEvidence.blob.text() === "private browser photo bytes" ||
        window.__pttpbSessionKey !== undefined) {
      throw new Error("BROWSER_RELOAD_ENCRYPTION_BOUNDARY_FAILED");
    }
    const {
      decryptOfflineCommand, decryptOfflineEvidence,
      decryptStoredConflictResponse, decryptStoredAcknowledgement,
      decryptStoredRejectionResponse
    } = await import("/offline/secure-outbox.js");
    const { unlockOfflineKey } = await import("/offline/key-vault.js");
    let locked = false;
    try { await decryptOfflineCommand(secureCommand, window.__pttpbSessionKey); }
    catch { locked = true; }
    if (!locked) throw new Error("BROWSER_RELOAD_DID_NOT_REQUIRE_UNLOCK");
    const restoredKey = await unlockOfflineKey(
      secureDb,
      "browser-offline-key-01",
      "PTTPB-browser-generated-recovery-secret-2026",
      { userId: "browser-user-01", deviceId: "browser-device-01" }
    );
    const restoredPayload = await decryptOfflineCommand(secureCommand, restoredKey);
    const restoredEvidence = await decryptOfflineEvidence(secureEvidence, restoredKey);
    const restoredConflict = await decryptStoredConflictResponse(secureCommand, restoredKey);
    const restoredAck = await decryptStoredAcknowledgement(secureAck, restoredKey);
    const restoredRejection = await decryptStoredRejectionResponse(secureRejected, restoredKey);
    if (restoredPayload.note !== "confidential browser-only text" ||
        await restoredEvidence.blob.text() !== "private browser photo bytes" ||
        restoredConflict.code !== "STALE_VERSION" || restoredAck.version !== 2 ||
        restoredRejection.code !== "VALIDATION_REJECTED") {
      throw new Error("BROWSER_WRAPPED_KEY_RESTORE_FAILED");
    }
    closeOfflineStore(secureDb);
    for (const dbName of [databaseName, databaseName + "-legacy", secureDatabaseName]) {
      await new Promise((resolve, reject) => {
        const request = indexedDB.deleteDatabase(dbName);
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
      });
    }
    return "IndexedDB survived reload; encrypted data was locked until the per-device wrapped key was unlocked, then decrypted successfully";
  }, { databaseName: result.databaseName, secureDatabaseName: result.secureDatabaseName });
  result.checks.push(persistenceCheck);
  console.log(JSON.stringify({ browser:"Chromium", environment:"real browser with network emulation", passed:result.checks.length, checks:result.checks }, null, 2));
} finally {
  await browser.close();
}
