INSERT INTO customers (customer_id, customer_code, customer_name, status, created_at, updated_at)
VALUES ('smoke-customer','SMOKE-C','Synthetic Hosted Smoke Customer','ACTIVE',1,1);

INSERT INTO users (user_id, auth_subject, display_name, role, status, created_at, updated_at)
VALUES ('smoke-user','smoke-auth-subject','Synthetic Hosted Smoke Technician','TECHNICIAN','ACTIVE',1,1);

INSERT INTO work_locations (work_location_id, customer_id, location_code, location_name, site_name, area_name, status, created_at, updated_at)
VALUES ('smoke-location','smoke-customer','SMOKE-L','Synthetic Hosted Smoke Location','Synthetic Site','Synthetic Area','ACTIVE',1,1);

INSERT INTO ticket_types (ticket_type_id, type_code, type_name, status, created_at, updated_at)
VALUES ('smoke-type','SMOKE-T','Synthetic Hosted Smoke Work','ACTIVE',1,1);

INSERT INTO user_location_scopes (scope_id, user_id, work_location_id, valid_from, status, granted_by, reason_code, created_at, updated_at)
VALUES ('smoke-scope','smoke-user','smoke-location',1,'ACTIVE','smoke-user','HOSTED_SMOKE',1,1);

INSERT INTO devices (device_id, user_id, status, registered_at)
VALUES ('smoke-device','smoke-user','ACTIVE',1);

INSERT INTO tickets (ticket_id, customer_id, work_location_id, ticket_type_id, priority, status, summary, created_by, created_at, updated_at, version)
VALUES
('smoke-ticket-accepted','smoke-customer','smoke-location','smoke-type','NORMAL','IN_PROGRESS','Synthetic accepted Ticket','smoke-user',1,1,1),
('smoke-ticket-conflict','smoke-customer','smoke-location','smoke-type','NORMAL','IN_PROGRESS','Synthetic stale Ticket','smoke-user',1,1,1);

INSERT INTO ticket_claims (claim_id, ticket_id, claim_mode, requested_by, assigned_to, state, created_at)
VALUES
('smoke-claim-accepted','smoke-ticket-accepted','SELF_CLAIM','smoke-user','smoke-user','ACTIVE',1),
('smoke-claim-conflict','smoke-ticket-conflict','SELF_CLAIM','smoke-user','smoke-user','ACTIVE',1);

INSERT INTO ticket_executions (execution_id, claim_id, ticket_id, technician_id, started_by, started_at)
VALUES
('smoke-exec-accepted','smoke-claim-accepted','smoke-ticket-accepted','smoke-user','smoke-user',1),
('smoke-exec-conflict','smoke-claim-conflict','smoke-ticket-conflict','smoke-user','smoke-user',1);
