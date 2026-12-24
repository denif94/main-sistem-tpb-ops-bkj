> **EXPERIMENTAL TEST EVIDENCE — NOT A PRODUCTION READINESS CERTIFICATE.** This report applies only to the exact POC version, test data, environment and test scope recorded below. Do not infer hosted-provider, production, Android-device, capacity, security or operational readiness. For current verified CI results and remaining gates, use `docs/testing/TEST-EVIDENCE-REGISTER-v1.0.md` and `AI-START-HERE.md`.

# POC-01 Bug Hunt — Round 2 Source Audit

**Branch:** `poc/poc-01-bug-hunt-hardening`  
**Scope:** read-only audit of `src/index.js`, `src/operations.js`, and migration `0001_poc01_schema.sql`  
**Mode:** source/schema inspection; no hosted D1 requests  
**Production / KKH:** untouched  
**Code changes:** none in this round

## Executive result

Round 2 identified additional correctness and efficiency issues. The current Group Claim index improves one local query measurement, but the application is not yet ready for a daily workload simulation gate. In particular, the full Group Claim lifecycle, Ticket allocation, cancellation, completion, device closure, and inspection paths must be measured together.

## Findings

### BH-08 — Ticket allocation can add a Ticket to a cancelled Group
**Severity:** High  
**Evidence:** `allocateTicket()` inserts a Ticket by selecting the TICKET sequence row only. The schema foreign key verifies that the Group exists, but neither the INSERT nor the function checks `ticket_groups.lifecycle_state = 'ACTIVE'`. A caller can therefore allocate a new Ticket into an existing CANCELLED Group.  
**Impact:** violates the Group lifecycle invariant and can create work after cancellation.  
**Recommendation:** make allocation conditional on the referenced Group being ACTIVE in the same INSERT statement. Treat zero inserted rows as a domain conflict. Add a regression test for an existing cancelled Group and a missing Group.

### BH-09 — Completing a Ticket does not release its active Processor Lock
**Severity:** High  
**Evidence:** `completeTicket()` updates only `tickets.status` from IN_PROGRESS to CLOSED. It does not update `processor_locks.released_at`. The schema has a partial unique index for active locks, so the lock remains active indefinitely unless another operation releases it.  
**Impact:** leaves stale active-lock records, distorts lock/ownership inspection, and may block future workflows if a Ticket is reopened or status transitions are extended.  
**Recommendation:** define lock release semantics for completion, cancellation, reassignment, and administrative recovery. Complete Ticket and release its matching active lock atomically, with an in-batch invariant guard. Add tests for successful completion, repeated completion, and a mismatched/missing lock.

### BH-10 — Completion and provisional-resolution endpoints report no-op as HTTP 200
**Severity:** Medium  
**Evidence:** `/poc/ticket/complete` and `/poc/ticket/resolve-provisional` return `{changes: 0}` with HTTP 200 when the Ticket does not exist or does not meet the update predicate.  
**Impact:** callers can treat an unsuccessful state transition as a successful operation.  
**Recommendation:** define explicit outcomes: not found, invalid state, and successful transition. Return a consistent 404/409/200 contract. Do not silently broaden update predicates.

### BH-11 — Provisional resolution has no state or input guard
**Severity:** Medium  
**Evidence:** `/poc/ticket/resolve-provisional` updates the three provisional/resolution columns by Ticket ID alone. It does not require a provisional value to exist, validate customer/location inputs, or constrain the Ticket lifecycle.  
**Impact:** permits repeated or late resolution and may overwrite an already-resolved Ticket.  
**Recommendation:** define the allowed lifecycle and validation rules, then use a conditional UPDATE. Add tests for missing Ticket, no provisional value, repeated resolution, and closed/cancelled Ticket.

### BH-12 — Group inspection has unbounded result size and five database reads
**Severity:** Medium  
**Evidence:** `/poc/inspect/group` executes five separate queries and returns every Ticket in the Group without a limit or cursor. The lock and claim-ticket counts also join through Tickets.  
**Impact:** query cost and response size grow with Group size; the endpoint can become a source of disproportionate Rows Read.  
**Recommendation:** paginate Ticket details using stable keyset pagination; return a compact Group summary. Fetch claim/lock summaries with indexed predicates and avoid returning details not needed by the caller. The test-only endpoint should not be treated as a production read pattern.

### BH-13 — Group cancellation returns success even when no Group changes
**Severity:** Medium  
**Evidence:** `cancelGroup()` returns the raw batch results, but `/poc/group/cancel` discards them and always returns `{ok:true}`. Unknown Group IDs and already-cancelled Groups therefore appear as successful cancellation. The batch also attempts downstream release updates regardless of whether the Group state transition changed a row.  
**Impact:** ambiguous idempotency and misleading API outcomes.  
**Recommendation:** explicitly define cancellation as idempotent or conflict-on-repeat. Return a result that distinguishes first cancellation, already cancelled, and not found. Ensure downstream cleanup is tied to the valid Group state.

### BH-14 — Ticket/Group reference sequences create a write on every insert
**Severity:** Medium (capacity concern; not a correctness defect)  
**Evidence:** schema triggers update one `reference_sequences` row after every Ticket and Group insert. This is additional write work for each entity allocation and a shared write hotspot.  
**Impact:** write amplification and serialized contention as volume grows.  
**Recommendation:** keep sequential human-readable references only if operationally required. Benchmark alternative allocation designs locally (e.g. preallocated ranges or opaque IDs plus display references) against uniqueness, gap, rollback, and concurrency requirements. Do not change reference semantics without business approval.

### BH-15 — Cancellation writes audit rows per affected entity
**Severity:** Medium (capacity concern; audit integrity requirement)  
**Evidence:** schema triggers create one audit row for the Group and one for each Ticket transitioned to CANCELLED. The cancellation batch also updates Group, Tickets, claims, claim-ticket links, and Processor Locks.  
**Impact:** cancellation cost grows with Group size. The audit writes are legitimate integrity work, but they must be included in Rows Written estimates.  
**Recommendation:** retain required audit history; measure full cancellation cost by Group size. Do not remove audit events merely to reduce quota.

## Architecture implications

1. **Do not add more indexes speculatively.** The existing ticket-group index is evidence-based for the observed Group Claim hotspot. Additional indexes must be justified by query plans and measured Rows Read reduction net of index-maintenance writes.
2. **Test transactional summary-state design locally.** A Group-level summary (for example, ticket count and claimable count) could reduce repeated scans, but only if every Ticket status change, allocation, cancellation, lock acquisition/release, and claim transition maintains it atomically. A stale summary would be a correctness defect, so compare trigger-maintained and application-maintained options with fault-injection tests.
3. **Re-evaluate the Processor Lock predicate.** Since Start Work atomically changes Ticket status to IN_PROGRESS, the separate active-lock anti-join in Group Claim may be logically redundant if the invariant is proven across every lifecycle path. Do not remove it until tests establish that no valid state can have a claimable Ticket with an active lock.
4. **Separate operational reads from reporting.** Group inspection and reporting should not repeatedly scan the transactional Ticket set. Evaluate compact read models or bounded summaries, with explicit freshness/consistency requirements.
5. **Do not choose microservices as the response to this query problem.** The immediate issue is relational access patterns and transactional write amplification. A modular monolith remains the baseline until measured evidence shows the database engine or workload cannot meet the free-tier envelope.

## Simulation gate still required

The next local simulation must measure complete workflows, not a single eligibility statement:

- Create Group + first Ticket and additional Ticket allocation.
- Group Claim, including eligibility, claim row, Ticket links, and invariant guard.
- Start Work, completion, lock release, and cancellation.
- Device registration and closure.
- Group inspection with realistic pagination.
- Ticket Report reads/writes and representative KKH/SK24J/P2H daily operations as separate workload scenarios.

Measure statement-level and full-cycle Rows Read, Rows Written, query count, and latency for multiple Group sizes and 8–10 concurrent Ticketing users. Use synthetic data only. Module user counts not yet supplied must remain explicit scenario variables, not invented facts.

**Gate 2 remains HOLD.** No hosted D1 test is authorized by this audit. No PR, merge, production migration, or KKH change is included.
