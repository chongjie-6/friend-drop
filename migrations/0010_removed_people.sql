-- Tells people the admin removed apart from people still waiting to be approved.
alter table "user" add column "removed" integer not null default 0;
