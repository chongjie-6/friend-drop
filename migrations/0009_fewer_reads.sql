-- D1's free plan stops the whole site for the day after five million rows read.
-- Without this, deleting one photo reads everything everyone has saved.
create index "saved_mediaId_idx" on "saved" ("mediaId");
-- Without this, starting an upload reads every older photo to find the unfinished ones.
create index "media_unfinished_idx" on "media" ("createdAt") where "uploadId" is not null;
