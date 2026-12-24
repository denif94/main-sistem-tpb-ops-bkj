import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { compactExpiredCommandReceipts } from "../src/receipt-retention.js";
const db=env.DDL_DB;
async function run(sql,values=[]){return db.prepare(sql).bind(...values).run();}
async function first(sql,values=[]){return db.prepare(sql).bind(...values).first();}
describe("PT TPB 30-day receipt compaction gate",()=>{
  it("refuses compaction until a recent Google Drive backup is restore-verified, then preserves permanent tombstone identity",async()=>{
    const now=Date.parse("2026-12-24T04:00:00Z"), created=now-31*24*60*60*1000;
    const user="receipt-retention-user",device="receipt-retention-device",receipt="receipt-retention-row";
    await db.batch([
      db.prepare("INSERT INTO users (user_id,auth_subject,display_name,role,status,created_at,updated_at) VALUES (?,?,?,'TECHNICIAN','ACTIVE',1,1)").bind(user,"auth-"+user,"Receipt User"),
      db.prepare("INSERT INTO devices (device_id,user_id,device_label,status,registered_at) VALUES (?,?,?,'ACTIVE',1)").bind(device,user,"Retention Test Device"),
      db.prepare("INSERT INTO command_receipts (receipt_id,actor_user_id,device_id,command_id,command_type,payload_sha256,outcome,entity_type,entity_id,response_json,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
        .bind(receipt,user,device,"retention-command-1","SUBMIT_PENDING","a".repeat(64),"ACCEPTED","TICKET","ticket-retention","{\"accepted\":true}",created)
    ]);
    const blocked=await compactExpiredCommandReceipts(db,now);
    expect(blocked).toMatchObject({compacted:0,blocked:"NO_RECENT_RESTORE_VERIFIED_GOOGLE_DRIVE_BACKUP"});
    expect((await first("SELECT response_compacted_at,response_json FROM command_receipts WHERE receipt_id=?",[receipt])).response_compacted_at).toBeNull();

    await run("INSERT INTO backup_runs (backup_id,provider,object_id,snapshot_at,started_at,completed_at,verified_at,restore_verified_at,snapshot_sha256,size_bytes,status) VALUES (?,'GOOGLE_DRIVE','drive-file-123',?,?,?,?,?,?,1024,'RESTORE_VERIFIED')",
      ["backup-retention-1",now-60000,now-70000,now-50000,now-40000,now-30000,"b".repeat(64)]);
    const result=await compactExpiredCommandReceipts(db,now);
    expect(result).toMatchObject({compacted:1,backupId:"backup-retention-1"});
    const row=await first("SELECT actor_user_id,device_id,command_id,payload_sha256,outcome,response_json,response_compacted_at FROM command_receipts WHERE receipt_id=?",[receipt]);
    expect(row).toMatchObject({actor_user_id:user,device_id:device,command_id:"retention-command-1",payload_sha256:"a".repeat(64),outcome:"ACCEPTED",response_compacted_at:now});
    expect(JSON.parse(row.response_json)).toMatchObject({compacted:true,replay_state:"DETAIL_EXPIRED",command_id:"retention-command-1"});
    expect((await compactExpiredCommandReceipts(db,now)).compacted).toBe(0);
  });
});
