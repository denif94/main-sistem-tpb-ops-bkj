const PREFIX = Object.freeze({ TICKET: "TPB-TKT", BATCH: "TPB-MOB" });
export async function allocateOnlineReference(db, kind, year) {
  const prefix = PREFIX[kind];
  if (!prefix) throw new TypeError("kind must be TICKET or BATCH");
  if (!Number.isInteger(year) || year < 2000 || year > 9999) throw new TypeError("invalid sequence year");
  await db.prepare("INSERT OR IGNORE INTO reference_sequences (sequence_name,sequence_year,next_value) VALUES (?,?,1)").bind(kind,year).run();
  const row = await db.prepare("UPDATE reference_sequences SET next_value=next_value+1 WHERE sequence_name=? AND sequence_year=? RETURNING next_value-1 AS allocated_value").bind(kind,year).first();
  if (!row || !Number.isSafeInteger(Number(row.allocated_value))) throw new Error("REFERENCE_SEQUENCE_ALLOCATION_FAILED");
  return prefix + "-" + year + "-" + String(row.allocated_value).padStart(6,"0");
}