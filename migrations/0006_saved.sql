-- Who has saved what, so nobody downloads the same thing twice.
create table "saved" (
  "userId" text not null references "user" ("id") on delete cascade,
  "mediaId" text not null references "media" ("id") on delete cascade,
  primary key ("userId", "mediaId")
) without rowid;
