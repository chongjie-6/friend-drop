-- Set by the admin to let uploads carry on once the free storage runs out.
alter table "storage" add column "unlimited" integer not null default 0;
