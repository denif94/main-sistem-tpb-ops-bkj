> **SUPERSEDED FOR MVP — 2026-12-24.** This benchmark is historical only. PT TPB has removed Competency Matrix calculations, skill requirements, and competency gates from the MVP. Do not use this benchmark to retain skill tables, indexes, or Claim/Execution filters. It is preserved only as historical research for a possible later phase.

> **SUPERSEDED FOR MVP — 2026-12-24.** This benchmark is historical only. PT TPB has removed Competency Matrix calculations, skill requirements, and competency gates from the MVP. Do not use this benchmark to retain skill tables, indexes, or Claim/Execution filters. It is preserved only as historical research for a possible later phase.

# PT TPB Competency Claim Gate and Index Benchmark

**Status:** local D1-compatible SQL evidence; draft design only. No real employee competency data or production API handler is used.

## 1. Claim eligibility rule tested

A configured competency requirement blocks a Technician claim unless the server can find a matching user-skill record satisfying all of these conditions:

- The Ticket Type has an active required skill requirement at server time.
- The user-skill record belongs to the claiming Technician and matches the required Skill.
- The record has `verification_status='VERIFIED'`.
- The user's level is at least the configured `minimum_level`.
- The user-skill validity window includes server time.
- The Skill master itself is `ACTIVE`.

The query ignores expired requirements and `required_flag=0` optional requirements. If a Ticket Type has no approved active competency requirements, no skill requirement is invented. An active required requirement pointing to an inactive Skill master fails closed and blocks the claim until the master/policy is corrected.

The SQL claim statement combines this predicate with user-active, Technician-role, active Team membership, and effective Work Location scope checks. The server must revalidate all of them at claim commit time.

## 2. Nine synthetic cases

| Case | Expected result | Reason |
|---|---|---|
| No skill record | DENY | Required competency missing |
| Pending skill | DENY | Not verified |
| Expired user-skill record | DENY | Outside validity window |
| Level below minimum | DENY | Insufficient level |
| Rejected skill | DENY | Not verified |
| Verified, current, sufficient level | ALLOW | All requirements met |
| Requirement policy expired | ALLOW | No active requirement |
| Optional requirement only | ALLOW | `required_flag=0` |
| Verified record linked to inactive Skill master | DENY | Fail-closed configuration |

Run #139 passed all nine expected outcomes.

## 3. Index benchmark

Synthetic fixture: 1,000 unrelated user-skill records, plus the nine test actors and requirements.

| Metric | No index | Candidate index |
|---|---:|---:|
| Rows Read across nine claim attempts | 5,149 | 60 |
| EXPLAIN lookup | `SCAN us` | `SEARCH us USING INDEX` |
| Rows Written for one user-skill insert | 2 | 3 |

**98.83% fewer Rows Read**

Candidate index:

```sql
CREATE INDEX ix_user_skills_claim_eligibility
  ON user_skills(user_id, skill_id, verification_status);
```

Decision: retain this index in the review DDL draft. In this synthetic local runtime it reduced Rows Read by 98.83%, while adding one index row write per user-skill insert. This is a strong query-path result, but its net benefit must still be rechecked against actual skill-change frequency and the complete daily system workload.

No dedicated `ticket_skill_requirements` index is added; the benchmark has not shown that its small lookup path needs one.

## 4. Test evidence

- CI Run #139: https://github.com/denif94/app-development-roadmap/actions/runs/51203649215
- DDL local Workers D1-compatible suite: 16/16.
- Command receipt/idempotency suite: 12/12.
- Local R2 attachment suite: 6/6.
- Existing POC-01 local suite: 17/17.
- IndexedDB outbox suite: 9/9.
- Real Chromium offline storage checks: 6/6.
- Combined total: 60 automated tests and 6 browser checks.

## 5. Limitations

- This is a synthetic local Workers D1-compatible runtime, not hosted Cloudflare D1.
- The SQL predicate is tested as a local model; it is not yet wired to production Worker claim/dispatch handlers or middleware.
- The exact PT TPB competency matrix, Ticket Type requirements, certification catalogue, level definitions, verifier authority, and expiry policies remain unapproved business data.
- No real user skills or certificates are loaded.
- The measured read/write values are not a whole-system daily quota forecast.
- DDL v0.1 remains a review draft; no migration or production deployment is authorized.

## 6. Decision

**Local competency gate correctness: PASS for the nine modeled cases.**

**Candidate user-skill index: RETAIN in draft DDL based on measured local benefit.**

**Overall D1 capacity and production gate: HOLD.** The full application workload, actual command handlers, real competency configuration, sync, R2 attachments, and hosted D1 accounting remain unproven.
