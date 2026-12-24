import crypto from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";

const baseUrl = process.env.POC_BASE_URL?.replace(/\/$/, "");
const secret = process.env.POC_SECRET;
if (!baseUrl || !secret) {
  console.error("Set POC_BASE_URL and POC_SECRET in this local shell. Never commit POC_SECRET.");
  process.exit(2);
}

const startedAt = new Date().toISOString();
const summary = {
  poc: "POC-01",
  environment: "hosted Cloudflare D1 test database",
  startedAt,
  concurrency: 20,
  rounds: 100,
  experiments: {}
};
const uid = (prefix) => prefix + "-" + crypto.randomUUID();

async function post(path, body) {
  const response = await fetch(baseUrl + path, {
    method: "POST",
    headers: { "content-type": "application/json", "x-poc-secret": secret },
    body: JSON.stringify(body)
  });
  const responseText = await response.text();
  let data = {};
  try {
    data = responseText ? JSON.parse(responseText) : {};
  } catch {
    data = { rawResponse: responseText.slice(0, 1000) };
  }
  return {
    path,
    status: response.status,
    contentType: response.headers.get("content-type"),
    data
  };
}
async function get(path) {
  const response = await fetch(baseUrl + path);
  return { status: response.status, data: await response.json() };
}
async function mapLimit(items, limit, mapper) {
  const output = [];
  for (let i = 0; i < items.length; i += limit) {
    output.push(...await Promise.all(items.slice(i, i + limit).map(mapper)));
  }
  return output;
}
function assert(condition, message) {
  if (!condition) throw new Error(message);
}
async function seed(ticketCount) {
  const r = await post("/poc/seed/group", { ticketCount });
  assert(r.status === 201, "seed group failed: " + JSON.stringify(r));
  return r.data;
}
async function inspect(groupId) {
  const r = await post("/poc/inspect/group", { groupId });
  assert(r.status === 200, "inspect failed: " + JSON.stringify(r));
  return r.data;
}

try {
  // A — 20 simultaneous Group Batch Claim attempts × 100 rounds.
  let aWinners = 0;
  let aRejected = 0;
  for (let round = 0; round < 100; round++) {
    const fixture = await seed(4);
    const results = await Promise.all(Array.from({ length: 20 }, (_, i) =>
      post("/poc/group/claim", {
        groupId: fixture.groupId, claimId: uid("claim"), actorId: "claimant-" + i
      })
    ));
    const winners = results.filter(x => x.status === 201);
    const rejected = results.filter(x => x.status !== 201);
    assert(rejected.every(x => x.status === 409 && x.data.error === "CONFLICT"),
      "A unexpected non-conflict failure: " + JSON.stringify(rejected.slice(0, 2)));
    aWinners += winners.length;
    aRejected += rejected.length;
    assert(winners.length === 1, "A round " + round + " expected one winner, got " + winners.length);
    const state = await inspect(fixture.groupId);
    assert(state.claims.length === 1, "A duplicate active Group claim");
    assert(state.tickets.length === 4, "A ticket count changed unexpectedly");
    assert(state.claimTicketCount === 4, "A partial Group claim was recorded");
  }
  const blockedFixture = await seed(3);
  await post("/poc/seed/status", {
    ticketId: blockedFixture.tickets[1].ticket_id, status: "IN_PROGRESS"
  });
  const blockedClaim = await post("/poc/group/claim", {
    groupId: blockedFixture.groupId, claimId: uid("claim"), actorId: "blocked-claimant"
  });
  const blockedState = await inspect(blockedFixture.groupId);
  assert(blockedClaim.status === 409, "A ineligible Group was claimed");
  assert(blockedState.claims.length === 0 && blockedState.claimTicketCount === 0,
    "A ineligible Group left a partial claim");
  summary.experiments.A = {
    result: "PASS", rounds: 100, attempts: 2000, winners: aWinners,
    conflicts: aRejected, ineligibleGroupRejectedWithoutPartialClaim: true
  };

  // B — 20 simultaneous Start Work attempts × 100 rounds.
  let bWinners = 0;
  for (let round = 0; round < 100; round++) {
    const fixture = await seed(1);
    const ticketId = fixture.tickets[0].ticket_id;
    const claim = await post("/poc/group/claim", {
      groupId: fixture.groupId, claimId: uid("claim"), actorId: "batch-claimer"
    });
    assert(claim.status === 201, "B prerequisite Group claim failed");
    const results = await Promise.all(Array.from({ length: 20 }, (_, i) =>
      post("/poc/ticket/start", {
        ticketId, lockId: uid("lock"), actorId: "processor-" + i
      })
    ));
    const winners = results.filter(x => x.status === 201);
    const rejected = results.filter(x => x.status !== 201);
    assert(rejected.every(x => x.status === 409 && x.data.error === "CONFLICT"),
      "B unexpected non-conflict failure: " + JSON.stringify(rejected.slice(0, 2)));
    bWinners += winners.length;
    assert(winners.length === 1, "B round " + round + " expected one lock winner, got " + winners.length);
    const state = await inspect(fixture.groupId);
    assert(state.locks.length === 1, "B duplicate active Processor Lock");
    assert(state.tickets[0].status === "IN_PROGRESS", "B winning Ticket did not enter IN_PROGRESS");
  }
  summary.experiments.B = { result: "PASS", rounds: 100, attempts: 2000, winners: bWinners };

  // C — Same-type identity uniqueness and reuse after closure.
  const identityResults = [];
  for (const identityType of ["IMEI", "SN", "UNIT_ID", "GSM"]) {
    const value = identityType + "-REMOTE-POC-01-" + crypto.randomUUID();
    const originalIdentityId = uid("identity");
    const originalDeviceId = uid("gps");
    const first = await post("/poc/device/register", {
      identityId: originalIdentityId, deviceId: originalDeviceId,
      category: "GPS", identityType, value
    });
    assert(first.status === 201, "C initial registration failed for " + identityType);
    const duplicate = await post("/poc/device/register", {
      identityId: uid("identity"), deviceId: uid("dashcam"),
      category: "DASHCAM", identityType, value
    });
    assert(duplicate.status === 409, "C duplicate accepted for " + identityType);
    const closed = await post("/poc/device/close", {
      identityId: originalIdentityId, deviceId: originalDeviceId
    });
    assert(closed.status === 200, "C identity closure failed for " + identityType);
    const reused = await post("/poc/device/register", {
      identityId: uid("identity"), deviceId: uid("replacement"),
      category: "DASHCAM", identityType, value
    });
    assert(reused.status === 201, "C reuse after closure failed for " + identityType);
    identityResults.push({ identityType, duplicateRejected: true, reuseAfterClosure: true });
  }
  summary.experiments.C = { result: "PASS", identities: identityResults };

  // D — 2,000 Group refs and 10,000 Ticket refs, up to 50 in-flight requests.
  const groupIds = Array.from({ length: 2000 }, () => uid("group"));
  const groups = await mapLimit(groupIds, 50, groupId =>
    post("/poc/group/allocate", { groupId, firstTicketId: uid("ticket") })
  );
  assert(groups.every(x => x.status === 201), "D one or more Group reference allocations failed");
  const groupNumbers = groups.map(x => x.data.group.ticket_group_number);
  assert(new Set(groupNumbers).size === 2000, "D duplicate Group reference detected");

  const firstTickets = groups.map(x => ({ status: 201, data: x.data.ticket }));
  const extraTicketIds = Array.from({ length: 8000 }, () => uid("ticket"));
  const extraTickets = await mapLimit(extraTicketIds, 50, ticketId =>
    post("/poc/ticket/allocate", { ticketId, groupId: groupIds[0] })
  );
  const tickets = [...firstTickets, ...extraTickets];
  assert(tickets.every(x => x.status === 201), "D one or more Ticket reference allocations failed");
  const ticketNumbers = tickets.map(x => x.data.ticket_number);
  assert(new Set(ticketNumbers).size === 10000, "D duplicate Ticket reference detected");
  const sampleTicket = tickets[0].data;
  const resolution = await post("/poc/ticket/resolve-provisional", {
    ticketId: sampleTicket.ticket_id,
    provisionalInput: "Legacy Customer Input",
    customerId: "customer-resolved-1",
    locationId: "location-resolved-1"
  });
  assert(resolution.status === 200 && resolution.data.changes === 1,
    "D provisional reference resolution failed");
  const resolvedTicket = await post("/poc/inspect/ticket", { ticketId: sampleTicket.ticket_id });
  assert(resolvedTicket.data.ticket_number === sampleTicket.ticket_number,
    "D Ticket reference changed after provisional resolution");

  const beforeFailure = await post("/poc/inspect/sequences", {});
  const ticketSequenceBefore = beforeFailure.data.find(x => x.sequence_name === "TICKET").next_value;
  const failedAllocation = await post("/poc/ticket/allocate", {
    ticketId: uid("orphan-ticket"), groupId: "missing-group"
  });
  assert(failedAllocation.status === 409, "D invalid foreign key allocation unexpectedly succeeded");
  const afterFailure = await post("/poc/inspect/sequences", {});
  const ticketSequenceAfter = afterFailure.data.find(x => x.sequence_name === "TICKET").next_value;
  assert(ticketSequenceAfter === ticketSequenceBefore,
    "D failed Ticket allocation consumed a reference sequence");

  const groupSequenceBefore = (await post("/poc/inspect/sequences", {}))
    .data.find(x => x.sequence_name === "GROUP").next_value;
  const orphanGroupId = uid("orphan-group");
  const failedGroupCreate = await post("/poc/group/allocate", {
    groupId: orphanGroupId, firstTicketId: sampleTicket.ticket_id
  });
  assert(failedGroupCreate.status === 409,
    "D duplicate Ticket ID unexpectedly allowed a Group creation");
  const orphanGroup = await post("/poc/inspect/group", { groupId: orphanGroupId });
  const groupSequenceAfter = (await post("/poc/inspect/sequences", {}))
    .data.find(x => x.sequence_name === "GROUP").next_value;
  assert(orphanGroup.data.group === null,
    "D failed Group + first Ticket operation left an orphan Group");
  assert(groupSequenceAfter === groupSequenceBefore,
    "D failed Group + first Ticket operation consumed a Group reference");

  summary.experiments.D = {
    result: "PASS",
    groupReferences: 2000,
    uniqueGroupReferences: new Set(groupNumbers).size,
    ticketReferences: 10000,
    uniqueTicketReferences: new Set(ticketNumbers).size,
    provisionalResolutionKeepsReference: true,
    failedAllocationDoesNotConsumeSequence: true,
    failedGroupCreationLeavesNoOrphanOrConsumedReference: true,
    maxInFlightRequests: 50
  };

  // E — Batch rollback and completion/cancellation race.
  const fixture = await seed(3);
  const failure = await post("/poc/group/fail-atomic", { groupId: fixture.groupId });
  assert(failure.status === 409, "E failure injection did not fail as expected");
  let state = await inspect(fixture.groupId);
  assert(state.group.lifecycle_state === "ACTIVE", "E group changed despite injected batch failure");
  assert(state.tickets.every(x => x.status === "QUEUED"), "E ticket changed despite injected batch failure");

  await post("/poc/seed/status", { ticketId: fixture.tickets[0].ticket_id, status: "CLOSED" });
  await post("/poc/seed/status", { ticketId: fixture.tickets[1].ticket_id, status: "IN_PROGRESS" });
  const race = await Promise.all([
    post("/poc/group/cancel", { groupId: fixture.groupId }),
    post("/poc/ticket/complete", { ticketId: fixture.tickets[1].ticket_id })
  ]);
  assert(race.every(x => x.status === 200), "E cancellation/completion race returned an unexpected HTTP error");
  state = await inspect(fixture.groupId);
  const byId = new Map(state.tickets.map(x => [x.ticket_id, x.status]));
  assert(state.group.lifecycle_state === "CANCELLED", "E Group not cancelled");
  assert(byId.get(fixture.tickets[0].ticket_id) === "CLOSED", "E Closed Ticket was not preserved");
  assert(byId.get(fixture.tickets[2].ticket_id) === "CANCELLED", "E eligible Ticket was not cancelled");
  assert(["CLOSED", "CANCELLED"].includes(byId.get(fixture.tickets[1].ticket_id)), "E race Ticket has invalid final state");
  summary.experiments.E = {
    result: "PASS",
    injectedBatchFailureRolledBack: true,
    closedTicketPreserved: true,
    completionCancellationRace: byId.get(fixture.tickets[1].ticket_id)
  };

  summary.finishedAt = new Date().toISOString();
  summary.overall = "PASS";
  await mkdir("test-results", { recursive: true });
  await writeFile("test-results/remote-summary.json", JSON.stringify(summary, null, 2) + "\n");
  console.log(JSON.stringify(summary, null, 2));
} catch (error) {
  summary.finishedAt = new Date().toISOString();
  summary.overall = "FAIL";
  summary.failure = error.message;
  await mkdir("test-results", { recursive: true });
  await writeFile("test-results/remote-summary.json", JSON.stringify(summary, null, 2) + "\n");
  console.error(JSON.stringify(summary, null, 2));
  process.exitCode = 1;
}
