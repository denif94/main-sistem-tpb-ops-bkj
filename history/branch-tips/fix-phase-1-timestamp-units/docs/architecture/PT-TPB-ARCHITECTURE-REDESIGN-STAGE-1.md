> **OWNER POLICY OVERRIDE — 2026-12-24.** For MVP, remove all competency matrix/skill gate design and all in-app occupational-safety workflows. Use WITA (`Asia/Makassar`) for all business time. Claimed unfinished QUEUED/IN_PROGRESS Tickets transition to PENDING at 00:00 WITA; AWAITING_VERIFICATION is unaffected; Batch remains under PIC/Supervisor closure. Ticket and Batch references are sequential online-only. Receipt response detail is 30 days with encrypted daily Google Drive backup and permanent tombstones; compaction only after restore verification. Recurring Reports generate at 00:00 WITA, Daily every calendar day, no catch-up, Ticket Creator schedule owner, Supervisor verifier selected at creation. These decisions supersede conflicting older architecture assumptions below.

# PT TPB Operational System — Architecture Redesign

**Status:** Consolidated engineering baseline v1.0; not production deployment approval  
**Date:** 2026-12-23  
**Supersedes:** Earlier Group-centric architecture sections and any Ticket Group / Group Claim / Processor Lock implementation assumptions.

The authoritative architecture is maintained in [PT TPB Consolidated Engineering Baseline v1.0](PT-TPB-CONSOLIDATED-BASELINE-v1.0.md). This document is intentionally a short entry point so that the old Stage 1 proposal cannot be mistaken for the current design.

## Current architecture decision

- Ticket is the independent operational unit. The target model has no Ticket Groups, Group Claim, Group lifecycle, or Group summary counters.
- Mobilization Batch represents one physical trip. It does not own Ticket status, claim, execution, verification, or cancellation.
- Ticket claim, execution ownership, and Batch membership are separate facts.
- The application is a Modular Monolith: PWA/Pages, Worker API, D1 candidate operational store, R2 candidate attachment store, and bounded local IndexedDB outbox.
- D1 is authoritative for shared state. Offline devices can progress only previously authorized work and submit idempotent, version-checked commands.
- Mandatory recurring cost remains Rp0. KKH remains independent and untouched.
- All implementation remains gated by local host-like tests and whole-system quota simulation. This document does not approve production deployment or database migration.

## Canonical supporting specifications

See the consolidated baseline for precedence and known limitations. Current supporting documents are the Ticket-centric API target contract, Ticket-centric ERD/DDL, state-transition contracts, offline sync protocol, Work Packet model, device lifecycle specification, authentication/device security ADR, and DDL structural audit.

## Historical evidence

The old Group Claim workload and index experiments explain why the previous model was rejected. They are not requirements for the new model and must not be used to justify implementing Ticket Groups.
