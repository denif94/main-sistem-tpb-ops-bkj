const RECEIPT_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const BACKUP_MAX_AGE_MS = 48 * 60 * 60 * 1000;

export async function compactExpiredCommandReceipts(db, nowMs, batchSize = 500) {
  if (!db || !Number.isSafeInteger(nowMs) || nowMs < 0) throw new TypeError("D1 binding and valid epoch milliseconds are required");
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 1000) throw new TypeError("batchSize must be 1..1000");
  const backup = await db.prepare("SELECT backup_id,snapshot_at FROM backup_runs WHERE provider='GOOGLE_DRIVE' AND status='RESTORE_VERIFIED' AND restore_verified_at IS NOT NULL AND snapshot_at>=? ORDER BY snapshot_at DESC LIMIT 1")
    .bind(nowMs - BACKUP_MAX_AGE_MS).first();
  if (!backup) return { compacted:0, blocked:"NO_RECENT_RESTORE_VERIFIED_GOOGLE_DRIVE_BACKUP" };

  const cutoff = nowMs - RECEIPT_RETENTION_MS;
  const receipts = await db.prepare("SELECT receipt_id,command_id,outcome,entity_type,entity_id,payload_sha256,created_at FROM command_receipts WHERE created_at<=? AND created_at<=? AND response_compacted_at IS NULL ORDER BY created_at LIMIT ?")
    .bind(cutoff,backup.snapshot_at,batchSize).all();
  let compacted = 0;
  for (const receipt of receipts.results || []) {
    const summary = JSON.stringify({
      compacted:true,
      replay_state:"DETAIL_EXPIRED",
      command_id:receipt.command_id,
      outcome:receipt.outcome,
      entity_type:receipt.entity_type,
      entity_id:receipt.entity_id,
      payload_sha256:receipt.payload_sha256
    });
    const result = await db.prepare("UPDATE command_receipts SET response_json=?,response_compacted_at=? WHERE receipt_id=? AND created_at<=? AND response_compacted_at IS NULL AND EXISTS (SELECT 1 FROM backup_runs b WHERE b.backup_id=? AND b.status='RESTORE_VERIFIED' AND b.snapshot_at>=command_receipts.created_at)")
      .bind(summary,nowMs,receipt.receipt_id,cutoff,backup.backup_id).run();
    compacted += Number(result.meta?.changes ?? 0);
  }
  return { compacted, cutoff, backupId:backup.backup_id, batchSize };
}
