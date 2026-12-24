import { allocateOnlineReference } from "./reference-allocation.js";
import { getWitaDateKey } from "./wita-time.js";

function addDays(dateKey, delta) {
  const [y,m,d] = dateKey.split("-").map(Number);
  const date = new Date(Date.UTC(y,m-1,d+delta));
  return date.getUTCFullYear()+"-"+String(date.getUTCMonth()+1).padStart(2,"0")+"-"+String(date.getUTCDate()).padStart(2,"0");
}

export function getWitaReportPeriod(frequency, dateKey) {
  const [year,month,day] = dateKey.split("-").map(Number);
  if (frequency === "DAILY") return { start:dateKey, end:dateKey };
  if (frequency === "WEEKLY") {
    const weekday = new Date(Date.UTC(year,month-1,day)).getUTCDay();
    const mondayOffset = (weekday+6)%7;
    const start = addDays(dateKey,-mondayOffset);
    return { start, end:addDays(start,6) };
  }
  if (frequency === "MONTHLY") {
    const start = year+"-"+String(month).padStart(2,"0")+"-01";
    const lastDay = new Date(Date.UTC(year,month,0)).getUTCDate();
    return { start, end:year+"-"+String(month).padStart(2,"0")+"-"+String(lastDay).padStart(2,"0") };
  }
  throw new TypeError("Unsupported Report schedule frequency");
}

async function deterministicTicketId(scheduleId, version, period) {
  const input = scheduleId+"|"+version+"|"+period.start+"|"+period.end;
  const digest = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(input));
  const hex = Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
  return "report-"+hex.slice(0,40);
}

function renderTitle(template, period) {
  return String(template).replaceAll("{period_start}",period.start).replaceAll("{period_end}",period.end);
}

export async function generateCurrentRecurringReportTickets(db, nowMs) {
  if (!db || !Number.isSafeInteger(nowMs) || nowMs<0) throw new TypeError("D1 binding and valid epoch milliseconds are required");
  const today = getWitaDateKey(nowMs);
  const schedules = await db.prepare("SELECT * FROM report_schedules WHERE status='ACTIVE' AND start_date<=? AND (end_date IS NULL OR end_date>=?) ORDER BY schedule_id").bind(today,today).all();
  if (!(schedules.results||[]).length) return { businessTimezone:"Asia/Makassar",businessDate:today,eligible:0,generated:0 };
  const reportType = await db.prepare("SELECT ticket_type_id FROM ticket_types WHERE type_code='REPORT' AND status='ACTIVE' LIMIT 1").first();
  if (!reportType) throw new Error("ACTIVE_REPORT_TICKET_TYPE_NOT_CONFIGURED");
  let generated=0;
  for (const schedule of schedules.results) {
    const period=getWitaReportPeriod(schedule.frequency,today);
    const existing=await db.prepare("SELECT ticket_id FROM report_schedule_periods WHERE schedule_id=? AND period_start_date=? AND period_end_date=?").bind(schedule.schedule_id,period.start,period.end).first();
    if(existing) continue;
    const ticketId=await deterministicTicketId(schedule.schedule_id,schedule.current_version,period);
    const ticketRef=await allocateOnlineReference(db,"TICKET",Number(period.start.slice(0,4)));
    const summary=renderTitle(schedule.title_template,period);
    const commandId="REPORT_SCHEDULE_PERIOD:"+schedule.schedule_id+":"+period.start+":"+period.end;
    const statements=[
      db.prepare("INSERT OR IGNORE INTO tickets (ticket_id,ticket_ref,customer_id,work_location_id,vehicle_id,ticket_type_id,priority,status,summary,created_by,created_at,updated_at,due_at,version,pending_reason_code,revision_reason_code,closed_at,cancelled_at) VALUES (?,?,?,NULL,NULL,?,'NORMAL','QUEUED',?,?,?,?,NULL,1,NULL,NULL,NULL,NULL)")
        .bind(ticketId,ticketRef,schedule.customer_id,reportType.ticket_type_id,summary,schedule.owner_user_id,nowMs,nowMs),
      db.prepare("INSERT OR IGNORE INTO report_ticket_details (ticket_id,report_type,period_start_date,period_end_date,requestor_name,requestor_contact,request_source,report_scope,verifier_user_id,schedule_id,schedule_version,default_processor_user_id,created_at) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,? FROM tickets WHERE ticket_id=? AND changes()=1")
        .bind(ticketId,schedule.report_type,period.start,period.end,schedule.requestor_name,schedule.requestor_contact,schedule.request_source,schedule.report_scope,schedule.verifier_user_id,schedule.schedule_id,schedule.current_version,schedule.default_processor_user_id,nowMs,ticketId),
      db.prepare("INSERT OR IGNORE INTO report_schedule_periods (schedule_id,schedule_version,period_start_date,period_end_date,ticket_id,idempotency_key,generated_at) SELECT ?,?,?,?,?,?,? FROM report_ticket_details WHERE ticket_id=? AND changes()=1")
        .bind(schedule.schedule_id,schedule.current_version,period.start,period.end,ticketId,commandId,nowMs,ticketId),
      db.prepare("INSERT OR IGNORE INTO ticket_events (ticket_event_id,ticket_id,event_type,actor_user_id,actor_kind,occurred_at,prior_status,new_status,ticket_version,command_id,reason_code,metadata_json) SELECT ?,?,'REPORT_SCHEDULE_GENERATED',?,'USER',?,NULL,'QUEUED',1,?,'RECURRING_REPORT_GENERATED',? WHERE changes()=1")
        .bind("evt:"+commandId,ticketId,schedule.owner_user_id,nowMs,commandId,JSON.stringify({scheduleId:schedule.schedule_id,scheduleVersion:schedule.current_version,periodStart:period.start,periodEnd:period.end,businessTimezone:"Asia/Makassar"}))
    ];
    const results=await db.batch(statements);
    generated+=Number(results[0]?.meta?.changes??0);
  }
  return {businessTimezone:"Asia/Makassar",businessDate:today,eligible:schedules.results.length,generated};
}

function requireText(value, name) {
  if (typeof value !== "string" || !value.trim()) throw new TypeError(name + " is required");
  return value.trim();
}
function scheduleSnapshotValues(schedule, actorUserId, createdAt) {
  return [schedule.schedule_id,schedule.current_version,schedule.customer_id,schedule.schedule_name,schedule.report_type,schedule.title_template,
    schedule.frequency,schedule.start_date,schedule.end_date,schedule.requestor_name,schedule.requestor_contact,
    schedule.request_source,schedule.report_scope,schedule.owner_user_id,schedule.verifier_user_id,
    schedule.default_processor_user_id,schedule.status,actorUserId,createdAt];
}
export async function createReportSchedule(db, input, actor, nowMs) {
  if (!actor || !actor.userId || (input.ownerUserId && actor.userId !== input.ownerUserId)) throw new Error("REPORT_SCHEDULE_OWNER_MUST_BE_CREATOR");
  if (!Number.isSafeInteger(nowMs) || nowMs<0) throw new TypeError("valid epoch milliseconds are required");
  const schedule={
    schedule_id:input.scheduleId||crypto.randomUUID(),customer_id:requireText(input.customerId,"customerId"),schedule_name:requireText(input.scheduleName,"scheduleName"),
    report_type:requireText(input.reportType,"reportType"),title_template:requireText(input.titleTemplate,"titleTemplate"),
    frequency:input.frequency,start_date:requireText(input.startDate,"startDate"),end_date:input.endDate||null,
    requestor_name:requireText(input.requestorName,"requestorName"),requestor_contact:input.requestorContact||null,
    request_source:requireText(input.requestSource,"requestSource"),report_scope:requireText(input.reportScope,"reportScope"),
    owner_user_id:actor.userId,verifier_user_id:requireText(input.verifierUserId,"verifierUserId"),
    default_processor_user_id:input.defaultProcessorUserId||null,status:input.status||"ACTIVE",current_version:1
  };
  const insertSchedule=db.prepare("INSERT INTO report_schedules (schedule_id,customer_id,schedule_name,report_type,title_template,frequency,start_date,end_date,requestor_name,requestor_contact,request_source,report_scope,owner_user_id,verifier_user_id,default_processor_user_id,status,current_version,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
    .bind(schedule.schedule_id,schedule.customer_id,schedule.schedule_name,schedule.report_type,schedule.title_template,schedule.frequency,schedule.start_date,schedule.end_date,schedule.requestor_name,schedule.requestor_contact,schedule.request_source,schedule.report_scope,schedule.owner_user_id,schedule.verifier_user_id,schedule.default_processor_user_id,schedule.status,1,nowMs,nowMs);
  const insertVersion=db.prepare("INSERT INTO report_schedule_versions (schedule_id,version,customer_id,schedule_name,report_type,title_template,frequency,start_date,end_date,requestor_name,requestor_contact,request_source,report_scope,owner_user_id,verifier_user_id,default_processor_user_id,status,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
    .bind(...scheduleSnapshotValues(schedule,actor.userId,nowMs));
  await db.batch([insertSchedule,insertVersion]);
  const generation=schedule.status==="ACTIVE"?await generateCurrentRecurringReportTickets(db,nowMs):{generated:0};
  return {scheduleId:schedule.schedule_id,version:1,ownerUserId:actor.userId,generation};
}
export async function updateReportSchedule(db,input,actor,nowMs) {
  const current=await db.prepare("SELECT * FROM report_schedules WHERE schedule_id=?").bind(input.scheduleId).first();
  if(!current) throw new Error("REPORT_SCHEDULE_NOT_FOUND");
  if(!actor||actor.userId!==current.owner_user_id) throw new Error("REPORT_SCHEDULE_OWNER_ONLY");
  if(Number(current.current_version)!==Number(input.expectedVersion)) throw new Error("REPORT_SCHEDULE_VERSION_CONFLICT");
  const allowed=new Set(["customer_id","schedule_name","report_type","title_template","frequency","start_date","end_date","requestor_name","requestor_contact","request_source","report_scope","verifier_user_id","default_processor_user_id","status"]);
  for(const key of Object.keys(input.patch||{})) if(!allowed.has(key)) throw new Error("REPORT_SCHEDULE_FIELD_NOT_EDITABLE:"+key);
  const next={...current,...(input.patch||{}),current_version:Number(current.current_version)+1};
  for(const field of ["customer_id","schedule_name","report_type","title_template","start_date","requestor_name","request_source","report_scope","verifier_user_id"]) requireText(next[field],field);
  const update=db.prepare("UPDATE report_schedules SET customer_id=?,schedule_name=?,report_type=?,title_template=?,frequency=?,start_date=?,end_date=?,requestor_name=?,requestor_contact=?,request_source=?,report_scope=?,verifier_user_id=?,default_processor_user_id=?,status=?,current_version=?,updated_at=? WHERE schedule_id=? AND owner_user_id=? AND current_version=?")
    .bind(next.customer_id,next.schedule_name,next.report_type,next.title_template,next.frequency,next.start_date,next.end_date,next.requestor_name,next.requestor_contact,next.request_source,next.report_scope,next.verifier_user_id,next.default_processor_user_id,next.status,next.current_version,nowMs,input.scheduleId,actor.userId,input.expectedVersion);
  const version=db.prepare("INSERT INTO report_schedule_versions (schedule_id,version,customer_id,schedule_name,report_type,title_template,frequency,start_date,end_date,requestor_name,requestor_contact,request_source,report_scope,owner_user_id,verifier_user_id,default_processor_user_id,status,created_by,created_at) SELECT schedule_id,current_version,customer_id,schedule_name,report_type,title_template,frequency,start_date,end_date,requestor_name,requestor_contact,request_source,report_scope,owner_user_id,verifier_user_id,default_processor_user_id,status,?,? FROM report_schedules WHERE schedule_id=? AND current_version=? AND changes()=1")
    .bind(actor.userId,nowMs,input.scheduleId,next.current_version);
  const results=await db.batch([update,version]);
  if(Number(results[0]?.meta?.changes??0)!==1) throw new Error("REPORT_SCHEDULE_VERSION_CONFLICT");
  const generation=next.status==="ACTIVE"?await generateCurrentRecurringReportTickets(db,nowMs):{generated:0};
  return {scheduleId:input.scheduleId,version:next.current_version,generation};
}
