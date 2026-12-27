-- Checked on every upload, to spot files their owner already added.
create index "media_file_idx" on "media" ("ownerId", "name", "size");
