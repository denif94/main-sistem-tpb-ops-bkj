import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { runDailyPendingTransitions, AUTO_PENDING_REASON } from "../src/daily-pending-scheduler.js";
const db=env.DDL_DB;
async function run(sql,values=[]){return db.prepare(sql).bind(...values).run();}
async function first(sql,values=[]){return db.prepare(sql).bind(...values).first();}
async function seedTicket(ticketId,status,suffix,withClaim,withExecution=false){
  const customer="auto-c-"+suffix,user="auto-u-"+suffix,location="auto-l-"+suffix,type="auto-type-"+suffix;
  await db.batch([
    db.prepare("INSERT INTO customers (customer_id,customer_code,customer_name,status,created_at,updated_at) VALUES (?,?,?,'ACTIVE',1,1)").bind(customer,"AUTO-"+suffix,"Auto Pending Customer"),
    db.prepare("INSERT INTO users (user_id,auth_subject,display_name,role,status,created_at,updated_at) VALUES (?,?,?,'TECHNICIAN','ACTIVE',1,1)").bind(user,"auto-auth-"+suffix,"Auto Pending User"),
    db.prepare("INSERT INTO work_locations (work_location_id,customer_id,location_code,location_name,status,created_at,updated_at) VALUES (?,?,?,?,'ACTIVE',1,1)").bind(location,customer,"AUTO-"+suffix,"Auto Pending Location"),
    db.prepare("INSERT INTO ticket_types (ticket_type_id,type_code,type_name,status,created_at,updated_at) VALUES (?,?,?,'ACTIVE',1,1)").bind(type,"AUTO-"+suffix,"Auto Pending Type"),
    db.prepare("INSERT INTO tickets (ticket_id,customer_id,work_location_id,ticket_type_id,priority,status,summary,created_by,created_at,updated_at,version,pending_reason_code,closed_at,cancelled_at) VALUES (?,?,?,?,?,?,?,?,1,1,1,?,?,?)").bind(ticketId,customer,location,type,"NORMAL",status,"Auto pending fixture",user,status==="PENDING"?"EXISTING_PENDING":null,status==="CLOSED"?2:null,status==="CANCELLED"?2:null)
  ]);
  if(withClaim) await run("INSERT INTO ticket_claims (claim_id,ticket_id,claim_mode,requested_by,assigned_to,state,created_at) VALUES (?,?,'SELF_CLAIM',?,?, 'ACTIVE',1)",["auto-claim-"+suffix,ticketId,user,user]);
  if(withExecution) await run("INSERT INTO ticket_executions (execution_id,claim_id,ticket_id,technician_id,started_by,started_at) VALUES (?,?,?,?,?,1)",["auto-exec-"+suffix,"auto-claim-"+suffix,ticketId,user,user]);
  return user;
}
describe("PT TPB automatic WITA day-boundary pending — local D1-compatible",()=>{
  it("transitions claimed QUEUED and active IN_PROGRESS only, preserving Batch and waiting/terminal states",async()=>{
    const user=await seedTicket("auto-t-inprogress","IN_PROGRESS","ip",true,true);
    await seedTicket("auto-t-claimed","QUEUED","claimed",true,false);
    await seedTicket("auto-t-unclaimed","QUEUED","unclaimed",false,false);
    await seedTicket("auto-t-pending","PENDING","pending",false,false);
    await seedTicket("auto-t-verification","AWAITING_VERIFICATION","verify",false,false);
    await seedTicket("auto-t-closed","CLOSED","closed",false,false);
    await seedTicket("auto-t-cancelled","CANCELLED","cancelled",false,false);
    await run("INSERT INTO teams (team_id,team_code,team_name,status,created_at,updated_at) VALUES ('auto-team','AUTO-TEAM','Auto Team','ACTIVE',1,1)");
    await run("INSERT INTO mobilization_batches (batch_id,customer_id,work_location_id,team_id,pic_user_id,status,origin_code,return_point_code,created_by,created_at,updated_at,version) VALUES ('auto-batch','auto-c-ip','auto-l-ip','auto-team',?,'OPEN','BASE','BASE',?,1,1,1)",[user,user]);
    await run("INSERT INTO mobilization_ticket_memberships (membership_id,batch_id,ticket_id,attached_by,attached_at) VALUES ('auto-membership','auto-batch','auto-t-inprogress',?,1)",[user]);
    const now=Date.parse("2026-12-23T16:00:00.000Z");
    const result=await runDailyPendingTransitions(db,now);
    expect(result).toMatchObject({businessTimezone:"Asia/Makassar",businessDate:"2026-12-24",eligible:2,transitioned:2});
    const a=await first("SELECT status,version,pending_reason_code FROM tickets WHERE ticket_id='auto-t-inprogress'");
    const b=await first("SELECT status,pending_reason_code FROM tickets WHERE ticket_id='auto-t-claimed'");
    expect(a.status).toBe("PENDING"); expect(a.pending_reason_code).toBe(AUTO_PENDING_REASON); expect(Number(a.version)).toBe(2);
    expect(b.status).toBe("PENDING"); expect(b.pending_reason_code).toBe(AUTO_PENDING_REASON);
    const claims=await first("SELECT COUNT(*) AS n FROM ticket_claims WHERE ticket_id IN ('auto-t-inprogress','auto-t-claimed') AND state='ACTIVE'");
    const exec=await first("SELECT ended_at,end_reason_code FROM ticket_executions WHERE ticket_id='auto-t-inprogress'");
    expect(Number(claims.n)).toBe(0); expect(exec.end_reason_code).toBe(AUTO_PENDING_REASON);
    const events=await db.prepare("SELECT ticket_id,actor_user_id,actor_kind,new_status FROM ticket_events WHERE event_type='AUTO_PENDING_DAY_BOUNDARY' ORDER BY ticket_id").all();
    expect(events.results).toHaveLength(2); expect(events.results.every(x=>x.actor_user_id===null&&x.actor_kind==="SYSTEM"&&x.new_status==="PENDING")).toBe(true);
    const unchanged=await db.prepare("SELECT ticket_id,status FROM tickets WHERE ticket_id IN ('auto-t-unclaimed','auto-t-pending','auto-t-verification','auto-t-closed','auto-t-cancelled') ORDER BY ticket_id").all();
    expect(unchanged.results.map(x=>x.status)).toEqual(["CANCELLED","CLOSED","PENDING","QUEUED","AWAITING_VERIFICATION"]);
    const batch=await first("SELECT status FROM mobilization_batches WHERE batch_id='auto-batch'");
    const membership=await first("SELECT ended_at FROM mobilization_ticket_memberships WHERE membership_id='auto-membership'");
    expect(batch.status).toBe("OPEN"); expect(membership.ended_at).toBeNull();
    expect((await runDailyPendingTransitions(db,now)).transitioned).toBe(0);
    expect(Number((await first("SELECT COUNT(*) AS n FROM ticket_events WHERE event_type='AUTO_PENDING_DAY_BOUNDARY'")).n)).toBe(2);
  });
});