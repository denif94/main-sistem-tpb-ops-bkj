import { escapeHtml, formatWita } from "../validation.js";
import {
  SYNC_STATES,
  UPLOAD_STATES,
  listEvidenceForOwner,
  listOperationsForOwner,
  openOfflineDatabase,
  reconcileOperation,
  requeueAuthReviewOperation,
  updateOperation
} from "../offline-store.js";
import { synchronizeQueue } from "../sync-engine.js";

const STATE_LABELS = {
  WAITING_TO_SYNC: "Waiting to Sync",
  SYNCING: "Syncing",
  SYNCED: "Synced",
  FAILED: "Failed",
  REQUIRES_REVIEW: "Requires Review"
};

const STATE_CLASSES = {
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

function renderSyncHtml({ operations, evidence }) {
  const byOp = new Map();
  for (const ev of evidence) {
    if (!byOp.has(ev.operationId)) byOp.set(ev.operationId, []);
    byOp.get(ev.operationId).push(ev);
  }
  const counts = {
    waiting: operations.filter((o) => o.syncState === SYNC_STATES.WAITING).length,
    syncing: operations.filter((o) => o.syncState === SYNC_STATES.SYNCING).length,
    synced: operations.filter((o) => o.syncState === SYNC_STATES.SYNCED).length,
    failed: operations.filter((o) => o.syncState === SYNC_STATES.FAILED).length,
    review: operations.filter((o) => o.syncState === SYNC_STATES.REVIEW).length
  };
  const list = operations.length
    ? [...operations]
        .sort((a, b) => b.createdAt - a.createdAt)
        .map((op) => {
          const files = byOp.get(op.operationId) ?? [];
          const canRetry = op.syncState === SYNC_STATES.FAILED;
          const canRequeue =
            op.syncState === SYNC_STATES.REVIEW &&
            (op.lastError?.code === "STALE_VERSION" || op.lastError?.code === "TICKET_NOT_ACTIONABLE");
          const canRetryAfterSignIn =
            op.syncState === SYNC_STATES.REVIEW &&
            (op.lastError?.code === "UNAUTHENTICATED" || op.lastError?.httpStatus === 401);
          return `
          <article class="submission-card" data-sync-operation="${escapeHtml(op.operationId)}">
            <div class="item-card-head">
              <div>
                <strong>${escapeHtml(COMMAND_LABELS[op.commandType] ?? op.commandType)}${op.payload?.stageCode ? ` — ${escapeHtml(op.payload.stageCode)}` : ""}</strong>
                <div class="field-help">Ticket <a href="#/tickets/${encodeURIComponent(op.ticketId)}">${escapeHtml(op.ticketRef ?? op.ticketId)}</a> · Operation ID <span class="code-chip">${escapeHtml(op.operationId)}</span></div>
                <div class="field-help">Created ${escapeHtml(formatWita(op.createdAt))}${op.syncedAt ? ` · Synced ${escapeHtml(formatWita(op.syncedAt))}` : ""} · Expected v${Number(op.expectedVersion)} · Attempts ${Number(op.attempts ?? 0)}${op.nextRetryAt ? ` · Next auto retry ${escapeHtml(formatWita(op.nextRetryAt))}` : ""}</div>
              </div>
              <span class="badge ${STATE_CLASSES[op.syncState] ?? "badge-inactive"}">${escapeHtml(STATE_LABELS[op.syncState] ?? op.syncState)}</span>
            </div>
            ${
              files.length
                ? `<div class="field-help">${files
                    .map(
                      (ev) =>
                        `<div>${escapeHtml(ev.workflowStage)} · ${escapeHtml(ev.category)} · ${escapeHtml(ev.fileName ?? ev.mediaType)} · ${escapeHtml(
                          ev.commandAccepted
                            ? "Workflow accepted by server"
                            : ev.uploadState === UPLOAD_STATES.UPLOADED_VERIFIED
                              ? "Uploaded & verified by server (workflow not yet accepted)"
                              : "Saved locally only"
                        )}</div>`
                    )
                    .join("")}</div>`
                : ""
            }
            ${
              op.lastError?.message
                ? `<div class="error-banner" role="alert"><strong>${escapeHtml(op.lastError.code ?? "Sync issue")}:</strong> ${escapeHtml(op.lastError.message)}</div>`
                : ""
            }
            ${
              op.conflict?.version
                ? `<div class="info-note">Server canonical state: v${Number(op.conflict.version)}, status ${escapeHtml(op.conflict.status ?? "—")}. Local evidence is preserved. Reload the Ticket to review newer server data; do not overwrite it automatically.</div>`
                : ""
            }
            ${
              op.syncState === SYNC_STATES.REVIEW
                ? `<div class="field-help">Resolution path: open the Ticket to review the latest server state. If the Ticket is still IN_PROGRESS and the conflict is only a stale version, use “Requeue with Fresh Version”. Otherwise keep the local evidence for manual follow-up; the app will not overwrite newer server data.</div>`
                : ""
            }
            ${
              op.serverResult
                ? `<div class="info-note">Server accepted at v${op.serverResult.version ?? "—"} (${escapeHtml(op.serverResult.status ?? "")}). Local evidence remains stored on this device.</div>`
                : ""
            }
            <div class="ticket-actions">
              ${canRetry ? `<button type="button" class="btn btn-primary btn-sm" data-sync-retry="${escapeHtml(op.operationId)}">Retry Now</button>` : ""}
              ${canRequeue ? `<button type="button" class="btn btn-primary btn-sm" data-sync-requeue="${escapeHtml(op.operationId)}">Requeue with Fresh Version</button>` : ""}
              ${canRetryAfterSignIn ? `<button type="button" class="btn btn-primary btn-sm" data-sync-auth-retry="${escapeHtml(op.operationId)}">Retry After Sign-In</button>` : ""}
              <a class="btn btn-secondary btn-sm" href="#/tickets/${encodeURIComponent(op.ticketId)}">Open Ticket</a>
            </div>
          </article>`;
        })
        .join("")
    : `<div class="state-card"><p>No offline operations are stored for this account on this device.</p></div>`;

  return `
    <div class="page-header">
      <div>
        <h1 class="page-title">Offline Sync Queue</h1>
        <p class="page-subtitle">Evidence stays on this device until the server verifies the upload and accepts the workflow operation.</p>
      </div>
      <div class="header-actions">
        <button type="button" class="btn btn-primary" id="btn-sync-all">Sync Now</button>
      </div>
    </div>
    <div class="info-note" id="sync-connectivity">${navigator.onLine === false ? "Browser reports offline. Saved operations will retry automatically when connectivity returns." : "Browser reports online. Temporary failures retry automatically with backoff."}</div>
    <section class="card">
      <h2 class="card-title" style="margin-bottom:0.75rem;">Summary</h2>
      <div class="detail-grid">
        <div class="detail-item"><span class="detail-label">Waiting to Sync</span><span class="detail-value">${counts.waiting}</span></div>
        <div class="detail-item"><span class="detail-label">Syncing</span><span class="detail-value">${counts.syncing}</span></div>
        <div class="detail-item"><span class="detail-label">Synced</span><span class="detail-value">${counts.synced}</span></div>
        <div class="detail-item"><span class="detail-label">Failed</span><span class="detail-value">${counts.failed}</span></div>
        <div class="detail-item"><span class="detail-label">Requires Review</span><span class="detail-value">${counts.review}</span></div>
      </div>
      <div class="error-banner hidden" id="sync-page-error" role="alert"></div>
      <div id="sync-operation-list">${list}</div>
    </section>
  `;
}

export function mountSyncView({ container, api, ownerUserId, notify }) {
  const dbPromise = openOfflineDatabase();

  async function render() {
    try {
      if (!ownerUserId) {
        container.innerHTML = `<div class="state-card"><p>Sign in to view your local offline queue.</p></div>`;
        return;
      }
      const db = await dbPromise;
      const operations = await listOperationsForOwner(db, ownerUserId);
      const evidence = await listEvidenceForOwner(db, ownerUserId);
      container.innerHTML = renderSyncHtml({ operations, evidence });
      bind();
    } catch (err) {
      container.innerHTML = `<div class="error-banner" role="alert"><strong>Offline storage error:</strong> ${escapeHtml(
        err.message ?? "Could not read local storage."
      )}</div>`;
    }
  }

  function showError(message) {
    const el = container.querySelector("#sync-page-error");
    if (!el) {
      notify?.(message, "error");
      return;
    }
    el.textContent = message;
    el.classList.remove("hidden");
  }

  async function syncNow() {
    try {
      const db = await dbPromise;
      const summary = await synchronizeQueue({ db, api, ownerUserId, online: navigator.onLine !== false });
      if (summary.offline) {
        showError("No connection. Saved work remains on this device.");
      } else {
        notify?.(
          `Sync finished: ${summary.accepted} accepted, ${summary.needsReview} need review, ${summary.failed} failed.`,
          summary.failed || summary.needsReview ? "info" : "success"
        );
      }
      window.dispatchEvent(new CustomEvent("pttpb:sync-updated"));
      await render();
    } catch (err) {
      showError(err.message ?? "Synchronization failed.");
    }
  }

  function bind() {
    container.querySelector("#btn-sync-all")?.addEventListener("click", syncNow);
    container.querySelectorAll("[data-sync-retry]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        try {
          const db = await dbPromise;
          await updateOperation(db, btn.getAttribute("data-sync-retry"), { nextRetryAt: null, updatedAt: Date.now() });
          await syncNow();
        } catch (err) {
          showError(err.message ?? "Could not retry.");
        }
      });
    });
    container.querySelectorAll("[data-sync-auth-retry]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        try {
          const db = await dbPromise;
          await requeueAuthReviewOperation(db, btn.getAttribute("data-sync-auth-retry"), { now: Date.now() });
          notify?.("Operation requeued with the same ID. Sign in again if prompted, then sync.", "info");
          await syncNow();
        } catch (err) {
          showError(err.message ?? "Could not requeue operation after sign-in.");
        }
      });
    });
    container.querySelectorAll("[data-sync-requeue]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        try {
          const opId = btn.getAttribute("data-sync-requeue");
          const db = await dbPromise;
          const ops = await listOperationsForOwner(db, ownerUserId);
          const op = ops.find((o) => o.operationId === opId);
          if (!op) throw new Error("Local operation not found.");
          const fresh = await api.getTicket(op.ticketId);
          const freshTicket = fresh.data;
          if (freshTicket.status !== "IN_PROGRESS") {
            showError(
              `Ticket ${freshTicket.ticketRef ?? op.ticketId} is now ${freshTicket.status} at v${freshTicket.version}. Local evidence is preserved; the queued stage cannot be applied in this state.`
            );
            return;
          }
          await reconcileOperation(db, opId, {
            newOperationId: crypto.randomUUID(),
            expectedVersion: freshTicket.version,
            now: Date.now()
          });
          notify?.("Conflict operation requeued with fresh server version. Evidence preserved.", "info");
          await syncNow();
        } catch (err) {
          showError(err.message ?? "Could not requeue operation.");
        }
      });
    });
  }

  const refreshHandler = () => render();
  window.addEventListener("pttpb:sync-updated", refreshHandler);
  window.addEventListener("online", refreshHandler);
  window.addEventListener("offline", refreshHandler);
  render();
}
