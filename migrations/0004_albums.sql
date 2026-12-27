create table "album" (
  "id" text not null primary key,
  "name" text not null,
  "ownerId" text not null references "user" ("id"),
  "createdAt" integer not null
);
alter table "media" add column "albumId" text references "album" ("id") on delete set null;
create index "media_albumId_idx" on "media" ("albumId", "createdAt", "id");
