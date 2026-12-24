-- SYNTHETIC DEVELOPMENT DATA ONLY — NOT PRODUCTION DATA.
-- Safe to run repeatedly (uses INSERT OR IGNORE).
-- Demonstrates per-customer Work Location code uniqueness (both customers have SITE-01).

INSERT OR IGNORE INTO customers (
  customer_id, customer_code, customer_name, pic1_name, pic1_phone, pic2_name, pic2_phone,
  status, version, created_at, updated_at
) VALUES
  (
    'cust-synth-001', 'CUST-SYNTH-A', 'Synthetic Mining Alpha', 'Budi Santoso (Synthetic)', '+62 812 0000 0101',
    'Siti Rahma (Synthetic)', '+62 812 0000 0102', 'ACTIVE', 1, 1766534400000, 1766534400000
  ),
  (
    'cust-synth-002', 'CUST-SYNTH-B', 'Synthetic Logistics Beta', 'Andi Pratama (Synthetic)', '+62 812 0000 0201',
    NULL, NULL, 'ACTIVE', 1, 1766538000000, 1766538000000
  ),
  (
    'cust-synth-003', 'CUST-SYNTH-C', 'Synthetic Archived Gamma', 'Dewi Lestari (Synthetic)', '+62 812 0000 0301',
    NULL, NULL, 'INACTIVE', 1, 1766541600000, 1766541600000
  );

INSERT OR IGNORE INTO customer_pic_history (
  pic_history_id, customer_id, version, pic1_name, pic1_phone, pic2_name, pic2_phone,
  changed_by, change_reason, occurred_at
) VALUES
  (
    'pichist-synth-001', 'cust-synth-001', 1, 'Budi Santoso (Synthetic)', '+62 812 0000 0101',
    'Siti Rahma (Synthetic)', '+62 812 0000 0102', 'dev-seed', 'Initial synthetic seed', 1766534400000
  ),
  (
    'pichist-synth-002', 'cust-synth-002', 1, 'Andi Pratama (Synthetic)', '+62 812 0000 0201',
    NULL, NULL, 'dev-seed', 'Initial synthetic seed', 1766538000000
  ),
  (
    'pichist-synth-003', 'cust-synth-003', 1, 'Dewi Lestari (Synthetic)', '+62 812 0000 0301',
    NULL, NULL, 'dev-seed', 'Initial synthetic seed', 1766541600000
  );

INSERT OR IGNORE INTO work_locations (
  work_location_id, customer_id, location_code, location_name, status, version, created_at, updated_at
) VALUES
  ('loc-synth-001', 'cust-synth-001', 'SITE-01', 'Alpha Main Pit Workshop', 'ACTIVE', 1, 1766534400000, 1766534400000),
  ('loc-synth-002', 'cust-synth-001', 'PORT-01', 'Alpha Coal Terminal', 'ACTIVE', 1, 1766534400000, 1766534400000),
  ('loc-synth-003', 'cust-synth-002', 'SITE-01', 'Beta Depot Balikpapan', 'ACTIVE', 1, 1766538000000, 1766538000000);
