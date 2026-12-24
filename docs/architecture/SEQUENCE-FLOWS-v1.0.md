# Canonical Sequence Flows v1.0 — PT TPB OMS

## 1. Claim and execution

```mermaid
sequenceDiagram
    actor U as Technician
    participant UI as PWA
    participant API as Worker
    participant DB as D1
    U->>UI: Select Claim
    UI->>API: Claim Ticket + commandId + expectedVersion
    API->>DB: Validate identity, role, scope, state, no active claim
    DB->>DB: Atomic claim + event + receipt + version
    DB-->>API: Accepted or conflict
    API-->>UI: Canonical claim result
    U->>UI: Start Work
    UI->>API: Start command
    API->>DB: Validate active claim owner
    DB->>DB: Create execution + IN_PROGRESS + event + receipt
    DB-->>API: Accepted
    API-->>UI: Canonical execution state
```

Claim does not add the Ticket to a Batch. Claim does not itself change Ticket status.

## 2. Batch membership and physical trip

```mermaid
sequenceDiagram
    actor PIC
    participant UI as PWA
    participant API as Worker
    participant DB as D1
    PIC->>UI: Create Batch for Customer + Work Location
    UI->>API: Create Batch
    API->>DB: Validate scope and create OPEN Batch
    DB-->>UI: Batch reference
    PIC->>UI: Select optional same-Customer/location Tickets
    UI->>API: Add selected Tickets
    API->>DB: Revalidate Ticket and Batch eligibility
    DB->>DB: Add membership; preserve independent Ticket claims
    PIC->>UI: Start outbound mobilization + photo
    UI->>API: Start Batch
    API->>DB: Batch IN_PROGRESS + event/evidence metadata
    PIC->>UI: Start return + photo
    UI->>API: Return Batch
    API->>DB: Batch RETURNING
    PIC->>UI: Close Batch
    UI->>API: Close command
    API->>DB: Check no active execution and disposition claimed-unstarted
    DB->>DB: Close membership history and Batch; do not mutate Ticket states
```

## 3. Daily WITA boundary

```mermaid
sequenceDiagram
    participant Scheduler
    participant Worker
    participant D1
    Scheduler->>Worker: Run boundary job at 00:00 Asia/Makassar
    Worker->>D1: Find IN_PROGRESS and claimed-unstarted QUEUED
    D1->>D1: Atomic transition to PENDING; release claim/execution
    D1->>D1: Append SYSTEM event and receipt idempotently
    Worker->>D1: Leave AWAITING_VERIFICATION unchanged
    Worker->>D1: Leave Batch state/membership unchanged
```

## 4. Recurring report schedule

```mermaid
sequenceDiagram
    participant Scheduler
    participant Reporting
    participant Ticketing
    participant D1
    Scheduler->>Worker: Trigger boundary orchestrator at 00:00 WITA
    Worker->>D1: Apply eligible daily Pending transitions first
    Worker->>Reporting: Generate due recurring Reports after Pending snapshot
    Reporting->>Reporting: Determine just-completed period
    Reporting->>D1: Check schedule + Customer + period idempotency key
    alt Period not generated and schedule active
        Reporting->>Ticketing: Create Report Ticket with Customer only
        Ticketing->>D1: Create QUEUED Ticket, owner=schedule creator, verifier=selected Supervisor
        D1-->>Reporting: Ticket reference and receipt
    else Already generated or schedule inactive
        Reporting-->>Scheduler: No duplicate / no action
    end
```

Daily period = previous calendar day; weekly = previous Monday-Sunday (run Monday 00:00); monthly = previous month (run first day 00:00). Missed periods are not backfilled.

## 5. Evidence upload

```mermaid
sequenceDiagram
    actor U as Assigned Worker
    participant Client
    participant Worker
    participant R2
    participant D1
    U->>Client: Capture stage photo
    Client->>Client: Persist local Blob and immutable attachment ID
    Client->>Worker: Request scoped upload intent
    Worker->>D1: Validate actor, Ticket, stage, type, size, hash
    Worker-->>Client: Short-lived upload authorization
    Client->>R2: Upload object
    Client->>Worker: Confirm attachment
    Worker->>R2: Read object and verify SHA-256
    Worker->>D1: Mark VERIFIED + append event/receipt
    Worker-->>Client: Server acknowledgement
    Client->>Client: Retain local Blob until acknowledgement is durable
```

**End of Canonical Sequence Flows v1.0**
