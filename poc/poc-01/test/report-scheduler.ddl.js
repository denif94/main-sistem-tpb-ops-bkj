import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { createReportSchedule, updateReportSchedule, generateCurrentRecurringReportTickets, getWitaReportPeriod } from "../src/report-scheduler.js";
const db=env.DDL_DB;
async function run(sql,values=[]){return db.prepare(sql).bind(...values).run();}
async function first(sql,values=[]){return db.prepare(sql).bind(...values).first();}
async function seedSchedule(id,frequency,startDate,endDate){
  const owner="rpt-owner-"+id, verifier="rpt-supervisor-"+id;
  await db.batch([
    db.prepare("INSERT INTO customers (customer_id,customer_code,customer_name,status,created_at,updated_at) VALUES ('rpt-customer','RPT-CUST','Report Test Customer','ACTIVE',1,1) ON CONFLICT(customer_id) DO NOTHING"),
    db.prepare("INSERT INTO users (user_id,auth_subject,display_name,role,status,created_at,updated_at) VALUES (?,?,?,'TECHNICIAN','ACTIVE',1,1)").bind(owner,"auth-"+owner,"Report Creator"),
    db.prepare("INSERT INTO users (user_id,auth_subject,display_name,role,status,created_at,updated_at) VALUES (?,?,?,'SUPERVISOR','ACTIVE',1,1)").bind(verifier,"auth-"+verifier,"Report Supervisor"),
    db.prepare("INSERT INTO ticket_types (ticket_type_id,type_code,type_name,status,created_at,updated_at) VALUES (?,?,?,'ACTIVE',1,1) ON CONFLICT(ticket_type_id) DO NOTHING").bind("report-type","REPORT","Report Ticket"),
    db.prepare("INSERT INTO report_schedules (schedule_id,customer_id,schedule_name,report_type,title_template,frequency,start_date,end_date,requestor_name,requestor_contact,request_source,report_scope,owner_user_id,verifier_user_id,default_processor_user_id,status,current_version,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL,'ACTIVE',1,1,1)")
      .bind(id,"rpt-customer","Schedule "+id,"DAILY_OPERATIONS","Report {period_start} to {period_end}",frequency,startDate,endDate,"PT TPB",null,"INTERNAL","All active sites",owner,verifier)
  ]);
  await run("INSERT INTO report_schedule_versions (schedule_id,version,customer_id,schedule_name,report_type,title_template,frequency,start_date,end_date,requestor_name,requestor_contact,request_source,report_scope,owner_user_id,verifier_user_id,default_processor_user_id,status,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL,'ACTIVE',?,1)",[id,1,"rpt-customer","Schedule "+id,"DAILY_OPERATIONS","Report {period_start} to {period_end}",frequency,startDate,endDate,"PT TPB",null,"INTERNAL","All active sites",owner,verifier,owner]);
  return {owner,verifier};
}
describe("PT TPB recurring Report scheduler — local D1-compatible",()=>{
  it("normalizes WITA daily, weekly and monthly periods",()=>{
    expect(getWitaReportPeriod("DAILY","2026-12-27")).toEqual({start:"2026-12-27",end:"2026-12-27"});
    expect(getWitaReportPeriod("WEEKLY","2026-12-24")).toEqual({start:"2026-12-21",end:"2026-12-27"});
    expect(getWitaReportPeriod("MONTHLY","2026-12-24")).toEqual({start:"2026-12-01",end:"2026-12-31"});
  });
  it("generates current period midday, skips catch-up and is idempotent",async()=>{
    await seedSchedule("rpt-daily","DAILY","2026-12-20","2026-12-24");
    const now=Date.parse("2026-12-24T04:00:00Z");
    const result=await generateCurrentRecurringReportTickets(db,now);
    expect(result).toMatchObject({businessTimezone:"Asia/Makassar",businessDate:"2026-12-24",eligible:1,generated:1});
    const detail=await first("SELECT d.*,t.ticket_ref,t.customer_id,t.work_location_id,t.status FROM report_ticket_details d JOIN tickets t ON t.ticket_id=d.ticket_id WHERE d.schedule_id=?",["rpt-daily"]);
    expect(detail.period_start_date).toBe("2026-12-24"); expect(detail.period_end_date).toBe("2026-12-24");
    expect(detail.customer_id).toBe("rpt-customer"); expect(detail.work_location_id).toBeNull(); expect(detail.status).toBe("QUEUED");
    expect(detail.ticket_ref).toMatch(/^TPB-TKT-2026-[0-9]{6}$/);
    expect((await first("SELECT role FROM users WHERE user_id=?",[detail.verifier_user_id])).role).toBe("SUPERVISOR");
    expect((await generateCurrentRecurringReportTickets(db,now)).generated).toBe(0);
    expect(Number((await first("SELECT COUNT(*) AS n FROM report_schedule_periods WHERE schedule_id=?",["rpt-daily"])).n)).toBe(1);
  });
  it("generates a Daily schedule on Sunday without weekday filtering",async()=>{
    await seedSchedule("rpt-sunday","DAILY","2026-12-27","2026-12-27");
    const result=await generateCurrentRecurringReportTickets(db,Date.parse("2026-12-26T16:00:00Z"));
    expect(result.generated).toBe(1);
    const row=await first("SELECT period_start_date FROM report_ticket_details WHERE schedule_id=?",["rpt-sunday"]);
    expect(row.period_start_date).toBe("2026-12-27");
  });
  it("generates weekly and monthly schedules once for their current WITA period",async()=>{
    await seedSchedule("rpt-weekly","WEEKLY","2026-12-24","2026-12-24"); await seedSchedule("rpt-monthly","MONTHLY","2026-12-24","2026-12-24");
    const result=await generateCurrentRecurringReportTickets(db,Date.parse("2026-12-24T04:00:00Z"));
    expect(result.generated).toBe(2);
    const rows=await db.prepare("SELECT schedule_id,period_start_date,period_end_date FROM report_ticket_details WHERE schedule_id IN ('rpt-weekly','rpt-monthly') ORDER BY schedule_id").all();
    expect(rows.results).toEqual([{schedule_id:"rpt-monthly",period_start_date:"2026-12-01",period_end_date:"2026-12-31"},{schedule_id:"rpt-weekly",period_start_date:"2026-12-21",period_end_date:"2026-12-27"}]);
  });
});
