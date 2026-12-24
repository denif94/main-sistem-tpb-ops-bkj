#!/usr/bin/env python3
"""Smoke-test the PT TPB DDL review draft using Python's SQLite engine.

This is syntax/constraint smoke validation only. It is NOT a Cloudflare D1
compatibility test, a Workers runtime test, or a workload/quota simulation.
"""
from pathlib import Path
import sqlite3

ROOT = Path(__file__).resolve().parents[1]
DDL = ROOT / "docs" / "architecture" / "PT-TPB-DDL-DRAFT-v0.1.sql"

def must_fail(label, fn):
    try:
        fn()
    except sqlite3.IntegrityError:
        return
    raise AssertionError(f"{label}: expected an integrity constraint failure")

def main():
    sql = DDL.read_text(encoding="utf-8")
    db = sqlite3.connect(":memory:")
    db.execute("PRAGMA foreign_keys = ON")
    db.executescript(sql)

    # Master fixtures.
    db.execute("INSERT INTO customers (customer_id, customer_code, customer_name, status, created_at, updated_at) VALUES (?,?,?,?,?,?)",
               ("c1", "C-001", "Customer One", "ACTIVE", 1, 1))
    db.execute("INSERT INTO work_locations (work_location_id, customer_id, location_code, location_name, site_name, area_name, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)",
               ("l1", "c1", "LOC-1", "Location One", "Site One", "Area One",
                "ACTIVE", 1, 1))
    db.execute("INSERT INTO users (user_id, auth_subject, employee_number, display_name, role, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)",
               ("u1", "auth-u1", "EMP-001", "Technician One", "TECHNICIAN",
                "ACTIVE", 1, 1))
    db.execute("INSERT INTO teams (team_id, team_code, team_name, status, created_at, updated_at) VALUES (?,?,?,?,?,?)",
               ("team1", "TEAM-1", "Team One", "ACTIVE", 1, 1))
    db.execute("INSERT INTO team_memberships (membership_id, team_id, user_id, valid_from, valid_until, status, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)",
               ("tm1", "team1", "u1", 1, None, "ACTIVE", "u1", 1, 1))
    db.execute("INSERT INTO user_location_scopes (scope_id, user_id, work_location_id, valid_from, valid_until, status, granted_by, reason_code, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
               ("scope1", "u1", "l1", 1, None, "ACTIVE", "u1", "ASSIGNMENT",
                1, 1))
    db.execute("INSERT INTO ticket_types (ticket_type_id, type_code, type_name, status, created_at, updated_at) VALUES (?,?,?,?,?,?)",
               ("type1", "TYPE-1", "General", "ACTIVE", 1, 1))
    db.execute("INSERT INTO tickets (ticket_id, ticket_ref, customer_id, work_location_id, ticket_type_id, priority, status, summary, created_by, created_at, updated_at, due_at, version, pending_reason_code, revision_reason_code, closed_at, cancelled_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
               ("t1", None, "c1", "l1", "type1", "NORMAL", "QUEUED",
                "Synthetic test", "u1", 1, 1, None, 1, None, None, None, None))

    # Exactly one active claim per Ticket.
    db.execute("INSERT INTO ticket_claims (claim_id, ticket_id, claim_mode, requested_by, assigned_to, assigned_by, state, created_at, ended_at, end_reason_code, version) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
               ("claim1", "t1", "SELF_CLAIM", "u1", "u1", None,
                "ACTIVE", 1, None, None, 1))
    must_fail("duplicate active claim", lambda: db.execute(
        "INSERT INTO ticket_claims (claim_id, ticket_id, claim_mode, requested_by, assigned_to, assigned_by, state, created_at, ended_at, end_reason_code, version) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
        ("claim2", "t1", "SELF_CLAIM", "u1", "u1", None,
         "ACTIVE", 2, None, None, 1)))

    # Execution identity must match the exact active Claim and assignee.
    db.execute("INSERT INTO users (user_id, auth_subject, employee_number, display_name, role, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)",
               ("u2", "auth-u2", "EMP-002", "Technician Two", "TECHNICIAN",
                "ACTIVE", 1, 1))
    must_fail("execution cannot use another Claim assignee", lambda: db.execute(
        "INSERT INTO ticket_executions (execution_id, claim_id, ticket_id, technician_id, started_by, started_at, ended_at, end_reason_code, version) VALUES (?,?,?,?,?,?,?,?,?)",
        ("exec-wrong", "claim1", "t1", "u2", "u2", 1, None, None, 1)))
    db.execute("INSERT INTO ticket_executions (execution_id, claim_id, ticket_id, technician_id, started_by, started_at, ended_at, end_reason_code, version) VALUES (?,?,?,?,?,?,?,?,?)",
               ("exec1", "claim1", "t1", "u1", "u1", 1, None, None, 1))
    must_fail("Claim assignee identity is immutable", lambda: db.execute(
        "UPDATE ticket_claims SET assigned_to='u2' WHERE claim_id='claim1'"))
    must_fail("Execution owner identity is immutable", lambda: db.execute(
        "UPDATE ticket_executions SET technician_id='u2' WHERE execution_id='exec1'"))
    must_fail("duplicate active execution", lambda: db.execute(
        "INSERT INTO ticket_executions (execution_id, claim_id, ticket_id, technician_id, started_by, started_at, ended_at, end_reason_code, version) VALUES (?,?,?,?,?,?,?,?,?)",
        ("exec2", "claim1", "t1", "u1", "u1", 2, None, None, 1)))
    must_fail("cannot release Claim with active Execution", lambda: db.execute(
        "UPDATE ticket_claims SET state='RELEASED', ended_at=?, end_reason_code=? WHERE claim_id=?",
        (2, "TEST_RELEASE", "claim1")))
    db.execute("UPDATE ticket_executions SET ended_at=?, end_reason_code=? WHERE execution_id=?",
               (3, "TEST_END", "exec1"))
    db.execute("UPDATE ticket_claims SET state='RELEASED', ended_at=?, end_reason_code=? WHERE claim_id=?",
               (4, "TEST_RELEASE", "claim1"))

    # One active Batch membership per Ticket.
    db.execute("INSERT INTO mobilization_batches (batch_id, batch_ref, customer_id, work_location_id, team_id, pic_user_id, status, origin_code, return_point_code, created_by, created_at, updated_at, version, closed_at, cancelled_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
               ("b1", None, "c1", "l1", "team1", "u1", "OPEN",
                "BASE", "BASE", "u1", 1, 1, 1, None, None))
    db.execute("INSERT INTO mobilization_ticket_memberships (membership_id, batch_id, ticket_id, attached_by, attached_at, ended_by, ended_at, end_type, end_reason_code, version) VALUES (?,?,?,?,?,?,?,?,?,?)",
               ("m1", "b1", "t1", "u1", 1, None, None, None, None, 1))
    must_fail("duplicate active Batch membership", lambda: db.execute(
        "INSERT INTO mobilization_ticket_memberships (membership_id, batch_id, ticket_id, attached_by, attached_at, ended_by, ended_at, end_type, end_reason_code, version) VALUES (?,?,?,?,?,?,?,?,?,?)",
        ("m2", "b1", "t1", "u1", 2, None, None, None, None, 1)))

    # Customer and exact Work Location must match the Batch.
    db.execute("INSERT INTO work_locations (work_location_id, customer_id, location_code, location_name, site_name, area_name, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)",
               ("l2", "c1", "LOC-2", "Location Two", "Site Two", "Area Two",
                "ACTIVE", 1, 1))
    db.execute("INSERT INTO customers (customer_id, customer_code, customer_name, status, created_at, updated_at) VALUES (?,?,?,?,?,?)",
               ("c2", "C-002", "Customer Two", "ACTIVE", 1, 1))
    db.execute("INSERT INTO work_locations (work_location_id, customer_id, location_code, location_name, site_name, area_name, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)",
               ("l3", "c2", "LOC-3", "Location Three", "Site Three", "Area Three",
                "ACTIVE", 1, 1))
    for ticket_id, customer_id, location_id in [("t2", "c1", "l2"), ("t3", "c2", "l3")]:
        db.execute("INSERT INTO tickets (ticket_id, ticket_ref, customer_id, work_location_id, ticket_type_id, priority, status, summary, created_by, created_at, updated_at, due_at, version, pending_reason_code, revision_reason_code, closed_at, cancelled_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                   (ticket_id, None, customer_id, location_id, "type1", "NORMAL",
                    "QUEUED", "Batch compatibility test", "u1", 2, 2, None, 1,
                    None, None, None, None))
    membership_sql = "INSERT INTO mobilization_ticket_memberships (membership_id, batch_id, ticket_id, attached_by, attached_at, ended_by, ended_at, end_type, end_reason_code, version) VALUES (?,?,?,?,?,?,?,?,?,?)"
    must_fail("Batch rejects Ticket from another Work Location", lambda: db.execute(
        membership_sql, ("m-location", "b1", "t2", "u1", 2, None, None, None, None, 1)))
    must_fail("Batch rejects Ticket from another Customer", lambda: db.execute(
        membership_sql, ("m-customer", "b1", "t3", "u1", 2, None, None, None, None, 1)))

    # A terminal Batch cannot be set while any membership remains active.
    must_fail("Batch close requires ended memberships", lambda: db.execute(
        "UPDATE mobilization_batches SET status='CLOSED', closed_at=? WHERE batch_id=?",
        (3, "b1")))
    # Closing the old Batch ends membership without changing Ticket status,
    # allowing the same Ticket to be attached to a later physical trip.
    db.execute(
        "UPDATE mobilization_ticket_memberships "
        "SET ended_by=?, ended_at=?, end_type=?, end_reason_code=? "
        "WHERE membership_id=?",
        ("u1", 3, "BATCH_CLOSED", "BATCH_CLOSED", "m1"))
    db.execute("UPDATE mobilization_batches SET status='CLOSED', closed_at=? WHERE batch_id=?",
               (4, "b1"))
    db.execute("INSERT INTO mobilization_batches (batch_id, batch_ref, customer_id, work_location_id, team_id, pic_user_id, status, origin_code, return_point_code, created_by, created_at, updated_at, version, closed_at, cancelled_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
               ("b2", None, "c1", "l1", "team1", "u1", "OPEN",
                "BASE", "BASE", "u1", 4, 4, 1, None, None))
    db.execute("INSERT INTO mobilization_ticket_memberships (membership_id, batch_id, ticket_id, attached_by, attached_at, ended_by, ended_at, end_type, end_reason_code, version) VALUES (?,?,?,?,?,?,?,?,?,?)",
               ("m3", "b2", "t1", "u1", 4, None, None, None, None, 1))

    # Event history must reject UPDATE and DELETE.
    db.execute("INSERT INTO ticket_events (ticket_event_id, ticket_id, event_type, actor_user_id, occurred_at, prior_status, new_status, ticket_version, command_id, reason_code, metadata_json) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
               ("te1", "t1", "TICKET_CREATED", "u1", 1, None, "QUEUED",
                1, "cmd-1", None, None))
    must_fail("Ticket event UPDATE guard", lambda: db.execute(
        "UPDATE ticket_events SET event_type='ALTERED' WHERE ticket_event_id='te1'"))
    must_fail("Ticket event DELETE guard", lambda: db.execute(
        "DELETE FROM ticket_events WHERE ticket_event_id='te1'"))

    db.execute("INSERT INTO mobilization_events (mobilization_event_id, batch_id, event_type, actor_user_id, occurred_at, batch_version, reason_code, metadata_json) VALUES (?,?,?,?,?,?,?,?)",
               ("be1", "b1", "BATCH_CREATED", "u1", 1, 1, None, None))
    must_fail("Batch event UPDATE guard", lambda: db.execute(
        "UPDATE mobilization_events SET event_type='ALTERED' WHERE mobilization_event_id='be1'"))
    must_fail("Batch event DELETE guard", lambda: db.execute(
        "DELETE FROM mobilization_events WHERE mobilization_event_id='be1'"))

    db.execute("INSERT INTO users (user_id, auth_subject, employee_number, display_name, role, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)",
               ("u-device-audit", "auth-device-audit", "EMP-AUDIT", "Device Audit User", "TECHNICIAN", "ACTIVE", 1, 1))
    db.execute("INSERT INTO devices (device_id, user_id, device_label, status, registered_at) VALUES (?,?,?,?,?)",
               ("dev-audit", "u-device-audit", "Audit test device", "ACTIVE", 1))
    db.execute("INSERT INTO device_events (device_event_id, device_id, user_id, event_type, actor_user_id, occurred_at, reason_code, command_id, metadata_json) VALUES (?,?,?,?,?,?,?,?,?)",
               ("de1", "dev-audit", "u-device-audit", "DEVICE_REGISTERED", "u1", 1, None, "cmd-device-register", None))
    must_fail("Device event UPDATE guard", lambda: db.execute(
        "UPDATE device_events SET event_type='DEVICE_REVOKED' WHERE device_event_id='de1'"))
    must_fail("Device event DELETE guard", lambda: db.execute(
        "DELETE FROM device_events WHERE device_event_id='de1'"))

    violations = db.execute("PRAGMA foreign_key_check").fetchall()
    assert not violations, f"foreign key violations: {violations}"

    tables = {row[0] for row in db.execute(
        "SELECT name FROM sqlite_master WHERE type='table'")}
    required = {
        "customers", "work_locations", "users", "teams", "team_memberships",
        "user_location_scopes", "tickets", "ticket_claims", "ticket_executions",
        "mobilization_batches", "mobilization_ticket_memberships",
        "ticket_events", "mobilization_events", "attachments", "devices",
        "device_events", "command_receipts",
    }
    assert required <= tables, f"missing tables: {sorted(required - tables)}"
    assert "ticket_groups" not in tables, "legacy Ticket Group table must not return"

    print("PASS: DDL parses and all schema objects are created.")
    print("PASS: active claim, execution, and Batch membership uniqueness.")
    print("PASS: Ticket, Batch, and Device event append-only guards.")
    print("PASS: foreign_key_check returned no violations.")
    print("LIMIT: stock SQLite only; D1/Workers compatibility and quota costs remain unproven.")

if __name__ == "__main__":
    main()
