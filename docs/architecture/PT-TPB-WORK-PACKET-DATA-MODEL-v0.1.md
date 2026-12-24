> **HISTORICAL / NON-CANONICAL — DO NOT IMPLEMENT FROM THIS FILE.** Retained for audit trail and historical context only. Active authority: `AI-START-HERE.md`, `docs/readiness/INDEX.md`, `docs/readiness/FINAL-DECISIONS-AND-ASSUMPTIONS-v1.0.md`, and canonical files listed in `docs/readiness/REPOSITORY-DOCUMENT-REGISTER-v1.0.md`. If this file conflicts with those sources, this file is superseded.

# PT TPB Ticket Work Packet Data Model — Draft v0.1

**Status:** Architecture proposal; not yet added to the DDL draft or approved for implementation.  
**Scope:** Ticket work details captured offline and submitted for Supervisor verification.  
**Related:** Architecture Redesign Stage 1 v0.3, API Target Contract Ticket-Centric v0.1, Offline Sync Protocol v0.2.

## 1. Problem to solve

The current DDL has Tickets, Claims, Executions, Events, Attachments, and Command Receipts, but it does not yet model the structured work record itself: checklist responses, findings, repair selections, parts selections, and the evidence links that support them.

Do not send these details as arbitrary unbounded JSON in `ticket_events.metadata_json`. Do not treat a local draft as an accepted server record.

## 2. Recommended design

Use a **versioned Work Packet snapshot per Ticket execution**, with separately stored attachment metadata and bytes.

A Work Packet is the structured record of one execution attempt. It is independent of Mobilization Batch membership and Ticket lifecycle. One execution may have at most one Work Packet. Once submitted, the packet content is immutable; a later REVISION attempt creates a new execution and a new packet.

### Candidate tables

| Table | Purpose | Important fields |
|---|---|---|
| `ticket_work_packet_templates` | Versioned schema for a Ticket Type | `template_id`, `ticket_type_id`, `template_code`, `template_version`, `status`, `schema_json`, `schema_sha256` |
| `ticket_work_packets` | One work snapshot per execution | `work_packet_id`, `ticket_id`, `execution_id`, `template_id`, `payload_schema_version`, `payload_json`, `payload_sha256`, `status`, `created_by`, `created_at`, `submitted_at`, `version` |
| `ticket_work_packet_attachments` | Links evidence to a specific packet and work item | `work_packet_id`, `ticket_id`, `attachment_id`, `stage_code`, `item_code`, `evidence_role`, `created_at` |

The existing `attachments` table remains the canonical metadata record for each file; R2 stores its bytes. The link table associates the attachment with a particular Work Packet and checklist/finding/part item.

### Work Packet payload

A bounded, versioned JSON snapshot can contain:
- stage completion responses keyed by controlled item codes;
- repair/action choices using controlled codes;
- structured findings with severity and resolution codes;
- parts selections and quantities where applicable;
- optional notes only for fields whose response type explicitly permits free text (for example, an `Other` choice);
- references to attachment IDs, never base64 photo bytes.

The template's `schema_json` defines required fields, allowed choices, validation rules, and evidence requirements. The server validates the payload against the active template version; the client cannot define its own required fields or labels.

Pending reasons remain a controlled Ticket state-transition input, not a free-text Work Packet field.

## 3. Why snapshot JSON rather than one row per checklist answer

**Recommended for the initial release:** one bounded `payload_json` row per Work Packet, plus one row per attachment link.

Advantages:
- Fewer D1 row writes than inserting a separate row for every checklist response, finding, and parts choice.
- The app normally reads the complete Work Packet for one Ticket; it does not need to query individual checklist answers across all Tickets.
- A schema version makes the payload evolvable without changing the core Ticket table for every new checklist item.
- Server validation can reject unsupported schema versions and incomplete required evidence before submission.
- Reporting can use incrementally maintained aggregates rather than scanning JSON payloads.

Trade-offs:
- D1 cannot efficiently index arbitrary fields inside the JSON payload for operational search.
- Large payloads increase bytes read even when they count as one row; payload size must be bounded and measured.
- Cross-field and per-item constraints must be validated by the Worker against the versioned template.
- Reports requiring detailed item-level analysis may need a dedicated reporting projection later.

**Alternative rejected for MVP:** a separate D1 row for every checklist answer. It gives stronger relational constraints but creates additional row writes and joins for data normally read as one packet. Reconsider only if real reporting or integrity requirements justify the extra cost.

## 4. Local-first workflow

Add a separate IndexedDB `workDrafts` store for mutable local drafts. Do not rewrite an immutable command already placed in the outbox.

1. A Ticket is claimed and execution ownership is acquired online.
2. The app downloads the authorized Ticket, active Work Packet template, and only required reference data.
3. While offline, the user edits the local Work Packet draft and captures evidence Blobs.
4. When the user chooses Sync/Submit, the client freezes a snapshot, computes its payload hash, and creates one immutable `SAVE_WORK_PACKET` command with a new command ID.
5. The sync coordinator submits that command with its expected Ticket version.
6. ACCEPTED removes the command from READY but retains local evidence until R2 verification.
7. CONFLICT or REJECTED preserves the frozen packet and evidence for review; the client must not overwrite newer server state.
8. Worker submission for verification is a separate server-authoritative command. It changes the Ticket to `AWAITING_VERIFICATION` only after all validation and evidence requirements pass.

This avoids creating one server command for every local form edit. It also keeps the local editable draft separate from the immutable retry payload.

## 5. Evidence integrity

- Every attachment is a separate encrypted local Blob and a separate server-side R2 object.
- The attachment metadata row includes Ticket, uploader, category, expected SHA-256, byte size, media type, and upload state.
- The Work Packet attachment link identifies stage/item and evidence role.
- Old/new identity changes require distinct evidence roles such as `IDENTITY_OLD` and `IDENTITY_NEW`; exact requirements belong in the approved Ticket Type template.
- R2 upload starts only after the related Work Packet command is accepted.
- Local evidence is purged only after server-side R2 read-back hash/size verification and acknowledgement.

## 6. Candidate integrity constraints

The next DDL revision should evaluate:
- unique `(ticket_type_id, template_code, template_version)`;
- at most one ACTIVE template per Ticket Type and template code;
- unique `execution_id` in `ticket_work_packets`;
- composite Ticket/Execution FK so a packet cannot reference an execution from another Ticket;
- immutable submitted packet payload;
- attachment link composite FKs that ensure packet and attachment belong to the same Ticket;
- no duplicate attachment link for the same packet;
- server-side validation of active template, required item codes, allowed choice codes, payload schema version, and evidence counts.

Do not add speculative indexes. Benchmark packet lookup by Ticket/Execution and attachment lookup by packet with local Rows Read and Rows Written.

## 7. Workload and quota impact

The current single-Ticket lifecycle simulation (78 Rows Read / 155 Rows Written) and 10-Ticket replay (665 Rows Read / 970 Rows Written) do **not** include Work Packet persistence, checklist template reads, attachment metadata/link rows, or full sync orchestration.

The next simulation must vary:
- checklist item count per packet;
- findings per packet;
- parts entries per packet;
- photos/attachments per packet;
- sync retry/conflict rate;
- one and multiple executions per Ticket.

Report D1 rows read/written per accepted Ticket and per conflict separately. Include indexes, command receipts, audit, and attachment metadata. Recalculate the 80–150 Tickets/day workload and whole-system 3.5M/70K internal ceilings. Do not extrapolate the old per-Ticket cost.

## 8. Local DDL experiment evidence

The candidate schema extension is isolated in `docs/architecture/PT-TPB-WORK-PACKET-DDL-EXPERIMENT-v0.1.sql`. It is loaded only into a separate local Workers D1-compatible test database; the base DDL v0.1 file is unchanged.

GitHub Actions Run #221 passed:
- Existing POC suite: 33/33.
- Base DDL/command/R2 suite: 34/34.
- Work Packet schema experiment: 6/6.
- Offline IndexedDB/encryption/key-vault/sync suite: 27/27.
- Real Chromium checks: 10/10.
- Total: 100 automated tests plus 10 browser checks.

Measured local D1-compatible row accounting for a minimal 76-byte packet and one synthetic evidence item:

| Operation | Rows Read | Rows Written |
|---|---:|---:|
| Insert Work Packet row | 0 | 5 |
| Insert attachment metadata | 1 | 6 |
| Link attachment to Work Packet | 2 | 4 |
| **Combined** | **3** | **15** |

This is an isolated schema experiment, not a hosted D1 measurement. It excludes command receipt, Ticket event/audit, template lookup/validation, R2 operations, and verification. The evidence count is configurable; a simple local estimate for one packet with (p) evidence items is (3p) Rows Read and (5+10p) Rows Written for these three operations only. Real payload bytes, indexes, concurrency, and full lifecycle must be measured before using this formula in the daily workload model.

CI evidence: https://github.com/denif94/app-development-roadmap/actions/runs/51229097623

## 9. Inputs intentionally not invented

- Approved Ticket Type catalogue and template ownership.
- Actual GPS, Dashcam, AC, CCTV and other checklist content.
- Exact required photo categories/counts per work stage.
- Repair/action/parts controlled code lists.
- Which fields may accept `Other` text and maximum lengths.
- Whether one execution may ever need more than one Work Packet.
- Retention and legal requirements for submitted Work Packets and evidence.

No active template data should be created until the applicable SOP and operational workflow are approved.

## 10. Decision

**Recommendation:** adopt the versioned Work Packet snapshot + separate attachment link design as the MVP candidate. Keep the extension isolated until Ticket Types, checklist templates, and evidence requirements are approved; then fold it into a reviewed DDL v0.2 and repeat the complete workload simulation. Do not implement a Worker sync endpoint against the current base DDL until this data model is resolved.

**Gate remains HOLD.** This document does not authorize production schema changes, hosted D1/R2 tests, deployment, paid services, KKH changes, or PR merge.
