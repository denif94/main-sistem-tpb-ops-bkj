import { escapeHtml, formatWita } from "../validation.js";
import { PENDING_REASONS } from "../ticket-validation.js";
import {
  SYNC_STATES,
  UPLOAD_STATES,
  countPendingOperationsForTicket,
  enqueueOperation,
  getLocalEvidence,
  listEvidenceForOwner,
  listOperationsForOwner,
  openOfflineDatabase,
  reconcileOperation,
  requeueAuthReviewOperation,
  sha256HexBytes,
  updateOperation
} from "../offline-store.js";
import { synchronizeQueue } from "../sync-engine.js";

const CATEGORY_LABELS = {
  PREPARATION_CONTEXT: "Preparation / context",
  WORK_DOCUMENT: "Work document / permit",
  VEHICLE_CONTEXT: "Vehicle / cabin context",
  WORK_TARGET: "Work target",
  DEVICE_LABEL: "Device label / identity",
  BEFORE_CONDITION: "Before / initial condition",
  IDENTITY_OLD: "Old identity value evidence",
  IDENTITY_NEW: "New identity value evidence",
  WORK_ACTION: "Work action",
  REPLACEMENT_PART: "Replacement part / component",
  TEST_OUTCOME: "Test outcome",
  FINAL_CONDITION: "Final condition",
  HANDOVER_ACK: "Handover acknowledgement",
  SOURCE_RECORD: "Source record / data",
  ANALYSIS_BASIS: "Analysis basis",
  DRAFT_REPORT: "Draft report",
  QUALITY_CHECK: "Quality check / reconciliation",
  FINAL_DOCUMENT: "Final report document (PDF)",
  OTHER: "Other (explanation required)"
};

const SYNC_STATE_LABELS = {
  WAITING_TO_SYNC: "Waiting to Sync",
  SYNCING: "Syncing",
  SYNCED: "Synced",
  FAILED: "Failed",
  REQUIRES_REVIEW: "Requires Review"
};

const SYNC_STATE_CLASSES = {
  WAITING_TO_SYNC: "badge-ticket-pending",
  SYNCING: "badge-ticket-progress",
  SYNCED: "badge-ticket-closed",
  FAILED: "badge-ticket-revision",
  REQUIRES_REVIEW: "badge-ticket-cancelled"
};

const COMMAND_LABELS = {
  COMPLETE_WORK_STAGE: "Complete Work Stage",
  SUBMIT_PENDING: "Submit Pending",
  SUBMIT_COMPLETION: "Submit for Verification"
};

function badge(text, cls = "badge-inactive") {
  return `<span class="badge ${cls}">${escapeHtml(text)}</span>`;
}

function formatBytes(n) {
  if (!Number.isFinite(n)) return "—";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function mapId(map, key) {
  return map ? map.get(key) ?? null : null;
}

export function renderEvidenceSectionHtml({ ticket, localOps = [], localEvidence = [], offlineMode = false }) {
  const requirements = Array.isArray(ticket.stageRequirements) ? ticket.stageRequirements : [];
  const currentStages = Array.isArray(ticket.currentExecutionStages) ? ticket.currentExecutionStages : [];
  const allStages = Array.isArray(ticket.workStages) ? ticket.workStages : [];
  const attachments = Array.isArray(ticket.attachments) ? ticket.attachments : [];
  const nextCode = ticket.nextStageCode ?? null;
  const nextReq = requirements.find((r) => r.code === nextCode) ?? null;
  const canStage = Boolean(ticket.canManageStages && nextReq);
  const isReport = ticket.ticketKind === "REPORT";
  const activeExecutionId = ticket.activeExecution?.executionId ?? null;
  const evidenceByOp = new Map();
  for (const ev of localEvidence) {
    if (!evidenceByOp.has(ev.operationId)) evidenceByOp.set(ev.operationId, []);
    evidenceByOp.get(ev.operationId).push(ev);
  }
  const serverAttachmentById = new Map(attachments.map((a) => [a.attachmentId, a]));
  const acceptedAttachmentIds = new Set();
  for (const stage of allStages) {
    for (const id of stage.evidenceAttachmentIds ?? []) acceptedAttachmentIds.add(id);
  }
  const submittedEvidenceIds = new Set();
  for (const s of ticket.submissions ?? []) {
    for (const ref of s.evidenceRefs ?? []) {
      if (String(ref).startsWith("attachment:")) submittedEvidenceIds.add(String(ref).slice("attachment:".length));
    }
  }

  const stagesHtml = requirements
    .map((req) => {
      const activeStage = currentStages.find((s) => s.stageCode === req.code) ?? null;
      const historical = activeStage
        ? [activeStage]
        : allStages.filter((s) => s.stageCode === req.code && s.executionId !== activeExecutionId);
      const stage = activeStage ?? (historical.length ? historical[historical.length - 1] : null);
      const done = Boolean(activeStage);
      const files = stage
        ? (stage.evidenceAttachmentIds ?? []).map((id) => serverAttachmentById.get(id)).filter(Boolean)
        : [];
      return `
        <article class="submission-card" data-stage-card="${escapeHtml(req.code)}">
          <div class="item-card-head">
            <div>
              <strong>${req.sequence}. ${escapeHtml(req.label)}</strong>
              <div class="field-help">${escapeHtml(req.guidance)}</div>
            </div>
            ${done ? badge("Completed on server", "badge-ticket-closed") : activeExecutionId ? badge(req.code === nextCode ? "Next required" : "Pending", "badge-ticket-pending") : badge("Not started", "badge-inactive")}
          </div>
          ${
            stage
              ? `<div class="item-card-meta">
                  <div><span class="label">Outcome</span><span class="code-chip">${escapeHtml(stage.outcomeCode)}</span></div>
                  <div><span class="label">Completed By</span>${escapeHtml(stage.completedBy)}</div>
                  <div><span class="label">Completed At (WITA)</span>${escapeHtml(formatWita(stage.completedAt))}</div>
                  <div><span class="label">Evidence Accepted</span>${stage.evidenceAttachmentIds.length} file(s)</div>
                </div>
                ${
                  stage.identityChanges?.length
                    ? `<div class="info-note"><strong>Device identity changes:</strong> ${stage.identityChanges
                        .map(
                          (c) =>
                            `${escapeHtml(c.field)}: ${escapeHtml(c.oldValue)} → ${escapeHtml(c.newValue)} (old/new photos retained)`
                        )
                        .join("; ")}</div>`
                    : ""
                }
                ${stage.note ? `<div class="field-help">Note: ${escapeHtml(stage.note)}</div>` : ""}
                <div class="field-help">${files
                  .map(
                    (f) =>
                      `<button type="button" class="btn btn-secondary btn-sm" data-preview-attachment="${escapeHtml(f.attachmentId)}">View ${escapeHtml(f.fileName ?? f.attachmentId)}</button> ${badge(
                        "Uploaded & verified",
                        "badge-ticket-closed"
                      )} ${badge("Workflow accepted", "badge-ticket-progress")}`
                  )
                  .join("<br/>")}</div>`
              : `<div class="field-help">Not completed for the current execution. Required evidence: ${escapeHtml(
                  req.minEvidence
                )}${isReport && req.code === "HANDOVER" ? " Final HANDOVER evidence must include a FINAL_DOCUMENT PDF." : ""}</div>`
          }
        </article>`;
    })
    .join("");

  const localOpsHtml = localOps.length
    ? localOps
        .map((op) => {
          const files = evidenceByOp.get(op.operationId) ?? [];
          const stageCode = op.payload?.stageCode ?? null;
          const canRetry = op.syncState === SYNC_STATES.FAILED;
          const canRequeue = op.syncState === SYNC_STATES.REVIEW && op.lastError?.code === "STALE_VERSION";
          const canRetryAfterSignIn =
            op.syncState === SYNC_STATES.REVIEW &&
            (op.lastError?.code === "UNAUTHENTICATED" || op.lastError?.httpStatus === 401);
          return `
            <article class="submission-card" data-local-operation="${escapeHtml(op.operationId)}">
              <div class="item-card-head">
                <div>
                  <strong>${escapeHtml(COMMAND_LABELS[op.commandType] ?? op.commandType)}${stageCode ? ` — ${escapeHtml(stageCode)}` : ""}</strong>
                  <div class="field-help">Operation ID <span class="code-chip">${escapeHtml(op.operationId)}</span> · Expected version v${Number(op.expectedVersion)} · Attempts ${Number(op.attempts ?? 0)}</div>
                </div>
                ${badge(SYNC_STATE_LABELS[op.syncState] ?? op.syncState, SYNC_STATE_CLASSES[op.syncState] ?? "badge-inactive")}
              </div>
              ${
                files.length
                  ? files
                      .map(
                        (ev) =>
                          `<div class="field-help" data-local-evidence="${escapeHtml(ev.localEvidenceId)}">${escapeHtml(
                            ev.workflowStage
                          )} · ${escapeHtml(CATEGORY_LABELS[ev.category] ?? ev.category)} · ${escapeHtml(
                            formatBytes(ev.byteSize)
                          )} · ${escapeHtml(ev.fileName ?? ev.mediaType)}
                          ${badge(
                            ev.commandAccepted
                              ? "Workflow accepted by server"
                              : ev.uploadState === UPLOAD_STATES.UPLOADED_VERIFIED
                                ? "Uploaded & verified (workflow not yet accepted)"
                                : "Saved locally only",
                            ev.commandAccepted
                              ? "badge-ticket-closed"
                              : ev.uploadState === UPLOAD_STATES.UPLOADED_VERIFIED
                                ? "badge-ticket-progress"
                                : "badge-ticket-pending"
                          )}
                          <button type="button" class="btn btn-secondary btn-sm" data-preview-local="${escapeHtml(ev.localEvidenceId)}">View local file</button>
                          </div>`
                      )
                      .join("")
                  : `<div class="field-help">No local photo attached to this operation.</div>`
              }
              ${
                op.lastError?.message
                  ? `<div class="error-banner" role="alert"><strong>${escapeHtml(op.lastError.code ?? "Sync issue")}:</strong> ${escapeHtml(op.lastError.message)}${
                      op.conflict?.version ? ` Server is at v${Number(op.conflict.version)} (${escapeHtml(op.conflict.status ?? "")}).` : ""
                    }</div>`
                  : ""
              }
              ${
                op.serverResult
                  ? `<div class="info-note">Server accepted at v${op.serverResult.version ?? "—"} (${escapeHtml(op.serverResult.status ?? "")}). Local evidence remains on this device for traceability.</div>`
                  : ""
              }
              <div class="ticket-actions">
                ${canRetry ? `<button type="button" class="btn btn-primary btn-sm" data-local-retry="${escapeHtml(op.operationId)}">Retry Now</button>` : ""}
                ${canRequeue ? `<button type="button" class="btn btn-primary btn-sm" data-local-requeue="${escapeHtml(op.operationId)}">Requeue with Fresh Version</button>` : ""}
                ${canRetryAfterSignIn ? `<button type="button" class="btn btn-primary btn-sm" data-local-auth-retry="${escapeHtml(op.operationId)}">Retry After Sign-In</button>` : ""}
              </div>
            </article>`;
        })
        .join("")
    : `<p class="field-help">No local offline operations are stored for this Ticket on this device.</p>`;

  const nextStageHtml =
    canStage && nextReq
      ? `
    <div class="card" style="margin-top:1rem;" id="stage-evidence-form-card">
      <h3 class="card-title" style="font-size:1rem;margin-bottom:0.5rem;">Complete Next Stage: ${nextReq.sequence}. ${escapeHtml(nextReq.label)}</h3>
      <p class="field-help">${escapeHtml(nextReq.guidance)}</p>
      <p class="field-help">Allowed evidence: ${nextReq.minEvidence} ${isReport ? "JPEG photos up to 960×960 px / 1 MB and PDF up to 5 MB are accepted." : "JPEG photos only, up to 960×960 px and 1 MB."}</p>
      <form id="stage-evidence-form">
        <div class="form-group">
          <label for="stage-files">Evidence Files <span class="req">*</span></label>
          <input type="file" id="stage-files" accept="${isReport ? "image/jpeg,application/pdf" : "image/jpeg"}" multiple />
          <div class="field-help">Choose files (or capture photos on a mobile device). Each file is listed below so you can set its evidence category.</div>
          <div id="stage-pending-files"></div>
        </div>
        <div id="stage-checklist"></div>
        ${
          nextReq.code === "EXECUTE"
            ? `<div class="form-group">
                <label>Device Identity Change (optional — SN, IMEI, or GSM)</label>
                <div class="detail-grid">
                  <select id="identity-field" aria-label="Identity field"><option value="">No identity change</option><option value="SN">SN</option><option value="IMEI">IMEI</option><option value="GSM">GSM</option></select>
                  <input type="text" id="identity-old-value" maxlength="100" placeholder="Old value" aria-label="Old identity value" />
                  <input type="text" id="identity-new-value" maxlength="100" placeholder="New value" aria-label="New identity value" />
                  <select id="identity-old-file" aria-label="Old identity evidence file"><option value="">Old evidence file…</option></select>
                  <select id="identity-new-file" aria-label="New identity evidence file"><option value="">New evidence file…</option></select>
                </div>
                <div class="field-help">If an identity changes, add separate photos categorized IDENTITY_OLD and IDENTITY_NEW and select them here. Historical identity values are retained.</div>
              </div>`
            : ""
        }
        <div class="form-group">
          <label for="stage-note">Stage Note (optional, structured checklist above is primary)</label>
          <textarea id="stage-note" rows="2" maxlength="1000"></textarea>
        </div>
        <div class="error-banner hidden" id="stage-evidence-error" role="alert"></div>
        <div class="ticket-actions">
          <button type="submit" class="btn btn-primary" id="btn-stage-online">Upload &amp; Complete Stage</button>
          <button type="button" class="btn btn-secondary" id="btn-stage-offline">Save Offline (Sync Later)</button>
        </div>
        <div class="field-help" id="stage-connectivity-note"></div>
      </form>
    </div>`
      : ticket.status === "IN_PROGRESS" && ticket.viewerIsExecutionOwner
        ? `<div class="info-note">All six work stages are completed for the active execution. Submit for Verification from Available Actions.</div>`
        : "";

  const canQueueWorkflow =
    ticket.status === "IN_PROGRESS" &&
    ticket.viewerIsExecutionOwner &&
    Boolean(ticket.canManageStages);
  const finalPdfServer = attachments.filter(
    (a) => a.workflowStage === "HANDOVER" && a.category === "FINAL_DOCUMENT" && a.mediaType === "application/pdf"
  );
  const finalPdfLocal = localEvidence.filter(
    (ev) => ev.workflowStage === "HANDOVER" && ev.category === "FINAL_DOCUMENT" && ev.mediaType === "application/pdf"
  );
  const workflowQueueHtml = canQueueWorkflow
    ? `<details class="history-panel" style="margin-top:1rem;" id="offline-workflow-panel">
        <summary>Queue Offline Workflow Updates (Pending / Completion)</summary>
        <div class="field-help">These actions are saved locally first and are only applied on the server after synchronization accepts them.</div>
        <div class="form-group" style="margin-top:0.75rem;">
          <label for="offline-pending-reason">Pending Reason</label>
          <div class="ticket-actions">
            <select id="offline-pending-reason">${PENDING_REASONS.map(([code, label]) => `<option value="${code}">${escapeHtml(label)}</option>`).join("")}</select>
            <button type="button" class="btn btn-secondary" id="btn-queue-pending">Queue Pending Locally</button>
          </div>
        </div>
        <div class="form-group">
          <label for="offline-completion-note">Completion Note (optional)</label>
          <textarea id="offline-completion-note" rows="2" maxlength="1000"></textarea>
          ${
            isReport
              ? `<label for="offline-final-pdf">Final PDF Evidence (required for Report completion)</label>
                 <select id="offline-final-pdf"><option value="">Select final PDF…</option>
                   ${finalPdfServer
                     .map((a) => `<option value="${escapeHtml(a.attachmentId)}">Server: ${escapeHtml(a.fileName ?? a.attachmentId)}</option>`)
                     .join("")}
                   ${finalPdfLocal
                     .map(
                       (ev) =>
                         `<option value="${escapeHtml(ev.localEvidenceId)}">Local: ${escapeHtml(ev.fileName ?? ev.localEvidenceId)} (${escapeHtml(
                           SYNC_STATE_LABELS[localOps.find((o) => o.operationId === ev.operationId)?.syncState] ?? "local"
                         )})</option>`
                     )
                     .join("")}
                 </select>`
              : ""
          }
          <button type="button" class="btn btn-primary" id="btn-queue-completion">Queue Completion Locally</button>
        </div>
      </details>`
    : "";

  return `
    <section class="card" aria-labelledby="evidence-heading" id="ticket-evidence-section">
      <h2 id="evidence-heading" class="card-title" style="margin-bottom:0.6rem;">Evidence &amp; Work Stages</h2>
      ${offlineMode ? `<div class="info-note"><strong>Offline mode:</strong> Showing the last Ticket snapshot saved on this device. The server has not confirmed any local work yet.</div>` : ""}
      <div class="field-help" style="margin-bottom:0.75rem;">Server upload verification, workflow acceptance, and local-only saves are shown separately. Completed stage history is append-only and evidence is retained after Ticket closure.</div>
      <div class="info-note"><strong>Server-verified attachments on this Ticket:</strong> ${attachments.length} file(s)${
        submittedEvidenceIds.size ? ` · ${submittedEvidenceIds.size} included in a submitted completion` : ""
      }${acceptedAttachmentIds.size ? ` · ${acceptedAttachmentIds.size} accepted by workflow stages` : ""}</div>
      <div id="stage-cards">${stagesHtml}</div>
      ${nextStageHtml}
      ${workflowQueueHtml}
      <h3 class="card-title" style="font-size:1rem;margin:1.25rem 0 0.6rem;">Local Offline Operations &amp; Sync Status</h3>
      <div class="ticket-actions" style="margin-bottom:0.75rem;">
        <button type="button" class="btn btn-secondary" id="btn-sync-this-ticket">Sync Now</button>
        ${offlineMode ? `<span class="field-help">Reconnect, then Sync Now to send saved work.</span>` : ""}
      </div>
      <div class="error-banner hidden" id="sync-panel-error" role="alert"></div>
      <div id="local-operations-list">${localOpsHtml}</div>
    </section>
  `;
}

function toLocalId() {
  if (globalThis.crypto?.randomUUID) return `lev_${globalThis.crypto.randomUUID()}`;
  return `lev_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

function newOperationId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `op-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

async function prepareLocalEvidenceItem(file, { stageCode, category, otherDescription = null }) {
  const mediaType = file.type === "application/pdf" ? "application/pdf" : file.type === "image/jpeg" || file.type === "image/jpg" ? "image/jpeg" : file.type || "application/octet-stream";
  if (!["image/jpeg", "application/pdf"].includes(mediaType)) {
    throw new Error(`Unsupported file type for ${file.name}. Use JPEG photos${stageCode ? " (or PDF where allowed)" : ""}.`);
  }
  const max = mediaType === "image/jpeg" ? 1024 * 1024 : 5 * 1024 * 1024;
  if (file.size > max) {
    throw new Error(`${file.name} is too large (${formatBytes(file.size)}). Maximum is ${formatBytes(max)}.`);
  }
  const buffer = await file.arrayBuffer();
  const sha256 = await sha256HexBytes(buffer);
  return {
    localEvidenceId: toLocalId(),
    blob: file,
    mediaType,
    byteSize: file.size,
    sha256,
    workflowStage: stageCode,
    category,
    otherDescription,
    capturedAt: Date.now(),
    source: "FILE",
    fileName: file.name || null
  };
}

async function uploadEvidenceOnline(api, ticketId, item) {
  const bytes = new Uint8Array(await item.blob.arrayBuffer());
  const intent = await api.createAttachmentUploadIntent({
    clientAttachmentId: item.localEvidenceId,
    entityType: "TICKET",
    entityId: ticketId,
    workflowStage: item.workflowStage,
    category: item.category,
    ...(item.otherDescription ? { otherDescription: item.otherDescription } : {}),
    mediaType: item.mediaType,
    byteSize: item.byteSize,
    sha256: item.sha256,
    capturedAt: item.capturedAt,
    source: item.source,
    fileName: item.fileName
  });
  const attachment = intent.data;
  if (attachment.uploadState !== "VERIFIED") {
    await api.uploadAttachmentContent(attachment.attachmentId, bytes, {
      uploadToken: intent.uploadToken ?? null,
      contentType: item.mediaType
    });
    const confirmed = await api.confirmAttachment(attachment.attachmentId);
    if (confirmed?.data?.uploadState !== "VERIFIED") {
      throw new Error("Uploaded evidence failed server verification.");
    }
  }
  return attachment.attachmentId;
}

export function bindEvidencePanel({
  container,
  api,
  ticket,
  ownerUserId,
  offlineMode,
  reload,
  notify
}) {
  let pendingFiles = [];
  let objectUrls = [];

  const dbPromise = openOfflineDatabase();

  async function withDb(fn) {
    const db = await dbPromise;
    return fn(db);
  }

  async function refreshLocalOperations() {
    try {
      if (!ownerUserId) return;
      const ops = await withDb((db) => listOperationsForOwner(db, ownerUserId));
      const ev = await withDb((db) => listEvidenceForOwner(db, ownerUserId));
      const ticketOps = ops.filter((op) => op.ticketId === ticket.ticketId);
      const existing = container.querySelector("#local-operations-list");
      if (!existing) return;
      const html = renderEvidenceSectionHtml({
        ticket,
        localOps: ticketOps,
        localEvidence: ev.filter((e) => e.ticketId === ticket.ticketId),
        offlineMode
      });
      const tmp = document.createElement("div");
      tmp.innerHTML = html;
      const freshList = tmp.querySelector("#local-operations-list");
      if (freshList) existing.innerHTML = freshList.innerHTML;
      bindDynamicButtons();
    } catch (err) {
      showPanelError(err.message ?? "Could not read local offline storage.");
    }
  }

  function showPanelError(message) {
    const el = container.querySelector("#sync-panel-error");
    if (!el) return;
    el.textContent = message;
    el.classList.remove("hidden");
  }

  function clearPanelError() {
    const el = container.querySelector("#sync-panel-error");
    if (!el) return;
    el.classList.add("hidden");
    el.textContent = "";
  }

  function showFormError(message) {
    const el = container.querySelector("#stage-evidence-error");
    if (!el) return;
    el.textContent = message;
    el.classList.remove("hidden");
  }

  function hideFormError() {
    const el = container.querySelector("#stage-evidence-error");
    if (!el) return;
    el.classList.add("hidden");
    el.textContent = "";
  }

  async function syncNow() {
    clearPanelError();
    try {
      const summary = await withDb((db) =>
        synchronizeQueue({ db, api, ownerUserId, online: navigator.onLine !== false, now: () => Date.now() })
      );
      if (summary.offline) {
        showPanelError("No connection. Saved work remains on this device and will be retried.");
      } else {
        notify?.(
          `Sync finished: ${summary.accepted} accepted, ${summary.needsReview} need review, ${summary.failed} failed, ${summary.skipped} waiting.`,
          summary.failed || summary.needsReview ? "info" : "success"
        );
      }
      await reload?.();
    } catch (err) {
      showPanelError(err.message ?? "Synchronization failed.");
    }
  }

  container.querySelector("#btn-sync-this-ticket")?.addEventListener("click", syncNow);

  function bindDynamicButtons() {
    container.querySelectorAll("[data-preview-attachment]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        try {
          const blob = await api.downloadAttachmentContent(btn.getAttribute("data-preview-attachment"));
          const url = URL.createObjectURL(blob);
          objectUrls.push(url);
          window.open(url, "_blank", "noopener,noreferrer");
        } catch (err) {
          showPanelError(err.message ?? "Could not download evidence.");
        }
      });
    });
    container.querySelectorAll("[data-preview-local]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        try {
          const ev = await withDb((db) => getLocalEvidence(db, btn.getAttribute("data-preview-local")));
          if (!ev?.blob) throw new Error("Local evidence file is missing from this device.");
          const url = URL.createObjectURL(ev.blob);
          objectUrls.push(url);
          window.open(url, "_blank", "noopener,noreferrer");
        } catch (err) {
          showPanelError(err.message ?? "Could not open local evidence.");
        }
      });
    });
    container.querySelectorAll("[data-local-retry]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const opId = btn.getAttribute("data-local-retry");
        try {
          await withDb((db) => updateOperation(db, opId, { nextRetryAt: null, updatedAt: Date.now() }));
          await syncNow();
        } catch (err) {
          showPanelError(err.message ?? "Could not retry operation.");
        }
      });
    });
    container.querySelectorAll("[data-local-auth-retry]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const opId = btn.getAttribute("data-local-auth-retry");
        try {
          await withDb((db) => requeueAuthReviewOperation(db, opId, { now: Date.now() }));
          notify?.("Operation requeued with the same ID. Sign in again if prompted, then sync.", "info");
          await syncNow();
        } catch (err) {
          showPanelError(err.message ?? "Could not requeue operation after sign-in.");
        }
      });
    });
    container.querySelectorAll("[data-local-requeue]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const opId = btn.getAttribute("data-local-requeue");
        try {
          const fresh = await api.getTicket(ticket.ticketId);
          const freshTicket = fresh.data;
          if (freshTicket.status !== "IN_PROGRESS") {
            showPanelError(
              `Ticket is now ${freshTicket.status} at v${freshTicket.version}. The local evidence is preserved; this stage cannot be applied in the current lifecycle state.`
            );
            return;
          }
          await withDb((db) =>
            reconcileOperation(db, opId, {
              newOperationId: newOperationId(),
              expectedVersion: freshTicket.version,
              now: Date.now()
            })
          );
          notify?.("Conflict operation requeued with the latest server version. Local evidence preserved.", "info");
          await syncNow();
        } catch (err) {
          showPanelError(err.message ?? "Could not requeue operation.");
        }
      });
    });
  }

  function renderPendingFiles() {
    const list = container.querySelector("#stage-pending-files");
    const oldSelect = container.querySelector("#identity-old-file");
    const newSelect = container.querySelector("#identity-new-file");
    if (!list) return;
    const nextReq = (ticket.stageRequirements ?? []).find((r) => r.code === ticket.nextStageCode);
    const categories = nextReq?.categories ?? [];
    list.innerHTML = pendingFiles.length
      ? pendingFiles
          .map(
            (entry, idx) => `
          <div class="item-card" data-pending-file="${idx}" style="margin-top:0.5rem;">
            <div class="item-card-head">
              <strong>${escapeHtml(entry.file.name || `File ${idx + 1}`)}</strong>
              <button type="button" class="btn btn-secondary btn-sm" data-remove-pending="${idx}">Remove</button>
            </div>
            <div class="field-help">${escapeHtml(formatBytes(entry.file.size))} · ${escapeHtml(entry.file.type || "unknown")}</div>
            <label>Evidence Category</label>
            <select data-pending-category="${idx}">
              ${categories
                .map(
                  (c) =>
                    `<option value="${escapeHtml(c)}" ${entry.category === c ? "selected" : ""}>${escapeHtml(CATEGORY_LABELS[c] ?? c)}</option>`
                )
                .join("")}
            </select>
            ${
              entry.category === "OTHER"
                ? `<input type="text" maxlength="300" placeholder="Explain what this evidence shows (required)" data-pending-other="${idx}" value="${escapeHtml(entry.otherDescription ?? "")}" />`
                : ""
            }
          </div>`
          )
          .join("")
      : `<p class="field-help">No files selected yet.</p>`;
    list.querySelectorAll("[data-remove-pending]").forEach((el) => {
      el.addEventListener("click", () => {
        pendingFiles.splice(Number(el.getAttribute("data-remove-pending")), 1);
        renderPendingFiles();
      });
    });
    list.querySelectorAll("[data-pending-category]").forEach((el) => {
      el.addEventListener("change", () => {
        const idx = Number(el.getAttribute("data-pending-category"));
        pendingFiles[idx].category = el.value;
        renderPendingFiles();
      });
    });
    list.querySelectorAll("[data-pending-other]").forEach((el) => {
      el.addEventListener("input", () => {
        const idx = Number(el.getAttribute("data-pending-other"));
        pendingFiles[idx].otherDescription = el.value;
      });
    });
    const options = pendingFiles
      .map((entry, idx) => `<option value="${idx}">${escapeHtml(entry.file.name || `File ${idx + 1}`)}</option>`)
      .join("");
    if (oldSelect) oldSelect.innerHTML = `<option value="">Old evidence file…</option>${options}`;
    if (newSelect) newSelect.innerHTML = `<option value="">New evidence file…</option>${options}`;
  }

  container.querySelector("#stage-files")?.addEventListener("change", (e) => {
    const nextReq = (ticket.stageRequirements ?? []).find((r) => r.code === ticket.nextStageCode);
    const defaultCategory = nextReq?.categories?.[0] ?? "OTHER";
    for (const file of [...(e.target.files ?? [])]) {
      pendingFiles.push({ file, category: defaultCategory, otherDescription: "" });
    }
    e.target.value = "";
    renderPendingFiles();
  });

  function collectStagePayload(useLocalIds) {
    const nextReq = (ticket.stageRequirements ?? []).find((r) => r.code === ticket.nextStageCode);
    if (!nextReq) throw new Error("No work stage is available to complete.");
    const checklist = {};
    for (const item of nextReq.checklist) {
      const input = container.querySelector(`#stage-check-${item.key}`);
      if (!input?.checked) throw new Error(`Confirm checklist item: ${item.label}`);
      checklist[item.key] = true;
    }
    if (pendingFiles.length === 0) throw new Error("Select at least one evidence file for this stage.");
    for (const entry of pendingFiles) {
      if (entry.category === "OTHER" && !String(entry.otherDescription ?? "").trim()) {
        throw new Error("An explanation is required for OTHER evidence.");
      }
    }
    return {
      stageCode: nextReq.code,
      outcomeCode: nextReq.outcomeCode,
      checklist,
      note: container.querySelector("#stage-note")?.value.trim() || null
    };
  }

  function buildIdentityChange(localIds) {
    const field = container.querySelector("#identity-field")?.value ?? "";
    if (!field) return [];
    const oldValue = container.querySelector("#identity-old-value")?.value.trim() ?? "";
    const newValue = container.querySelector("#identity-new-value")?.value.trim() ?? "";
    const oldIdx = container.querySelector("#identity-old-file")?.value ?? "";
    const newIdx = container.querySelector("#identity-new-file")?.value ?? "";
    if (!oldValue || !newValue) throw new Error("Old and new identity values are required for an identity change.");
    if (oldValue === newValue) throw new Error("New identity value must differ from old identity value.");
    if (oldIdx === "" || newIdx === "") throw new Error("Select old and new identity evidence files.");
    if (oldIdx === newIdx) throw new Error("Old and new identity evidence must be separate files.");
    const oldEntry = pendingFiles[Number(oldIdx)];
    const newEntry = pendingFiles[Number(newIdx)];
    if (oldEntry.category !== "IDENTITY_OLD" || newEntry.category !== "IDENTITY_NEW") {
      throw new Error("Set the old photo category to IDENTITY_OLD and the new photo category to IDENTITY_NEW.");
    }
    return [
      {
        field,
        oldValue,
        newValue,
        oldEvidenceAttachmentId: localIds[Number(oldIdx)],
        newEvidenceAttachmentId: localIds[Number(newIdx)]
      }
    ];
  }

  async function submitStageOnline(e) {
    e?.preventDefault();
    hideFormError();
    try {
      if (navigator.onLine === false) {
        throw new Error("No connection. Use Save Offline to keep this stage locally, or reconnect and retry.");
      }
      const base = collectStagePayload(false);
      const prepare = await Promise.all(
        pendingFiles.map((entry) =>
          prepareLocalEvidenceItem(entry.file, {
            stageCode: base.stageCode,
            category: entry.category,
            otherDescription: entry.category === "OTHER" ? entry.otherDescription.trim() : null
          })
        )
      );
      const uploadedIds = [];
      for (const item of prepare) {
        uploadedIds.push(await uploadEvidenceOnline(api, ticket.ticketId, item));
      }
      base.evidenceAttachmentIds = uploadedIds;
      const identityChanges = buildIdentityChange(uploadedIds);
      if (identityChanges.length) base.identityChanges = identityChanges;
      await api.completeWorkStage(ticket.ticketId, ticket.version, base);
      pendingFiles = [];
      notify?.(`Stage ${base.stageCode} completed and verified by the server.`, "success");
      await reload?.();
    } catch (err) {
      showFormError(err.message ?? "Could not complete stage.");
    }
  }

  async function submitStageOffline() {
    hideFormError();
    try {
      const base = collectStagePayload(true);
      const localEvidenceItems = [];
      for (const entry of pendingFiles) {
        const item = await prepareLocalEvidenceItem(entry.file, {
          stageCode: base.stageCode,
          category: entry.category,
          otherDescription: entry.category === "OTHER" ? entry.otherDescription.trim() : null
        });
        localEvidenceItems.push(item);
      }
      const localIds = localEvidenceItems.map((item) => item.localEvidenceId);
      base.evidenceAttachmentIds = localIds;
      const identityChanges = buildIdentityChange(localIds);
      if (identityChanges.length) base.identityChanges = identityChanges;
      await withDb(async (db) => {
        const pendingCount = await countPendingOperationsForTicket(db, ownerUserId, ticket.ticketId);
        await enqueueOperation(db, {
          ownerUserId,
          operationId: newOperationId(),
          ticketId: ticket.ticketId,
          ticketRef: ticket.ticketRef,
          commandType: "COMPLETE_WORK_STAGE",
          expectedVersion: ticket.version + pendingCount,
          payload: base,
          evidenceItems: localEvidenceItems
        });
      });
      pendingFiles = [];
      notify?.("Saved locally (Waiting to Sync). Ticket is not updated on the server yet.", "info");
      renderPendingFiles();
      await reload?.();
    } catch (err) {
      const message =
        err.code === "OFFLINE_STORAGE_QUOTA_EXCEEDED"
          ? "Local storage is full. Free device space; unsynced evidence was not deleted. Reconnect and sync existing work first."
          : err.message ?? "Could not save offline.";
      showFormError(message);
    }
  }

  async function queueWorkflow(commandType, payload) {
    try {
      await withDb(async (db) => {
        const pendingCount = await countPendingOperationsForTicket(db, ownerUserId, ticket.ticketId);
        await enqueueOperation(db, {
          ownerUserId,
          operationId: newOperationId(),
          ticketId: ticket.ticketId,
          ticketRef: ticket.ticketRef,
          commandType,
          expectedVersion: ticket.version + pendingCount,
          payload,
          evidenceItems: []
        });
      });
      notify?.(`${COMMAND_LABELS[commandType]} saved locally (Waiting to Sync).`, "info");
      await reload?.();
    } catch (err) {
      showPanelError(err.message ?? "Could not queue offline workflow update.");
    }
  }

  bindDynamicButtons();

  const nextReq = (ticket.stageRequirements ?? []).find((r) => r.code === ticket.nextStageCode);
  if (nextReq) {
    container.querySelector("#stage-checklist").innerHTML = nextReq.checklist
      .map(
        (item) => `<label style="display:flex;gap:0.5rem;align-items:center;margin-bottom:0.35rem;">
          <input type="checkbox" id="stage-check-${escapeHtml(item.key)}" /> ${escapeHtml(item.label)}
        </label>`
      )
      .join("");
    const conn = container.querySelector("#stage-connectivity-note");
    if (conn) conn.textContent = navigator.onLine === false ? "Browser reports offline: use Save Offline." : "Online upload verifies each file then completes the stage on the server.";
    container.querySelector("#stage-evidence-form")?.addEventListener("submit", submitStageOnline);
    container.querySelector("#btn-stage-offline")?.addEventListener("click", submitStageOffline);
    renderPendingFiles();
  }

  container.querySelector("#btn-queue-pending")?.addEventListener("click", () => {
    const reasonCode = container.querySelector("#offline-pending-reason")?.value;
    if (!reasonCode) return showPanelError("Select a Pending reason.");
    queueWorkflow("SUBMIT_PENDING", { reasonCode });
  });

  container.querySelector("#btn-queue-completion")?.addEventListener("click", () => {
    const note = container.querySelector("#offline-completion-note")?.value.trim();
    const payload = {};
    if (note) payload.note = note;
    if (ticket.ticketKind === "REPORT") {
      const finalId = container.querySelector("#offline-final-pdf")?.value;
      if (!finalId) return showPanelError("Select the final PDF evidence before queueing completion.");
      payload.finalOutputAttachmentId = finalId;
    }
    queueWorkflow("SUBMIT_COMPLETION", payload);
  });

  window.addEventListener("pttpb:sync-updated", refreshLocalOperations, { once: false });
  return () => {
    for (const url of objectUrls) URL.revokeObjectURL(url);
    objectUrls = [];
  };
}
