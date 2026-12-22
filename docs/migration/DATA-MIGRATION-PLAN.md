# Data Migration Plan — PT TPB Operational Management System

| Metadata | Value |
|---|---|
| Document ID | PTTPB-MIG-001 |
| Version | 1.0 |
| Status | Controlled migration baseline |
| Depends on | PRD.md v1.1; Architecture v0.2; Data Dictionary v0.2; API Specification v1.0; State Transaction v0.2; Free-Tier Cost Constraints v1.0 |
| Scope | Phase 1 Master Data and Ticketing bootstrap; ongoing photo archive migration |
| Cost constraint | Rp0 recurring service cost |

## 1. Purpose

Define a safe, auditable approach to initialize the PT TPB Operational Management System and migrate any approved legacy operational records without corrupting identifiers, device history, Ticket evidence, or the existing KKH application.

This plan distinguishes:
1. Initial Master Data onboarding.
2. Historical operational-data import, only where source data is identified and approved.
3. Ongoing photo migration from online object storage to company-controlled local archive.
4. Backup and recovery migration controls.

No source dataset is assumed to exist until inventoried. The live KKH application is explicitly excluded from Phase 1 migration and must remain operational and independent.

## 2. Migration Principles

- Preserve source records and evidence; never use destructive in-place conversion.
- No unverified data becomes official Active Master Data.
- Keep immutable internal IDs and source lineage.
- Never derive or change Ticket/Group references from Customer Code, Location Code, Customer identity, or year.
- Preserve original source values alongside normalized values.
- Use repeatable, version-controlled mapping rules and migration scripts.
- Every import batch has a manifest, owner, timestamp, source checksum, result, rejected-row report, and reconciliation report.
- Use dry runs and explicit go/no-go approval before production writes.
- Maintain Rp0 recurring service cost. Do not add paid migration or storage services.
- Do not migrate KKH data or interrupt KKH during Phase 1.
- Migration failure must leave source data intact and target state recoverable.

## 3. Scope and Exclusions

### 3.1 In Scope

- Customer Master, Customer Code history, Customer PIC history.
- Customer Locations and Primary Location designation.
- GPS and Dashcam Master records.
- Device identity and installation-period history.
- Dismantle transaction history.
- Ticket and Ticket Group records where an approved source and mapping exist.
- Ticket evidence metadata and photos where an approved source and retention basis exist.
- User/account bootstrap data, without importing plaintext passwords.
- Ongoing photo archive migration from R2 to company-controlled local storage.
- Searchable archive metadata, manifest, checksums, and recovery references.

### 3.2 Out of Scope

- KKH application database, files, users, or operational history.
- Replacing or migrating the live KKH application.
- Unapproved personal messaging/email exports.
- Automatic creation of official Customer/Location Master Data from unverified free-text.
- Permanent deletion or retention-policy shortening.
- Purchasing storage hardware, paid software, paid cloud services, or custom domains as part of this migration.

## 4. Migration Governance and Roles

| Function | Responsibility |
|---|---|
| Primary Superuser | Normal operational migration owner; approves data readiness and production import |
| Backup Superuser | Supports Primary or acts when Primary is genuinely unavailable; identical system permissions |
| Data Custodian / source owner | Identifies source files, explains meaning, confirms business correctness |
| Supervised technical assistant | Executes approved technical steps only under direct in-person Superuser supervision; no separate Technical Operator account |
| Migration process | Produces logs, manifests, validation, reconciliation and rollback evidence |

The authenticated Superuser is the accountable actor. If a technical person assists, record the person's identity, purpose, start/end time, affected dataset/components, commit or change reference, and outcome. Do not share credentials.

## 5. Source Inventory and Readiness Gate

Before any production migration, create a Source Inventory Register with:
- source name and owner;
- source format and location;
- extraction date/time and timezone;
- row/file counts and total bytes;
- fields and known data definitions;
- duplicate/quality issues;
- source authority (official, operational, provisional, unverified);
- sensitivity/access classification;
- checksum and read-only preservation location;
- proposed target entities and retention requirement;
- approval status.

Possible source formats (only if actually supplied and approved): XLSX, CSV, database export, image/photo folders, PDF work records, and controlled operational spreadsheets.

Do not infer missing values. Mark them as Unknown/Needs Validation or preserve them as source text. If source meaning is unclear, exclude the field from official activation and place the row in an exception queue.

**Readiness gate:** no production write until source owner, mapping, scope, and Superuser approval are recorded.

## 6. Target Identity and Reference Strategy

### 6.1 Internal IDs

- Generate new immutable internal primary keys for target entities.
- Preserve source-system identifiers in separate source-reference fields or migration crosswalk tables.
- Do not reuse a source ID as the target primary key unless a documented technical decision proves it safe and collision-free.

### 6.2 Ticket and Ticket Group References

- Allocate immutable ticket_id and ticket_group_id.
- Human-readable Ticket Number and Ticket Group Number are opaque, stable, globally unique system-generated references.
- They are not based on Customer Code, Location Code, year, or sequence scoped to a Customer/Location.
- Provisional Customer/Location resolution must not change previously allocated references.
- If legacy Ticket numbers are imported, preserve them as Legacy Reference fields; do not overwrite the new authoritative Ticket Number.
- A legacy Ticket is not automatically treated as a live workflow Ticket. Its imported status and history must be explicitly mapped and approved.

### 6.3 Device Identity

- IMEI is mandatory primary business identifier for each GPS/Dashcam.
- Keep immutable device_id as technical primary key.
- IMEI, SN, Unit ID, GSM are unique by same identity type across Active GPS and Dashcam records.
- Optional identities are NULL when not present; never store N/A, blank text, 0, or placeholder values as actual identities.
- Reused identity is permitted only after prior record is Nonactive and its installation period is closed.
- Preserve changed IMEI and prior device/module identity in identity history. Do not overwrite old identity evidence.

## 7. Entity Mapping and Transformation Rules

| Source concept | Target entity | Transformation / validation |
|---|---|---|
| Customer name/code | Customer + Customer Code History | Normalize for search; preserve original text; current code uniqueness required |
| Customer address/site | Location | Map to Customer-owned Location; Location Code unique within Customer |
| Customer contact | Customer PIC History | Preserve name, phone, effective period; require PIC1 name and phone for activation |
| GPS unit | Device + GPS attributes | Require IMEI, Vehicle ID, Customer and Installation Date before Active validation |
| Dashcam unit | Device + Dashcam attributes | Require IMEI, Vehicle ID, Customer and Installation Date; enforce Offline field rules |
| Device serial/IMEI/GSM/Unit ID | Device Identity Registry | Normalize carefully; detect duplicates; retain source value and identity period |
| Install/dismantle records | Installation Period + Dismantle Transaction | One physical device can have multiple sequential periods, never overlapping active periods |
| Ticket/group reference | Ticket / Ticket Group Legacy Reference | Preserve source number separately; allocate new opaque target reference |
| Work evidence/photo | Evidence metadata + object | Validate file, association, checksum, retention and access; preserve source lineage |
| User list | User + Role + Effective Assignment | No plaintext passwords; provision reset/first-login process |
| Unknown or unmatched free text | Provisional Reference / Migration Exception | Never silently promote to official Master Data |

### 7.1 Customer and Location Rules

- Customer Code is mandatory and unique among current codes.
- Old Customer Codes are retained as aliases/history and searchable.
- Location Code is unique within its Customer, not globally.
- Exactly one Primary Location per Active Customer.
- At least one Customer PIC; PIC1 name and phone mandatory.
- New/uncertain Customer records remain Pending Validation until Superuser validates.
- Manual Customer and Location values remain provisional until linked to an existing Master record or validated new record.
- If Customer identity cannot be resolved, do not combine records based on similar names alone.

### 7.2 Device and Installation Rules

- One physical device can be installed on one Customer at a time.
- One Customer + one Vehicle ID may have at most one Active GPS and one Active Dashcam.
- Installation Periods must not overlap for the same physical device.
- A movement to a new Customer/Vehicle requires a completed dismantle period followed by a new installation period.
- Location reassignment without physical dismantle is a Location Assignment History event.
- Active records require blank Dismantle Date; Nonactive records require Dismantle Date.
- Pending Validation is not counted as Active and cannot be maintained or dismantled.
- Conflicting or incomplete identity data is placed in an exception queue, not activated.

### 7.3 Ticket and Group Historical Import

- Import historical Tickets only when source fields can be mapped reliably.
- Preserve original work date, source channel, source reference, customer request reference, old Ticket number, work type, status, processor/PIC where known, and evidence links.
- Do not invent missing stage events, photos, verification outcomes, or Processor ownership.
- Legacy statuses must map to a documented Legacy/Imported state or an explicitly approved current status. Do not infer a workflow stage from a single status label.
- Imported historical records should be read-only unless explicitly approved for operational reprocessing.
- Do not create fake Group mobilization stages for legacy records that lack evidence.

## 8. Photo and Evidence Migration

### 8.1 Initial Import

For each source photo:
- verify file type and readability;
- calculate cryptographic checksum;
- capture original filename and source path as lineage metadata;
- link to the correct Ticket, Group, device, or installation period only when association is proven;
- record capture/upload date if known; mark unknown rather than inventing;
- check retention basis and access restrictions;
- convert/compress to approved JPEG 960×960 px maximum and 1 MB maximum only where required for application evidence; preserve approved source archive copy according to retention policy;
- store privately; no public URL.

Unmatched or ambiguous photos go to a quarantined exception set. They must not appear as evidence on a Ticket until reviewed.

### 8.2 Ongoing R2-to-Local Archive Migration

- R2 is primary online photo storage; company-controlled local storage is long-term archive.
- Complete migration of all eligible photos at least once every 12 months and earlier when quota alerts indicate storage nearing the free limit. 80% is the baseline warning threshold.
- Archive package contains file bytes, immutable file ID, checksum, Ticket/Group/device relationships, capture/upload timestamps, retention metadata, and searchable metadata/index/manifest.
- Encrypt archive and backup; store keys separately with restricted access.
- Maintain a second independent backup and periodic offline copy. One local disk is never the only copy.
- After copying, verify file count, byte count, checksum for every file, metadata relationships, index searchability, and independent backup readability.
- Do not delete R2 primary copy until all verification and independent backup checks pass.
- On any failure, retain R2 source and alert both Superusers.
- After migration, keep metadata/index and archive locator searchable in the application.
- Archived retrieval is a controlled Superuser process. Log requester, operator, purpose, file IDs, time, destination, and outcome.
- Test archive restore and retrieval every three months.
- Archive migration does not change evidence-retention policy and is not a deletion operation.

## 9. Migration Execution Procedure

### Phase A — Prepare

1. Freeze and identify the exact source snapshot; do not stop source operations unless explicitly planned and approved.
2. Create read-only source copy and checksums.
3. Complete Source Inventory Register.
4. Approve target mapping, transformation rules, exception rules, and retention.
5. Generate migration batch ID and record code/script version.
6. Confirm target backup and restore readiness.
7. Confirm free-tier quota capacity and local archive capacity without incurring cost.

### Phase B — Dry Run

1. Extract into a staging dataset.
2. Normalize fields without overwriting source values.
3. Generate proposed target IDs and crosswalk.
4. Run duplicate, missing-field, identity, relationship, date, and installation-period checks.
5. Generate rejected-row and exception reports.
6. Calculate source/target counts and checksums.
7. Review exceptions with Data Custodian and Superuser.
8. Correct mapping rules and repeat dry run until acceptance thresholds pass.

### Phase C — Controlled Production Import

1. Take and verify a pre-migration backup.
2. Set a migration window and restrict conflicting edits for affected entities.
3. Run approved batch with deterministic ordering and idempotent batch ID.
4. Record every inserted, updated, skipped, and rejected record.
5. Validate constraints at database level.
6. Reconcile source-to-target crosswalk.
7. Re-enable normal operations only after Superuser go/no-go approval.

### Phase D — Post-Migration Verification

- Compare source and target row counts by entity and status.
- Verify all required Customer, Location, GPS, Dashcam, installation, dismantle and Ticket relationships.
- Verify no duplicate active IMEI/SN/Unit ID/GSM values.
- Verify no overlapping installation periods.
- Verify all Active records meet required fields.
- Verify Ticket/Group references are unique and immutable.
- Verify evidence count, byte count, checksum and entity linkage.
- Verify search, permissions, audit, and report outputs.
- Perform sample record review with the source owner.
- Record accepted differences and unresolved exceptions.

### Phase E — Close and Retain

- Produce signed Migration Completion Report.
- Retain source snapshot, manifest, mapping version, crosswalk, logs, exceptions and reconciliation results according to company retention policy.
- Keep source read-only; do not delete source files as a migration cleanup step.
- Record any deferred dataset and owner/action.
- Schedule post-migration review after operational use.

## 10. Reconciliation and Acceptance Thresholds

| Control | Acceptance condition |
|---|---|
| Source inventory | 100% of included sources inventoried and approved |
| Row/file accounting | Every source row/file accounted for as imported, intentionally skipped, rejected, or quarantined |
| Customer/Location | No duplicate current Customer Code; no duplicate Location Code within Customer; Primary Location valid |
| Device identity | No duplicate active identity of same type |
| Installation history | No overlapping active installation periods for a physical device |
| Referential integrity | No orphaned target records or unsupported relationship |
| Ticket references | Globally unique; legacy values retained separately |
| Evidence | Every imported evidence file has checksum and valid association or is quarantined |
| Audit | Every migration batch and privileged action traceable |
| Recovery | Pre-migration backup verified and rollback/recovery procedure tested |
| Financial | No recurring or one-time paid migration dependency |

A batch fails acceptance if any mandatory control fails. Do not waive a uniqueness, ownership, permission, evidence-integrity, or audit failure merely to meet a schedule.

## 11. Rollback and Recovery

- Before each production batch, verify a restorable backup.
- Prefer batch-level rollback using migration_batch_id and source crosswalk; do not delete records created by unrelated live operations.
- If partial failure occurs, stop further batches, preserve logs and target snapshot, and reconcile applied rows.
- Rollback must not remove audit records or destroy evidence.
- For imported entities already referenced by live Tickets, use controlled correction/compensation transactions rather than hard deletion.
- If archive integrity fails, retain online R2 objects and retry after correction.
- If the database cannot be safely rolled back without losing legitimate post-migration transactions, restore into a separate recovery environment and reconcile forward under Superuser control.

## 12. Security and Privacy Controls

- Limit source exports and staging data to authorized custodians.
- Encrypt data in transit and at rest where supported by existing free-tier capabilities and company hardware.
- Do not put NIK, phone numbers, passwords, access tokens, or sensitive customer data in logs unnecessarily.
- Mask sensitive fields in diagnostics and exports unless required by role.
- Store secrets outside source code and repository.
- Use least-privilege access; revoke temporary migration access after completion.
- Log export, restore, archive retrieval, migration execution and reconciliation actions.
- Protect archive encryption keys separately from archive copies.

## 13. Operational Risks and Mitigations

| Risk | Mitigation |
|---|---|
| Unknown source quality | Inventory, dry run, exception queue; no automatic activation |
| Duplicate IMEI or other identity | Cross-source identity registry check; block Active import |
| Incorrect Customer/Location matching | Preserve provisional data; require Superuser validation |
| Broken installation history | Enforce period chronology and non-overlap |
| Incorrect Ticket stage reconstruction | Import only evidenced events; never invent stages |
| Photo association error | Quarantine ambiguous photos; checksum and manual review |
| Free-tier quota exhaustion | Monitor at 80%; stage batches; no paid fallback |
| Local archive failure | Keep R2 primary until verification and independent backup succeed |
| Migration interrupted | Idempotent batch ID, manifest and row-level result log |
| KKH disruption | KKH excluded; no shared migration dependency in Phase 1 |
| Unsupervised technical changes | Direct in-person Superuser supervision and supplemental audit |

## 14. Required Migration Deliverables

Before production migration:
1. Source Inventory Register.
2. Approved field mapping and transformation specification.
3. Data quality and exception report.
4. Dry-run reconciliation report.
5. Verified pre-migration backup.
6. Migration batch manifest and version.
7. Superuser go/no-go record.

After production migration:
1. Migration Completion Report.
2. Source-to-target crosswalk.
3. Imported/skipped/rejected/quarantined counts.
4. Final reconciliation report.
5. Audit and execution logs.
6. Recovery/rollback evidence.
7. Outstanding exception register and assigned owner.

## 15. Go/No-Go Checklist

A production migration may proceed only if:
- [ ] Source inventory and data owner approved.
- [ ] Mapping and transformation rules approved.
- [ ] Dry-run mandatory controls pass.
- [ ] Duplicate identity and installation chronology checks pass.
- [ ] Pre-migration backup restore verified.
- [ ] Target quota and local archive capacity are sufficient.
- [ ] Migration batch and rollback plan are ready.
- [ ] KKH remains independent and unaffected.
- [ ] Primary Superuser (or Backup under the approved protocol) authorizes execution.

**End of Data Migration Plan**

---

## Report Ticket Data and Scheduler Migration Addendum

Normative Report Ticket rules: docs/workflow/REPORT-TICKET-SPECIFICATION.md.

- Add REPORT to Ticket Type mapping; do not map Report work requests into standard export records.
- Existing Ticket Groups must receive primary workflow type where determinable. Customer/Location foreign keys and snapshots must support NULL for internal Report Groups.
- Add Report detail and output records linked to common Ticket IDs. Requestor values are snapshots; do not auto-link them to Customer PIC records.
- Add schedule, immutable schedule-version, and schedule-run tables with unique schedule-period generation key. Do not retroactively generate Tickets for historical periods.
- Preserve Ticket/Group references and history. Migration is additive, reversible or forward-repairable, and tested on synthetic data before production import.
- This addendum does not authorize migration of KKH or production records.
