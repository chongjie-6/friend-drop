create table "media" (
  "id" text not null primary key,
  "ownerId" text not null references "user" ("id"),
  "name" text not null,
  "type" text not null,
  "size" integer not null,
  "extraBytes" integer not null default 0,
  "uploadId" text,
  "createdAt" integer not null
);
create index "media_createdAt_idx" on "media" ("createdAt", "id");

-- A running total, because summing every row on each upload would eat D1's daily free reads.
create table "storage" ("bytes" integer not null);
insert into "storage" values (0);
create trigger "media_added" after insert on "media" begin
  update "storage" set "bytes" = "bytes" + new."size" + new."extraBytes";
end;
create trigger "media_grew" after update of "extraBytes" on "media" begin
  update "storage" set "bytes" = "bytes" + new."extraBytes" - old."extraBytes";
end;
create trigger "media_removed" after delete on "media" begin
  update "storage" set "bytes" = "bytes" - old."size" - old."extraBytes";
end;
