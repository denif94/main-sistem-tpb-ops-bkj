import { beforeAll, describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";

const db = env.WORK_PACKET_DB;
async function run(sql, values = []) {
  return db.prepare(sql).bind(...values).run();
}
async function first(sql, values = []) {
  return db.prepare(sql).bind(...values).first();
}

const templateSql = "INSERT INTO ticket_work_packet_templates (template_id,ticket_type_id,template_code,template_version,status,schema_json,schema_sha256,created_by,created_at,activated_at,retired_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)";
const packetSql = "INSERT INTO ticket_work_packets (work_packet_id,ticket_id,ticket_type_id,execution_id,template_id,template_version,payload_json,payload_sha256,status,created_by,created_at,updated_at,submitted_at,version) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)";
const attachmentLinkSql = "INSERT INTO ticket_work_packet_attachments (work_packet_attachment_id,work_packet_id,ticket_id,attachment_id,stage_code,item_code,evidence_role,created_at) VALUES (?,?,?,?,?,?,?,?)";

async function insertTemplate(id, typeId, version, status = "DRAFT", code = "GPS-OPS") {
  const activatedAt = status === "ACTIVE" || status === "RETIRED" ? 10 : null;
  const retiredAt = status === "RETIRED" ? 20 : null;
  return run(templateSql, [
    id, typeId, code, version, status,
    JSON.stringify({ schemaVersion: version, stages: [{ code: "INSTALL", items: [{ code: "PHOTO", required: true }] }] }),
    "a".repeat(64), "wp-u1", 1, activatedAt, retiredAt
  ]);
}

async function insertPacket({
  id = "wp-packet-1", ticketId = "wp-t1", ticketTypeId = "wp-type1",
  executionId = "wp-e1", templateId = "wp-template-1",
  templateVersion = 1, payload = { schemaVersion: 1, stages: [{ code: "INSTALL", responses: { PHOTO: true } }] },
  status = "DRAFT", submittedAt = null, createdBy = "wp-u1"
} = {}) {
  return run(packetSql, [
    id, ticketId, ticketTypeId, executionId, templateId, templateVersion,
    typeof payload === "string" ? payload : JSON.stringify(payload),
    "b".repeat(64), status, createdBy, 100, 100, submittedAt, 1
  ]);
}

async function insertAttachment(id, ticketId) {
  return run(
    "INSERT INTO attachments (attachment_id,ticket_id,user_skill_id,uploaded_by,category,object_key,content_sha256,byte_size,media_type,upload_state,created_at,verified_at) VALUES (?,?,NULL,?,?,NULL,?,?,?,'LOCAL_PENDING',100,NULL)",
    [id, ticketId, "wp-u1", "WORK_EVIDENCE", "c".repeat(64), 128, "image/jpeg"]
  );
}

describe("PT TPB Work Packet DDL experiment — isolated local D1", () => {
  beforeAll(async () => {
    await run(
      "INSERT INTO customers (customer_id,customer_code,customer_name,status,created_at,updated_at) VALUES (?,?,?,?,?,?)",
      ["wp-c1", "WP-C1", "Work Packet Synthetic Customer", "ACTIVE", 1, 1]
    );
    await run(
      "INSERT INTO users (user_id,auth_subject,employee_number,display_name,role,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)",
      ["wp-u1", "wp-auth-u1", "WP-EMP-1", "Work Packet Tester", "TECHNICIAN", "ACTIVE", 1, 1]
    );
    await run(
      "INSERT INTO users (user_id,auth_subject,employee_number,display_name,role,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)",
      ["wp-u2", "wp-auth-u2", "WP-EMP-2", "Other Technician", "TECHNICIAN", "ACTIVE", 1, 1]
    );
    await run(
      "INSERT INTO work_locations (work_location_id,customer_id,location_code,location_name,site_name,area_name,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)",
      ["wp-l1", "wp-c1", "WP-L1", "WP Location 1", "WP Site", "WP Area", "ACTIVE", 1, 1]
    );
    await run(
      "INSERT INTO work_locations (work_location_id,customer_id,location_code,location_name,site_name,area_name,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)",
      ["wp-l2", "wp-c1", "WP-L2", "WP Location 2", "WP Site", "WP Area 2", "ACTIVE", 1, 1]
    );
    await run(
      "INSERT INTO ticket_types (ticket_type_id,type_code,type_name,status,created_at,updated_at) VALUES (?,?,?,?,?,?)",
      ["wp-type1", "WP-TYPE-1", "Synthetic GPS Work", "ACTIVE", 1, 1]
    );
    await run(
      "INSERT INTO ticket_types (ticket_type_id,type_code,type_name,status,created_at,updated_at) VALUES (?,?,?,?,?,?)",
      ["wp-type2", "WP-TYPE-2", "Synthetic CCTV Work", "ACTIVE", 1, 1]
    );

    const ticketSql = "INSERT INTO tickets (ticket_id,ticket_ref,customer_id,work_location_id,ticket_type_id,priority,status,summary,created_by,created_at,updated_at,due_at,version,pending_reason_code,revision_reason_code,closed_at,cancelled_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)";
    for (const [ticketId, typeId, locationId] of [
      ["wp-t1", "wp-type1", "wp-l1"],
      ["wp-t2", "wp-type1", "wp-l1"],
      ["wp-t3", "wp-type2", "wp-l2"]
    ]) {
      await run(ticketSql, [
        ticketId, null, "wp-c1", locationId, typeId, "NORMAL", "IN_PROGRESS",
        "Synthetic Work Packet Ticket", "wp-u1", 10, 10, null, 1, null, null, null, null
      ]);
    }
    for (const [claimId, ticketId] of [
      ["wp-c1", "wp-t1"], ["wp-c2", "wp-t2"], ["wp-c3", "wp-t3"]
    ]) {
      await run(
        "INSERT INTO ticket_claims (claim_id,ticket_id,claim_mode,requested_by,assigned_to,state,created_at) VALUES (?,?, 'SELF_CLAIM', ?, ?, 'ACTIVE', 19)",
        [claimId, ticketId, "wp-u1", "wp-u1"]
      );
    }
    for (const [executionId, claimId, ticketId] of [
      ["wp-e1", "wp-c1", "wp-t1"], ["wp-e2", "wp-c2", "wp-t2"], ["wp-e3", "wp-c3", "wp-t3"]
    ]) {
      await run(
        "INSERT INTO ticket_executions (execution_id,claim_id,ticket_id,technician_id,started_by,started_at,ended_at,end_reason_code,version) VALUES (?,?,?,?,?,?,?,?,?)",
        [executionId, claimId, ticketId, "wp-u1", "wp-u1", 20, null, null, 1]
      );
    }
    await insertAttachment("wp-a1", "wp-t1");
    await insertAttachment("wp-a2", "wp-t2");
    await insertAttachment("wp-a3", "wp-t1");
    await insertTemplate("wp-template-1", "wp-type1", 1, "ACTIVE");
    await insertTemplate("wp-template-2", "wp-type1", 2, "DRAFT");
    await insertTemplate("wp-template-3", "wp-type2", 1, "ACTIVE", "CCTV-OPS");
  });

  it("creates the versioned template, packet, and evidence-link tables", async () => {
    const rows = await db.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'ticket_work_packet%' ORDER BY name"
    ).all();
    expect(rows.results.map(row => row.name)).toEqual([
      "ticket_work_packet_attachments",
      "ticket_work_packet_templates",
      "ticket_work_packets"
    ]);
  });

  it("allows one active template per Ticket Type/code and preserves draft versions", async () => {
    await expect(insertTemplate("wp-template-active-duplicate", "wp-type1", 3, "ACTIVE"))
      .rejects.toThrow();
    await insertTemplate("wp-template-draft-3", "wp-type1", 3, "DRAFT");
    const count = await first(
      "SELECT COUNT(*) AS n FROM ticket_work_packet_templates WHERE ticket_type_id=? AND template_code=?",
      ["wp-type1", "GPS-OPS"]
    );
    expect(count.n).toBe(3);
  });

  it("keeps activated template schemas immutable and prevents deleting activated versions", async () => {
    await insertTemplate("wp-template-archive", "wp-type2", 2, "ACTIVE", "CCTV-ARCHIVE");
    await expect(run(
      "UPDATE ticket_work_packet_templates SET schema_json=? WHERE template_id=?",
      [JSON.stringify({ changed: true }), "wp-template-1"]
    )).rejects.toThrow(/ACTIVE_WORK_PACKET_TEMPLATE_IMMUTABLE/);
    await expect(run(
      "DELETE FROM ticket_work_packet_templates WHERE template_id=?",
      ["wp-template-1"]
    )).rejects.toThrow(/ACTIVATED_WORK_PACKET_TEMPLATE_CANNOT_BE_DELETED/);
    await run(
      "UPDATE ticket_work_packet_templates SET status='RETIRED',retired_at=200 WHERE template_id=?",
      ["wp-template-archive"]
    );
    await expect(run(
      "UPDATE ticket_work_packet_templates SET status='ACTIVE',retired_at=NULL WHERE template_id=?",
      ["wp-template-archive"]
    )).rejects.toThrow(/RETIRED_WORK_PACKET_TEMPLATE_IMMUTABLE/);
  });

  it("requires an ACTIVE template, active execution ownership, and DRAFT status when creating a packet", async () => {
    await expect(insertPacket({
      id: "wp-packet-draft-template", executionId: "wp-e2", ticketId: "wp-t2",
      templateId: "wp-template-2", templateVersion: 2
    })).rejects.toThrow(/WORK_PACKET_EXECUTION_OR_TEMPLATE_NOT_ACTIVE/);
    await expect(insertPacket({
      id: "wp-packet-wrong-owner", executionId: "wp-e2", ticketId: "wp-t2",
      createdBy: "wp-u2"
    })).rejects.toThrow();
    await expect(insertPacket({
      id: "wp-packet-direct-submit", executionId: "wp-e2", ticketId: "wp-t2",
      status: "SUBMITTED", submittedAt: 120
    })).rejects.toThrow(/WORK_PACKET_EXECUTION_OR_TEMPLATE_NOT_ACTIVE/);
  });

  it("stores one bounded JSON snapshot per Ticket execution and reports D1 row cost", async () => {
    const result = await insertPacket();
    expect(result.meta?.changes).toBe(1);
    const packet = await first("SELECT status,payload_json,payload_sha256,version FROM ticket_work_packets WHERE work_packet_id=?", ["wp-packet-1"]);
    expect(packet.status).toBe("DRAFT");
    expect(JSON.parse(packet.payload_json).stages[0].code).toBe("INSTALL");
    expect(packet.payload_sha256).toBe("b".repeat(64));
    expect(packet.version).toBe(1);
    console.log("WORK_PACKET_DDL_COST", JSON.stringify({
      simulation: "local Workers D1-compatible DDL experiment; not hosted D1",
      packetInsert: { rowsRead: result.meta?.rows_read ?? null, rowsWritten: result.meta?.rows_written ?? null },
      payloadBytes: new TextEncoder().encode(packet.payload_json).byteLength
    }));
  });

  it("rejects a second packet for the same execution, cross-Ticket execution, and mismatched template type", async () => {
    await expect(insertPacket({ id: "wp-packet-duplicate" })).rejects.toThrow();
    await expect(insertPacket({
      id: "wp-packet-cross-execution", ticketId: "wp-t1", ticketTypeId: "wp-type1",
      executionId: "wp-e2"
    })).rejects.toThrow();
    await expect(insertPacket({
      id: "wp-packet-wrong-template", ticketId: "wp-t1", ticketTypeId: "wp-type1",
      executionId: "wp-e1", templateId: "wp-template-3"
    })).rejects.toThrow();
  });

  it("rejects invalid JSON and payloads larger than the 256 KiB API bound", async () => {
    await expect(insertPacket({
      id: "wp-packet-invalid-json", executionId: "wp-e2", ticketId: "wp-t2",
      payload: "{not-json"
    })).rejects.toThrow();
    const oversized = JSON.stringify({ note: "x".repeat(262200) });
    await expect(insertPacket({
      id: "wp-packet-oversized", executionId: "wp-e2", ticketId: "wp-t2",
      payload: oversized
    })).rejects.toThrow();
  });

  it("links evidence only to the same Ticket and prevents changes after packet submission", async () => {
    await insertPacket({ id: "wp-packet-link", executionId: "wp-e2", ticketId: "wp-t2" });
    const attachmentMetadataResult = await insertAttachment("wp-a4", "wp-t2");
    const linkResult = await run(attachmentLinkSql, [
      "wp-link-1", "wp-packet-link", "wp-t2", "wp-a4", "INSTALL", "PHOTO", "STEP_PHOTO", 120
    ]);
    expect(linkResult.meta?.changes).toBe(1);
    console.log("WORK_PACKET_EVIDENCE_DDL_COST", JSON.stringify({
      simulation: "local Workers D1-compatible DDL experiment; not hosted D1",
      attachmentMetadataInsert: {
        rowsRead: attachmentMetadataResult.meta?.rows_read ?? null,
        rowsWritten: attachmentMetadataResult.meta?.rows_written ?? null
      },
      packetAttachmentLinkInsert: {
        rowsRead: linkResult.meta?.rows_read ?? null,
        rowsWritten: linkResult.meta?.rows_written ?? null
      }
    }));
    await expect(run(attachmentLinkSql, [
      "wp-link-cross-ticket", "wp-packet-link", "wp-t2", "wp-a1", "INSTALL", "PHOTO", "STEP_PHOTO", 121
    ])).rejects.toThrow();
    await expect(run(attachmentLinkSql, [
      "wp-link-duplicate", "wp-packet-link", "wp-t2", "wp-a4", "INSTALL", "PHOTO", "STEP_PHOTO", 122
    ])).rejects.toThrow();

    await run(
      "UPDATE ticket_work_packets SET status='SUBMITTED',submitted_at=130,updated_at=130,version=version+1 WHERE work_packet_id=?",
      ["wp-packet-link"]
    );
    await expect(run(
      "UPDATE ticket_work_packets SET payload_json=?,updated_at=140,version=version+1 WHERE work_packet_id=?",
      [JSON.stringify({ altered: true }), "wp-packet-link"]
    )).rejects.toThrow(/SUBMITTED_WORK_PACKET_IMMUTABLE/);
    await expect(run(attachmentLinkSql, [
      "wp-link-after-submit", "wp-packet-link", "wp-t2", "wp-a3", "INSTALL", "PHOTO", "STEP_PHOTO", 141
    ])).rejects.toThrow(/WORK_PACKET_NOT_DRAFT/);
    await expect(run(
      "DELETE FROM ticket_work_packet_attachments WHERE work_packet_attachment_id=?",
      ["wp-link-1"]
    )).rejects.toThrow(/SUBMITTED_WORK_PACKET_ATTACHMENTS_IMMUTABLE/);

    // Updating a link must not bypass the INSERT guard by moving it to a submitted packet.
    await insertPacket({ id: "wp-packet-submitted-target", executionId: "wp-e3", ticketId: "wp-t3",
      ticketTypeId: "wp-type2", templateId: "wp-template-3" });
    await run(
      "UPDATE ticket_work_packets SET status='SUBMITTED',submitted_at=150,updated_at=150,version=version+1 WHERE work_packet_id=?",
      ["wp-packet-submitted-target"]
    );
    await run(
      "INSERT INTO ticket_work_packet_attachments (work_packet_attachment_id,work_packet_id,ticket_id,attachment_id,stage_code,item_code,evidence_role,created_at) VALUES (?,?,?,?,?,?,?,?)",
      ["wp-link-source", "wp-packet-1", "wp-t1", "wp-a1", "INSTALL", "PHOTO", "STEP_PHOTO", 151]
    );
    await expect(run(
      "UPDATE ticket_work_packet_attachments SET work_packet_id=?,ticket_id=?,attachment_id=? WHERE work_packet_attachment_id=?",
      ["wp-packet-submitted-target", "wp-t3", "wp-a2", "wp-link-source"]
    )).rejects.toThrow(/WORK_PACKET_ATTACHMENT_UPDATE_REQUIRES_DRAFT_TARGET/);
  });
  it("measures 150 daily Work Packets and 300 evidence links in 10 concurrent waves", async () => {
    const metrics = {
      packetAndLinkSubmit: { rowsRead: 0, rowsWritten: 0, statements: 0 },
      attachmentMetadata: { rowsRead: 0, rowsWritten: 0, statements: 0 },
      ticketInsertWithWorkPacketIndexes: { rowsRead: 0, rowsWritten: 0, statements: 0 },
      executionInsertWithWorkPacketIndexes: { rowsRead: 0, rowsWritten: 0, statements: 0 }
    };
    const actors = [{ user: "wp-u1" }, { user: "wp-u2" }, ...Array.from({ length: 8 }, (_, i) => ({ user: "wp-daily-user-" + (i + 3) }))];
    for (let i = 2; i < actors.length; i++) {
      const user = actors[i].user;
      await run(
        "INSERT INTO users (user_id,auth_subject,employee_number,display_name,role,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)",
        [user, "auth-" + user, "WP-DAILY-" + i, "Daily WP Technician " + i, "TECHNICIAN", "ACTIVE", 1, 1]
      );
    }
    const add = (target, result) => {
      target.rowsRead += Number(result.meta?.rows_read ?? 0);
      target.rowsWritten += Number(result.meta?.rows_written ?? 0);
      target.statements += 1;
    };
    for (let wave = 0; wave < 15; wave++) {
      await Promise.all(Array.from({ length: 10 }, async (_, actorIndex) => {
        const n = wave * 10 + actorIndex + 1;
        const ticketId = "wp-daily-ticket-" + String(n).padStart(4, "0");
        const claimId = "wp-daily-claim-" + String(n).padStart(4, "0");
        const executionId = "wp-daily-execution-" + String(n).padStart(4, "0");
        const packetId = "wp-daily-packet-" + String(n).padStart(4, "0");
        const actor = actors[(n - 1) % actors.length];
        const at = 1000 + n * 10;
        add(metrics.ticketInsertWithWorkPacketIndexes, await run(
          "INSERT INTO tickets (ticket_id,ticket_ref,customer_id,work_location_id,ticket_type_id,priority,status,summary,created_by,created_at,updated_at,due_at,version,pending_reason_code,revision_reason_code,closed_at,cancelled_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
          [ticketId, null, "wp-c1", "wp-l1", "wp-type1", "NORMAL", "IN_PROGRESS", "Daily Work Packet Ticket " + n, actor.user, at, at, null, 1, null, null, null, null]
        ));
        await run(
          "INSERT INTO ticket_claims (claim_id,ticket_id,claim_mode,requested_by,assigned_to,state,created_at) VALUES (?,?, 'SELF_CLAIM', ?, ?, 'ACTIVE', ?)",
          [claimId, ticketId, actor.user, actor.user, at + 1]
        );
        add(metrics.executionInsertWithWorkPacketIndexes, await run(
          "INSERT INTO ticket_executions (execution_id,claim_id,ticket_id,technician_id,started_by,started_at,ended_at,end_reason_code,version) VALUES (?,?,?,?,?,?,NULL,NULL,1)",
          [executionId, claimId, ticketId, actor.user, actor.user, at + 2]
        ));

        add(metrics.packetAndLinkSubmit, await insertPacket({
          id: packetId, ticketId, ticketTypeId: "wp-type1",
          executionId, templateId: "wp-template-1", templateVersion: 1, createdBy: actor.user
        }));

        const attachmentIds = [1, 2].map(e => "wp-daily-attachment-" + e + "-" + String(n).padStart(4, "0"));
        const attachmentResults = await db.batch(attachmentIds.map(attachmentId =>
          db.prepare(
            "INSERT INTO attachments (attachment_id,ticket_id,user_skill_id,uploaded_by,category,object_key,content_sha256,byte_size,media_type,upload_state,created_at,verified_at) VALUES (?,?,NULL,?,?,NULL,?,?,?,'LOCAL_PENDING',?,NULL)"
          ).bind(attachmentId, ticketId, actor.user, "WORK_EVIDENCE", "c".repeat(64), 128000, "image/jpeg", at + 3)
        ));
        for (const result of attachmentResults) add(metrics.attachmentMetadata, result);

        const linkResults = await db.batch(attachmentIds.map((attachmentId, e) =>
          db.prepare(attachmentLinkSql).bind(
            "wp-daily-link-" + (e + 1) + "-" + String(n).padStart(4, "0"),
            packetId, ticketId, attachmentId, "INSTALL", "PHOTO", "STEP_PHOTO", at + 4
          )
        ));
        for (const result of linkResults) add(metrics.packetAndLinkSubmit, result);

        add(metrics.packetAndLinkSubmit, await run(
          "UPDATE ticket_work_packets SET status='SUBMITTED',submitted_at=?,updated_at=?,version=version+1 WHERE work_packet_id=? AND status='DRAFT'",
          [at + 5, at + 5, packetId]
        ));
      }));
    }
    const counts = await Promise.all([
      first("SELECT COUNT(*) AS n FROM ticket_work_packets WHERE work_packet_id LIKE 'wp-daily-packet-%' AND status='SUBMITTED'"),
      first("SELECT COUNT(*) AS n FROM ticket_work_packet_attachments WHERE work_packet_attachment_id LIKE 'wp-daily-link-%'"),
      first("SELECT COUNT(*) AS n FROM attachments WHERE attachment_id LIKE 'wp-daily-attachment-%'")
    ]);
    expect(counts[0].n).toBe(150);
    expect(counts[1].n).toBe(300);
    expect(counts[2].n).toBe(300);
    console.log("WORK_PACKET_DAILY_REPLAY", JSON.stringify({
      mode: "isolated local Workers D1-compatible Work Packet schema experiment; not hosted D1",
      workload: { packets: 150, concurrentWaves: 15, distinctTechnicianActors: 10, concurrentActorsPerWave: 10, evidenceLinks: 300, attachmentMetadata: 300 },
      results: { ...metrics, submittedPackets: counts[0].n, evidenceLinks: counts[1].n, attachmentMetadataRows: counts[2].n },
      caveat: "Attachment metadata is measured separately from packet/link/submit operations because the primary Ticket replay already includes 300 metadata rows; combine only the incremental index/write delta, not the full metadata cost twice."
    }));
  }, 300000);

});
