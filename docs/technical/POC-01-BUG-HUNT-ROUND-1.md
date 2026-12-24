> **EXPERIMENTAL TEST EVIDENCE — NOT A PRODUCTION READINESS CERTIFICATE.** This report applies only to the exact POC version, test data, environment and test scope recorded below. Do not infer hosted-provider, production, Android-device, capacity, security or operational readiness. For current verified CI results and remaining gates, use `docs/testing/TEST-EVIDENCE-REGISTER-v1.0.md` and `AI-START-HERE.md`.

# POC-01 Bug Hunt — Round 1

**Branch:** `poc/poc-01-bug-hunt-hardening`  
**Scope:** isolated POC-01 source and synthetic test schema only  
**Mode:** source audit, fault-injection test authoring, and isolated SQLite transaction reproduction  
**Hosted D1:** not run  
**Production / KKH:** untouched

## 1. Findings and changes

### BH-01 — Group Claim could commit without a complete set of ticket links

**Risk:** `claimGroup()` originally performed the Group Claim INSERT and Group Claim Ticket INSERT in one D1 batch, then checked `meta.changes` after the batch. A zero-row or partial second INSERT is not a SQL error, so the batch can commit the first INSERT before the JavaScript check throws.

**Change:** added an invariant statement inside the same batch. It compares the number of linked tickets for the new claim with the number of tickets in the Group. If they differ, it attempts a row with a NULL `ticket_id`; the schema's NOT NULL constraint aborts the batch and D1 rolls back all statements.

**Regression test:** G injects a trigger that changes one ticket's status between the claim and link statements. The second statement links only the remaining ticket; the guard must roll back the claim, relationship, and trigger side effect.

### BH-02 — Start Work could commit a Processor Lock without changing Ticket status

**Risk:** `startWork()` originally inserted a lock and updated the Ticket in one batch, then checked both change counts after commit. If the Ticket update affected zero rows, the lock could remain active.

**Change:** added an in-batch invariant statement. If the matching active lock does not correspond to a Ticket in `IN_PROGRESS`, a NULL `ticket_id` insert violates the schema constraint and rolls back the batch.

**Regression test:** H injects a trigger that changes the Ticket status after lock insertion. The guard must roll back the lock and restore the original Ticket status.

### BH-03 — Group could be committed without its first Ticket

**Risk:** `createGroupWithFirstTicket()` originally created the Group and first Ticket in separate batch statements. A zero-row first-Ticket INSERT could leave an orphan Group; the later SELECT check would throw only after commit.

**Change:** added an in-batch guard that attempts a Ticket row with a NULL `ticket_group_id` if the requested first Ticket does not exist. The schema's NOT NULL constraint forces rollback.

**Regression test:** J injects a trigger that removes the TICKET sequence row after Group insertion, causing the first-Ticket INSERT to affect zero rows. The Group, sequence update, and trigger side effect must all roll back.

### BH-04 — Invalid identity values could be normalized into literal strings

**Risk:** `String(null)` and `String(undefined)` produce non-empty strings, so the prior check did not reject missing identity values.

**Change:** require valid non-empty IDs, an allowed device category and identity type, and a string identity value before trimming and uppercasing. Validation failures carry an `INVALID_INPUT` code and map to HTTP 400.

**Regression tests:** I rejects null, missing, and whitespace-only identity values and asserts no Device or identity row was written. K verifies the HTTP 400 response.

### BH-05 — Consistent HTTP status for invariant and input errors

**Risk:** the deliberate NOT NULL guard failure was not included in the Worker constraint-conflict classifier and would have surfaced as HTTP 500. Invalid identity values also defaulted to HTTP 500.

**Change:** map NOT NULL constraint failures to HTTP 409 and explicit `INVALID_INPUT` errors to HTTP 400.

**Regression test:** L verifies an injected partial Group Claim returns HTTP 409 and leaves no claim row.

### BH-06 — Redundant allocation reads

**Risk:** `createGroupWithFirstTicket()` performed two additional SELECTs after its INSERT batch to retrieve the newly created Group and Ticket.

**Change:** added `RETURNING` to both INSERT statements and reuse their result rows. This removes two SQL read round trips per successful Group creation. Must still be verified against the Cloudflare D1 runtime.

### BH-07 — Prevent allocation into an existing Group when Group sequence is missing

**Risk:** if the Group sequence row is missing but the caller reuses an existing `groupId`, the Group INSERT can affect zero rows while the Ticket INSERT could still find that existing Group and add a Ticket to it.

**Change:** the first-Ticket INSERT now also requires the Group sequence row to exist. If Group creation cannot run, the Ticket INSERT cannot target a pre-existing Group.

**Regression test:** M removes the Group sequence row, attempts allocation with an existing Group ID, and asserts that no additional Ticket is created.

## 2. Verification evidence

- The actual POC-01 migration schema was inspected. `tickets.ticket_group_id`, `group_claim_tickets.ticket_id`, and `processor_locks.ticket_id` are NOT NULL.
- Isolated SQLite transaction reproductions were executed for BH-01, BH-02, and BH-03 using the same schema constraints and equivalent SQL sequence. Each produced the expected constraint failure and rolled back all preceding writes and trigger side effects.
- Regression tests G–M have been added to `poc/poc-01/test/atomicity.test.js`.
- GitHub Actions Run #22 (run ID `51063501084`, commit `37f247620773fc2544a9c04888875c90e9557a1d`) passed **15/15** local D1 compatibility tests, including the new transaction fault-injection and HTTP status cases.
- GitHub Actions Run #24 (run ID `51063624583`, commit `42e27486e43e4b3e51836ab472273a1d48ed5999`) passed **16/16** local D1 compatibility tests, including the missing Group sequence case.
- GitHub Actions Run #25 (run ID `51063770643`, commit `b78bfd8f68af6358c9efc5d89657a89c39d46f8c`) also passed **16/16** tests after hardening the fixture reset so a deliberately deleted sequence row is restored before the next test.
- These are local Cloudflare Workers/D1 compatibility tests under Miniflare, not requests to the hosted Cloudflare D1 database. The hosted D1 before/after query-cost test remains blocked and was not run.
- An additional local clone attempt was unnecessary for verification; the GitHub Actions runner executed the suite successfully.

## 3. Remaining findings for the next round

1. `/poc/inspect/group` performs five queries and returns the full Ticket list without pagination. This is an efficiency and response-size risk as Group size grows.
2. `/poc/seed/group` allocates additional Tickets serially. This is test-only code today, but it inflates round trips in the hosted harness.
3. `/poc/ticket/complete` and `/poc/ticket/resolve-provisional` return HTTP 200 with `changes: 0` for missing or ineligible Tickets. Callers may misinterpret no-op as success.
4. `/poc/group/cancel` returns success even when no Group was changed. Idempotency semantics should be explicitly defined before changing it.
5. The Group Claim query still requires a bounded hosted before/after Rows Read and Rows Written measurement. The current ticket-group index remains a candidate, not a proven net optimization.

## 4. Decision

- Keep this work isolated on `poc/poc-01-bug-hunt-hardening`.
- Do not merge to the efficiency branch or main branch yet.
- Do not change Draft PR #1.
- Do not run hosted D1 stress tests; no D1 requests were issued during this round.
- Gate 2 remains HOLD pending Cloudflare D1/Vitest verification, query-cost measurement, and the remaining API/inspection review.
