import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { validateVerificationAutomatic } from "../src/db/ticket-repository.js";
import {
  USERS,
  advanceToSubmitted,
  apiRequest,
  claim,
  commandBody,
  createOperationalTicket,
  createReportTicket,
  getTicket,
  runCommand,
  start,
  submitCompletion,
  submitPending,
  verify
} from "./ticket-helpers.js";

describe("Task 02 Ticket Lifecycle", () => {
  it("runs the full lifecycle: claim, start, pending, resume, completion, revision, rework, close", async () => {
    const created = await createOperationalTicket(USERS.tech1);
    const ticketId = created.ticketId;

    // Claim does not change status.
    const claimed = await claim(ticketId, USERS.tech1);
    expect(claimed.status).toBe(200);
    expect(claimed.data.entity.status).toBe("QUEUED");
    expect(claimed.data.entity.version).toBe(2);

    // Stale version rejected without overwriting state.
    const stale = await runCommand(ticketId, "start", {}, USERS.tech1, 1);
    expect(stale.status).toBe(409);
    expect(stale.data.errorCode).toBe("STALE_VERSION");
    expect(stale.data.preserveLocalPayload).toBe(true);

    // Only claim owner can start.
    const wrongStart = await runCommand(ticketId, "start", {}, USERS.tech2, 2);
    expect(wrongStart.status).toBe(403);
    expect(wrongStart.data.errorCode).toBe("CLAIM_NOT_OWNED");

    const started = await start(ticketId, USERS.tech1);
    expect(started.status).toBe(200);
    expect(started.data.entity.status).toBe("IN_PROGRESS");

    // Invalid Pending reason rejected; valid controlled reason accepted.
    const badPending = await submitPending(ticketId, USERS.tech1, "NOT_A_REAL_REASON");
    expect(badPending.status).toBe(400);
    expect(badPending.data.errorCode).toBe("VALIDATION_ERROR");
    const missingReason = await submitPending(ticketId, USERS.tech1, "");
    expect(missingReason.status).toBe(400);
    expect(missingReason.data.errorCode).toBe("REASON_REQUIRED");

    const pending = await submitPending(ticketId, USERS.tech1, "RAINING");
    expect(pending.status).toBe(200);
    expect(pending.data.entity.status).toBe("PENDING");
    let detail = await getTicket(ticketId);
    expect(detail.pendingReasonCode).toBe("RAINING");
    expect(detail.pendingReasonLabel).toBe("Raining");
    expect(detail.activeClaim).toBeNull();
    expect(detail.activeExecution).toBeNull();
    expect(detail.executions.length).toBe(1);
    expect(detail.executions[0].endedAt).toBeTruthy();
    expect(detail.executions[0].endReasonCode).toBe("SUBMITTED_PENDING");
    expect(detail.claims.length).toBe(1);
    expect(detail.claims[0].state).toBe("RELEASED");

    // Pending requires a new claim and start.
    const startUnclaimed = await runCommand(ticketId, "start", {}, USERS.tech2, detail.version);
    expect(startUnclaimed.status).toBe(409);
    expect(startUnclaimed.data.errorCode).toBe("CLAIM_MISSING");

    const reclaim = await claim(ticketId, USERS.tech2);
    expect(reclaim.status).toBe(200);
    expect(reclaim.data.entity.status).toBe("PENDING");
    const restart = await start(ticketId, USERS.tech2);
    expect(restart.status).toBe(200);
    expect(restart.data.entity.status).toBe("IN_PROGRESS");
    detail = await getTicket(ticketId);
    expect(detail.pendingReasonCode).toBeNull();

    // Completion requires evidence.
    const noEvidence = await submitCompletion(ticketId, USERS.tech2, { evidenceRefs: [] });
    expect(noEvidence.status).toBe(400);
    expect(noEvidence.data.errorCode).toBe("EVIDENCE_INCOMPLETE");

    const completion = await submitCompletion(ticketId, USERS.tech2, {
      evidenceRefs: ["photo-prepare.jpg", "photo-handover.jpg"],
      note: "Synthetic completion"
    });
    expect(completion.status).toBe(200);
    expect(completion.data.entity.status).toBe("AWAITING_VERIFICATION");
    detail = await getTicket(ticketId);
    expect(detail.submittedBy).toBe(USERS.tech2.userId);
    expect(detail.submittedAt).toBeTruthy();
    expect(detail.latestSubmission.evidenceRefs).toEqual(["photo-prepare.jpg", "photo-handover.jpg"]);

    // Awaiting verification ticket is not editable through execution actions.
    const pendingAfterSubmit = await submitPending(ticketId, USERS.tech2, "RAINING");
    expect(pendingAfterSubmit.status).toBe(409);
    expect(pendingAfterSubmit.data.errorCode).toBe("INVALID_STATE_TRANSITION");

    // Only selected Supervisor can verify.
    const wrongVerifier = await verify(ticketId, USERS.supervisor2, "APPROVE");
    expect(wrongVerifier.status).toBe(403);
    expect(wrongVerifier.data.errorCode).toBe("VERIFIER_FORBIDDEN");

    // Return requires a controlled revision reason.
    const missingRevisionReason = await verify(ticketId, USERS.supervisor1, "RETURN");
    expect(missingRevisionReason.status).toBe(400);
    expect(missingRevisionReason.data.errorCode).toBe("REASON_REQUIRED");
    const badRevisionReason = await verify(ticketId, USERS.supervisor1, "RETURN", "WRONG_COLOR");
    expect(badRevisionReason.status).toBe(400);

    const returned = await verify(ticketId, USERS.supervisor1, "RETURN", "WRONG_SETTING");
    expect(returned.status).toBe(200);
    expect(returned.data.entity.status).toBe("REVISION");
    detail = await getTicket(ticketId);
    expect(detail.revisionReasonCode).toBe("WRONG_SETTING");
    expect(detail.revisionReasonLabel).toBe("Wrong Setting");
    // Prior submission is preserved.
    expect(detail.submissions.length).toBe(1);

    // Revision requires new claim + start, and new completion appends evidence.
    const revClaim = await claim(ticketId, USERS.tech1);
    expect(revClaim.status).toBe(200);
    expect(revClaim.data.entity.status).toBe("REVISION");
    const revStart = await start(ticketId, USERS.tech1);
    expect(revStart.status).toBe(200);
    const revCompletion = await submitCompletion(ticketId, USERS.tech1, {
      evidenceRefs: ["corrected-setting.jpg"]
    });
    expect(revCompletion.status).toBe(200);
    detail = await getTicket(ticketId);
    expect(detail.submissions.length).toBe(2);
    expect(detail.revisionReasonCode).toBeNull();

    const approved = await verify(ticketId, USERS.supervisor1, "APPROVE");
    expect(approved.status).toBe(200);
    expect(approved.data.entity.status).toBe("CLOSED");
    detail = await getTicket(ticketId);
    expect(detail.closedAt).toBeTruthy();
    expect(detail.closedBy).toBe(USERS.supervisor1.userId);
    expect(detail.verifiedBy).toBe(USERS.supervisor1.userId);

    // Closed tickets are terminal/read-only.
    for (const action of [
      () => claim(ticketId, USERS.tech1),
      () => start(ticketId, USERS.tech1),
      () => submitPending(ticketId, USERS.tech1, "RAINING"),
      () => submitCompletion(ticketId, USERS.tech1),
      () => verify(ticketId, USERS.supervisor1, "APPROVE")
    ]) {
      const res = await action();
      expect([403, 409]).toContain(res.status);
    }
    const cancelClosed = await runCommand(
      ticketId,
      "cancel",
      { reason: "Should fail" },
      USERS.superuser,
      (await getTicket(ticketId)).version
    );
    expect(cancelClosed.status).toBe(409);
    expect(cancelClosed.data.errorCode).toBe("INVALID_STATE_TRANSITION");

    const eventTypes = detail.events.map((e) => e.eventType);
    expect(eventTypes).toContain("TICKET_CREATED");
    expect(eventTypes).toContain("TICKET_CLAIMED");
    expect(eventTypes).toContain("WORK_STARTED");
    expect(eventTypes).toContain("SUBMITTED_PENDING");
    expect(eventTypes).toContain("SUBMITTED_FOR_VERIFICATION");
    expect(eventTypes).toContain("RETURNED_FOR_REVISION");
    expect(eventTypes).toContain("VERIFIED_CLOSED");
  });

  it("enforces Report Ticket completion final PDF output and allows no Vehicle/Location", async () => {
    const created = await createReportTicket(USERS.tech1);
    const ticketId = created.ticketId;
    expect((await claim(ticketId, USERS.tech1)).status).toBe(200);
    expect((await start(ticketId, USERS.tech1)).status).toBe(200);

    const noOutput = await submitCompletion(ticketId, USERS.tech1, { evidenceRefs: ["source-1"] });
    expect(noOutput.status).toBe(400);
    expect(noOutput.data.errorCode).toBe("EVIDENCE_INCOMPLETE");
    expect(noOutput.data.fieldErrors.finalOutputRef).toBeTruthy();

    const notPdf = await submitCompletion(ticketId, USERS.tech1, {
      evidenceRefs: ["source-1"],
      finalOutputRef: "report.docx"
    });
    expect(notPdf.status).toBe(400);
    expect(notPdf.data.errorCode).toBe("EVIDENCE_INCOMPLETE");

    const ok = await submitCompletion(ticketId, USERS.tech1, {
      evidenceRefs: ["source-1", "source-2"],
      finalOutputRef: "daily-report-2026-12-24.pdf",
      note: "Final PDF ready"
    });
    expect(ok.status).toBe(200);
    expect(ok.data.entity.status).toBe("AWAITING_VERIFICATION");

    const closed = await verify(ticketId, USERS.supervisor1, "APPROVE");
    expect(closed.status).toBe(200);
    expect(closed.data.entity.status).toBe("CLOSED");
  });

  it("handles claim conflicts under concurrency, duplicate commands and unauthorized release", async () => {
    const created = await createOperationalTicket(USERS.tech1);
    const ticketId = created.ticketId;

    // Concurrent claims: exactly one succeeds.
    const [a, b] = await Promise.all([
      runCommand(ticketId, "claim", {}, USERS.tech1, 1),
      runCommand(ticketId, "claim", {}, USERS.tech2, 1)
    ]);
    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([200, 409]);
    const winner = a.status === 200 ? USERS.tech1 : USERS.tech2;
    const loser = winner.userId === USERS.tech1.userId ? USERS.tech2 : USERS.tech1;

    const detail = await getTicket(ticketId);
    expect(detail.activeClaim.assignedTo).toBe(winner.userId);
    expect(detail.claims.length).toBe(1);
    expect(detail.version).toBe(2);

    const again = await claim(ticketId, loser);
    expect(again.status).toBe(409);
    expect(again.data.errorCode).toBe("ALREADY_CLAIMED");

    // Non-owner technician cannot release another user's claim.
    const unauthorizedRelease = await runCommand(
      ticketId,
      "release",
      { reasonCode: "NOT_OWNER" },
      loser,
      detail.version
    );
    expect(unauthorizedRelease.status).toBe(403);
    expect(unauthorizedRelease.data.errorCode).toBe("CLAIM_NOT_OWNED");

    // Supervisor release requires a reason.
    const supervisorNoReason = await runCommand(
      ticketId,
      "release",
      {},
      USERS.supervisor1,
      detail.version
    );
    expect(supervisorNoReason.status).toBe(400);
    expect(supervisorNoReason.data.errorCode).toBe("REASON_REQUIRED");

    const supervisorRelease = await runCommand(
      ticketId,
      "release",
      { reasonCode: "RESCHEDULE_BY_SUPERVISOR" },
      USERS.supervisor1,
      detail.version
    );
    expect(supervisorRelease.status).toBe(200);
    expect(supervisorRelease.data.entity.status).toBe("QUEUED");
    const afterRelease = await getTicket(ticketId);
    expect(afterRelease.activeClaim).toBeNull();
    expect(afterRelease.claims[0].state).toBe("RELEASED");
    expect(afterRelease.claims[0].endReasonCode).toBe("RESCHEDULE_BY_SUPERVISOR");

    // Owner can release own unstarted claim without reason.
    const ownClaim = await claim(ticketId, USERS.tech2);
    expect(ownClaim.status).toBe(200);
    const selfRelease = await runCommand(ticketId, "release", {}, USERS.tech2, ownClaim.data.entity.version);
    expect(selfRelease.status).toBe(200);
    expect((await getTicket(ticketId)).activeClaim).toBeNull();

    // Duplicate command replay returns original result and writes no duplicate claim.
    const commandId = crypto.randomUUID();
    const v = (await getTicket(ticketId)).version;
    const firstClaim = await apiRequest(`/api/v1/tickets/${ticketId}/claim`, {
      method: "POST",
      actor: USERS.tech1,
      body: { commandId, schemaVersion: 1, expectedVersion: v, payload: {} }
    });
    expect(firstClaim.status).toBe(200);
    const replay = await apiRequest(`/api/v1/tickets/${ticketId}/claim`, {
      method: "POST",
      actor: USERS.tech1,
      body: { commandId, schemaVersion: 1, expectedVersion: v, payload: {} }
    });
    expect(replay.status).toBe(200);
    expect(replay.data).toEqual(firstClaim.data);
    const finalDetail = await getTicket(ticketId);
    expect(finalDetail.claims.filter((c) => c.state === "ACTIVE").length).toBe(1);
    const replayEvents = finalDetail.events.filter((e) => e.commandId === commandId);
    expect(replayEvents.length).toBe(1);

    const reused = await apiRequest(`/api/v1/tickets/${ticketId}/claim`, {
      method: "POST",
      actor: USERS.tech1,
      body: { commandId, schemaVersion: 1, expectedVersion: v, payload: { extra: true } }
    });
    expect(reused.status).toBe(409);
    expect(reused.data.errorCode).toBe("IDEMPOTENCY_KEY_REUSED");

    // Release is blocked once execution is active.
    const started = await start(ticketId, USERS.tech1);
    expect(started.status).toBe(200);
    const releaseActive = await runCommand(
      ticketId,
      "release",
      { reasonCode: "STOP" },
      USERS.superuser,
      started.data.entity.version
    );
    expect(releaseActive.status).toBe(409);
    expect(releaseActive.data.errorCode).toBe("EXECUTION_ACTIVE");
  });

  it("rejects non-Superuser cancellation, accepts cancellation request, and preserves CANCELLED history", async () => {
    const created = await createOperationalTicket(USERS.tech1);
    const ticketId = created.ticketId;
    await claim(ticketId, USERS.tech1);
    await start(ticketId, USERS.tech1);
    let detail = await getTicket(ticketId);

    const techCancel = await runCommand(ticketId, "cancel", { reason: "Try cancel" }, USERS.tech1, detail.version);
    expect(techCancel.status).toBe(403);
    expect(techCancel.data.errorCode).toBe("FORBIDDEN");

    const supervisorCancel = await runCommand(
      ticketId,
      "cancel",
      { reason: "Try cancel" },
      USERS.supervisor1,
      detail.version
    );
    expect(supervisorCancel.status).toBe(403);

    const request = await runCommand(
      ticketId,
      "cancel-request",
      { reason: "Customer asked to stop" },
      USERS.tech1,
      detail.version
    );
    expect(request.status).toBe(200);
    expect(request.data.entity.status).toBe("IN_PROGRESS");
    detail = await getTicket(ticketId);
    expect(detail.events.map((e) => e.eventType)).toContain("CANCELLATION_REQUESTED");

    const noReason = await runCommand(ticketId, "cancel", {}, USERS.superuser, detail.version);
    expect(noReason.status).toBe(400);
    expect(noReason.data.errorCode).toBe("REASON_REQUIRED");

    const cancelled = await runCommand(
      ticketId,
      "cancel",
      { reason: "Approved cancellation" },
      USERS.superuser,
      detail.version
    );
    expect(cancelled.status).toBe(200);
    expect(cancelled.data.entity.status).toBe("CANCELLED");
    detail = await getTicket(ticketId);
    expect(detail.cancelledAt).toBeTruthy();
    expect(detail.cancelledBy).toBe(USERS.superuser.userId);
    expect(detail.cancellationReason).toBe("Approved cancellation");
    expect(detail.activeClaim).toBeNull();
    expect(detail.activeExecution).toBeNull();
    expect(detail.executions[0].endReasonCode).toBe("TICKET_CANCELLED");
    expect(detail.claims[0].state).toBe("RELEASED");
    expect(detail.claims[0].endReasonCode).toBe("TICKET_CANCELLED");

    // Cancelled ticket is terminal, not in queue, visible in history.
    const reCancel = await runCommand(
      ticketId,
      "cancel",
      { reason: "Again" },
      USERS.superuser,
      detail.version
    );
    expect(reCancel.status).toBe(409);
    expect(reCancel.data.errorCode).toBe("INVALID_STATE_TRANSITION");
    const claimCancelled = await claim(ticketId, USERS.tech1);
    expect(claimCancelled.status).toBe(409);

    const queue = await apiRequest("/api/v1/tickets", { actor: USERS.superuser });
    expect(queue.data.items.some((t) => t.ticketId === ticketId)).toBe(false);

    const history = await apiRequest(`/api/v1/tickets/history?status=CANCELLED&q=${created.entity.ticketRef}`, {
      actor: USERS.superuser
    });
    expect(history.status).toBe(200);
    expect(history.data.items.some((t) => t.ticketId === ticketId && t.status === "CANCELLED")).toBe(true);
  });

  it("blocks verification when automatic validation fails", async () => {
    const created = await createOperationalTicket(USERS.tech1);
    const ticketId = created.ticketId;

    // Simulate a corrupted row that claims to await verification without a submission.
    await env.DB.prepare(
      `UPDATE tickets
       SET status = 'AWAITING_VERIFICATION', submitted_at = ?, submitted_by = ?
       WHERE ticket_id = ?`
    )
      .bind(Date.now(), USERS.tech1.userId, ticketId)
      .run();

    const res = await verify(ticketId, USERS.supervisor1, "APPROVE");
    expect(res.status).toBe(409);
    expect(res.data.errorCode).toBe("AUTOMATIC_VALIDATION_FAILED");

    // Direct unit checks for independence and evidence rules.
    const baseTicket = { status: "AWAITING_VERIFICATION", created_by: "creator", submitted_by: "executor", ticket_kind: "REPORT" };
    const failures = validateVerificationAutomatic({
      ticket: baseTicket,
      latestSubmission: { evidence_refs_json: "[]", final_output_ref: null },
      activeClaim: null,
      activeExecution: null,
      latestExecution: { technician_id: "creator" },
      actor: { userId: "creator" }
    });
    expect(failures.length).toBeGreaterThanOrEqual(3);
    expect(failures.join(" ")).toMatch(/creator/i);
    expect(failures.join(" ")).toMatch(/PDF/i);
  });

  it("handles duplicate completion submission and stale version safely", async () => {
    const ticketId = await advanceToSubmitted(USERS.tech1);
    const detail = await getTicket(ticketId);
    const versionBefore = detail.version;

    const again = await runCommand(
      ticketId,
      "completion",
      { evidenceRefs: ["another.jpg"] },
      USERS.tech1,
      versionBefore - 1
    );
    expect(again.status).toBe(409);
    expect(again.data.errorCode).toBe("STALE_VERSION");

    const repeatCompletion = await runCommand(
      ticketId,
      "completion",
      { evidenceRefs: ["another.jpg"] },
      USERS.tech1,
      versionBefore
    );
    expect(repeatCompletion.status).toBe(409);
    expect(repeatCompletion.data.errorCode).toBe("INVALID_STATE_TRANSITION");

    // No duplicate submission rows.
    const finalDetail = await getTicket(ticketId);
    expect(finalDetail.submissions.length).toBe(1);
    expect(finalDetail.activeClaim).toBeNull();
    expect(finalDetail.activeExecution).toBeNull();
  });
});
