import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { createReportSchedule, updateReportSchedule } from "../src/report-scheduler.js";
const db=env.DDL_DB;
async function first(sql,values=[]){return db.prepare(sql).bind(...values).first();}
describe("PT TPB Report schedule ownership and versioning",()=>{
  it("creates an owned schedule and generates its current period immediately",async()=>{
    const owner="rpt-service-owner", verifier="rpt-service-supervisor";
    await db.batch([
      db.prepare("INSERT INTO customers (customer_id,customer_code,customer_name,status,created_at,updated_at) VALUES ('rpt-service-customer','RPT-SERVICE','Report Service Customer','ACTIVE',1,1) ON CONFLICT(customer_id) DO NOTHING"),
      db.prepare("INSERT INTO users (user_id,auth_subject,display_name,role,status,created_at,updated_at) VALUES (?,?,?,'TECHNICIAN','ACTIVE',1,1)").bind(owner,"auth-"+owner,"Creator"),
      db.prepare("INSERT INTO users (user_id,auth_subject,display_name,role,status,created_at,updated_at) VALUES (?,?,?,'SUPERVISOR','ACTIVE',1,1)").bind(verifier,"auth-"+verifier,"Verifier"),
      db.prepare("INSERT INTO ticket_types (ticket_type_id,type_code,type_name,status,created_at,updated_at) VALUES ('report-type','REPORT','Report Ticket','ACTIVE',1,1) ON CONFLICT(ticket_type_id) DO NOTHING")
    ]);
    const now=Date.parse("2026-12-24T04:00:00Z");
    const created=await createReportSchedule(db,{
      scheduleId:"rpt-service-created",customerId:"rpt-service-customer",scheduleName:"Noon report",reportType:"DAILY_OPERATIONS",
      titleTemplate:"Daily report {period_start}",frequency:"DAILY",startDate:"2026-12-24",endDate:"2026-12-24",
      requestorName:"PT TPB",requestSource:"INTERNAL",reportScope:"All sites",verifierUserId:verifier
    },{userId:owner,role:"TECHNICIAN"},now);
    expect(created).toMatchObject({scheduleId:"rpt-service-created",version:1,generation:{generated:1}});
    const schedule=await first("SELECT owner_user_id,current_version,status FROM report_schedules WHERE schedule_id='rpt-service-created'");
    expect(schedule).toMatchObject({owner_user_id:owner,current_version:1,status:"ACTIVE"});
    const updated=await updateReportSchedule(db,{scheduleId:"rpt-service-created",expectedVersion:1,patch:{status:"PAUSED"}},{userId:owner},now+1000);
    expect(updated).toMatchObject({version:2,generation:{generated:0}});
    await expect(updateReportSchedule(db,{scheduleId:"rpt-service-created",expectedVersion:2,patch:{status:"ACTIVE"}},{userId:"other-user"},now+2000)).rejects.toThrow("REPORT_SCHEDULE_OWNER_ONLY");
    expect(Number((await first("SELECT COUNT(*) AS n FROM report_schedule_versions WHERE schedule_id='rpt-service-created'")).n)).toBe(2);
  });
});
