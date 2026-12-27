-- The photo or video someone chose to show for the album. Without one, it shows the newest.
alter table "album" add column "coverId" text references "media" ("id") on delete set null;
