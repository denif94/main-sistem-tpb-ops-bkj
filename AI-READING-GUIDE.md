# AI Reading Guide — Historical Archive

## Authority hierarchy
1. Current product/business decisions: canonical documents on branch `main`.
2. Current readiness and test evidence: current registers on `main`.
3. This `Arsip` branch: historical context only.
4. Files under `history/branch-tips/`: historical evidence only.

## Non-negotiable rule
Do not copy old requirements or code into a new design because they are detailed, internally consistent, or tested. First determine whether the concept was superseded, rejected, narrowed, incomplete, or never validated in production.

## Safe inspection sequence
- Identify exact branch tip and SHA in `ARCHIVE-INDEX.md`.
- Read its `__ARCHIVE_NOTICE.md`.
- Read related test, bug-hunt, review, or audit evidence before source code.
- Record hypothesis, expected behavior, observed result, test environment, limitations, and final disposition.
- Compare with current `main`; re-test against current architecture before reuse.

## Status vocabulary
- **Superseded**: replaced by a later decision.
- **Rejected**: explicitly not selected; do not revive without new rationale and approval.
- **Experimental**: limited POC/simulation; not production-proven.
- **Incomplete**: required evidence or validation missing.
- **Historical pass**: passed only on its recorded commit and test scope.
- **Current**: only if branch `main` currently says so.

## False-assumption safeguards
- No archived PRD/API/DDL/ERD/permission/workflow document is a current contract.
- No POC code is production implementation.
- Local D1/SQLite-compatible tests do not prove hosted Cloudflare behavior or quotas.
- Documentation lint does not prove application readiness.
- POC auth code does not mean Firebase is configured or approved.
- Free-tier calculations do not prove sustainable multi-year evidence retention.
- A branch name, commit ancestry, or green workflow badge is not approval.
- If evidence conflicts, stop and resolve against `main`; never guess.
