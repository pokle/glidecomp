-- ── task_track_version ─────────────────────────────────────────────────────
--
-- The tracks that were replaced. task_track holds the one track on file for a
-- pilot on a task; when another file replaces it, the row it held is copied
-- here, and its IGC file stays in R2. So the pilot (from the link in the email
-- that tells them) and the organisers can put the earlier track back
-- (competition-api/src/track-versions.ts).
--
-- Kept 30 days from `replaced_at`, then deleted, row and file, by the nightly
-- job (purgeReplacedTracks()).
--
-- `igc_filename` names a file that no other row names: from this migration
-- every upload writes a new R2 key, so replacing a track can never write over
-- the file it replaces.
--
-- `quality_override` is the organiser's ruling on THIS file (0024). It is kept
-- with the file it was made about: a replacement starts with no ruling, and
-- restoring the file brings its ruling back.
--
-- `restore_key_hash` is the SHA-256 (hex) of the key in the emailed link, and
-- never the key itself. NULL when no email offered to restore this track, and
-- again once an organiser has ruled on the pilot's result. The link ends at
-- `restore_key_expires_at`, and works only while the address it was sent to is
-- still one of the pilot's: `restore_key_sent_to` is the SHA-256 of that
-- address and the key together.
--
-- Rows go with their track (ON DELETE CASCADE). Whatever deletes a track asks
-- track-files.ts for the R2 keys first, and that names these files too.

CREATE TABLE "task_track_version" (
  "task_track_version_id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "task_track_id" INTEGER NOT NULL REFERENCES "task_track"("task_track_id") ON DELETE CASCADE,
  "igc_filename" TEXT NOT NULL,
  "uploaded_at" TEXT NOT NULL,
  "file_size" INTEGER NOT NULL,
  "igc_pilot_name" TEXT,
  "igc_sha256" TEXT,
  "logger_id" TEXT,
  "uploaded_by_user_id" TEXT REFERENCES "user"("id") ON DELETE SET NULL,
  "uploaded_by_name" TEXT,
  "quality_override" INTEGER NOT NULL DEFAULT 0,
  "replaced_at" TEXT NOT NULL,
  "restore_key_hash" TEXT,
  "restore_key_sent_to" TEXT,
  "restore_key_expires_at" TEXT
);

-- A track's earlier files, newest first.
CREATE INDEX "idx_task_track_version_track"
  ON "task_track_version"("task_track_id", "replaced_at");

-- What the nightly job deletes.
CREATE INDEX "idx_task_track_version_replaced"
  ON "task_track_version"("replaced_at");

-- The one lookup the emailed link makes.
CREATE UNIQUE INDEX "idx_task_track_version_restore_key"
  ON "task_track_version"("restore_key_hash")
  WHERE "restore_key_hash" IS NOT NULL;

-- Set when a pilot puts their earlier track back from the emailed link. From
-- then on only somebody signed in may replace this track. It says nothing
-- about how the track is scored.
ALTER TABLE "task_track" ADD COLUMN "replace_needs_sign_in" INTEGER NOT NULL DEFAULT 0;
