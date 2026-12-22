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
    db.execute("INSERT INTO customers VALUES (?,?,?,?,?,?)",
               ("c1", "C-001", "Customer One", "ACTIVE", 1, 1))
    db.execute("INSERT INTO work_locations VALUES (?,?,?,?,?,?,?,?,?)",
               ("l1", "c1", "LOC-1", "Location One", "Site One", "Area One",
                "ACTIVE", 1, 1))
    db.execute("INSERT INTO users VALUES (?,?,?,?,?,?,?,?)",
               ("u1", "auth-u1", "EMP-001", "Technician One", "TECHNICIAN",
                "ACTIVE", 1, 1))
    db.execute("INSERT INTO teams VALUES (?,?,?,?,?,?)",
               ("team1", "TEAM-1", "Team One", "ACTIVE", 1, 1))
    db.execute("INSERT INTO team_memberships VALUES (?,?,?,?,?,?,?,?,?)",
               ("tm1", "team1", "u1", 1, None, "ACTIVE", "u1", 1, 1))
    db.execute("INSERT INTO user_location_scopes VALUES (?,?,?,?,?,?,?,?,?,?)",
               ("scope1", "u1", "l1", 1, None, "ACTIVE", "u1", "ASSIGNMENT",
                1, 1))
    db.execute("INSERT INTO ticket_types VALUES (?,?,?,?,?,?)",
               ("type1", "TYPE-1", "General", "ACTIVE", 1, 1))
    db.execute("INSERT INTO tickets VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
               ("t1", None, "c1", "l1", "type1", "NORMAL", "QUEUED",
                "Synthetic test", "u1", 1, 1, 1, None, None, None, None))

    # Exactly one active claim per Ticket.
    db.execute("INSERT INTO ticket_claims VALUES (?,?,?,?,?,?,?,?,?,?,?)",
               ("claim1", "t1", "SELF_CLAIM", "u1", "u1", None,
                "ACTIVE", 1, None, None, 1))
    must_fail("duplicate active claim", lambda: db.execute(
        "INSERT INTO ticket_claims VALUES (?,?,?,?,?,?,?,?,?,?,?)",
        ("claim2", "t1", "SELF_CLAIM", "u1", "u1", None,
         "ACTIVE", 2, None, None, 1)))

    # Exactly one active execution per Ticket.
    db.execute("INSERT INTO ticket_executions VALUES (?,?,?,?,?,?,?,?)",
               ("exec1", "t1", "u1", "u1", 1, None, None, 1))
    must_fail("duplicate active execution", lambda: db.execute(
        "INSERT INTO ticket_executions VALUES (?,?,?,?,?,?,?,?)",
        ("exec2", "t1", "u1", "u1", 2, None, None, 1)))

    # One active Batch membership per Ticket.
    db.execute("INSERT INTO mobilization_batches VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
               ("b1", None, "c1", "l1", "team1", "u1", "OPEN",
                "BASE", "BASE", "u1", 1, 1, 1, None, None))
    db.execute("INSERT INTO mobilization_ticket_memberships VALUES (?,?,?,?,?,?,?,?,?,?)",
               ("m1", "b1", "t1", "u1", 1, None, None, None, None, 1))
    must_fail("duplicate active Batch membership", lambda: db.execute(
        "INSERT INTO mobilization_ticket_memberships VALUES (?,?,?,?,?,?,?,?,?,?)",
        ("m2", "b1", "t1", "u1", 2, None, None, None, None, 1)))

    # Closing the old Batch ends membership without changing Ticket status,
    # allowing the same Ticket to be attached to a later physical trip.
    db.execute(
        "UPDATE mobilization_ticket_memberships "
        "SET ended_by=?, ended_at=?, end_type=?, end_reason_code=? "
        "WHERE membership_id=?",
        ("u1", 3, "BATCH_CLOSED", "BATCH_CLOSED", "m1"))
    db.execute("INSERT INTO mobilization_batches VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
               ("b2", None, "c1", "l1", "team1", "u1", "OPEN",
                "BASE", "BASE", "u1", 4, 4, 1, None, None))
    db.execute("INSERT INTO mobilization_ticket_memberships VALUES (?,?,?,?,?,?,?,?,?,?)",
               ("m3", "b2", "t1", "u1", 4, None, None, None, None, 1))

    # Event history must reject UPDATE and DELETE.
    db.execute("INSERT INTO ticket_events VALUES (?,?,?,?,?,?,?,?,?,?,?)",
               ("te1", "t1", "TICKET_CREATED", "u1", 1, None, "QUEUED",
                1, "cmd-1", None, None))
    must_fail("Ticket event UPDATE guard", lambda: db.execute(
        "UPDATE ticket_events SET event_type='ALTERED' WHERE ticket_event_id='te1'"))
    must_fail("Ticket event DELETE guard", lambda: db.execute(
        "DELETE FROM ticket_events WHERE ticket_event_id='te1'"))

    db.execute("INSERT INTO mobilization_events VALUES (?,?,?,?,?,?,?,?)",
               ("be1", "b1", "BATCH_CREATED", "u1", 1, 1, None, None))
    must_fail("Batch event UPDATE guard", lambda: db.execute(
        "UPDATE mobilization_events SET event_type='ALTERED' WHERE mobilization_event_id='be1'"))
    must_fail("Batch event DELETE guard", lambda: db.execute(
        "DELETE FROM mobilization_events WHERE mobilization_event_id='be1'"))

    violations = db.execute("PRAGMA foreign_key_check").fetchall()
    assert not violations, f"foreign key violations: {violations}"

    tables = {row[0] for row in db.execute(
        "SELECT name FROM sqlite_master WHERE type='table'")}
    required = {
        "customers", "work_locations", "users", "teams", "team_memberships",
        "user_location_scopes", "tickets", "ticket_claims", "ticket_executions",
        "mobilization_batches", "mobilization_ticket_memberships",
        "ticket_events", "mobilization_events", "attachments", "devices",
        "command_receipts",
    }
    assert required <= tables, f"missing tables: {sorted(required - tables)}"
    assert "ticket_groups" not in tables, "legacy Ticket Group table must not return"

    print("PASS: DDL parses and all schema objects are created.")
    print("PASS: active claim, execution, and Batch membership uniqueness.")
    print("PASS: Ticket and Batch event append-only guards.")
    print("PASS: foreign_key_check returned no violations.")
    print("LIMIT: stock SQLite only; D1/Workers compatibility and quota costs remain unproven.")

if __name__ == "__main__":
    main()
