-- Which logger wrote each tracklog, so a file can propose its pilot.
--
-- An IGC file's A record usually carries something unique to the device that
-- recorded it (XCTrack writes a UUID per install, a Flymaster tracker its
-- serial number), and it is the same on every flight that device records.
-- `igcLoggerId()` in the engine reads it. Stored beside the track, it answers
-- "which pilot has this logger flown for?" with a query, and that is the
-- whole mapping: there is no table of logger -> pilot to keep in step. A
-- track filed under another pilot is a newer row, so the answer follows it;
-- a track that is replaced, removed or deactivated stops counting by itself.
-- See docs/track-submission.md, "Which logger is this?".
--
-- Three states, and the difference between the first two matters:
--
--   NULL  not read yet. Every row written before this migration, until the
--         backfill reaches it.
--   ''    read, and the file does not name its device (Free Flyers Logbook,
--         Flyskyhy, anything AirScore rewrote). Nothing to match on, and
--         nothing to read again.
--   else  the logger's ID, `MFR:serial`.
--
-- SQL cannot read R2, so this migration cannot fill the column itself. The
-- upload path writes it on every insert AND every replacement, and the
-- Worker's hourly cron reads the A record of every NULL row out of R2 until
-- none is left (`scanLoggerIds()` in competition-api/src/track-logger.ts;
-- a super admin can run it at once with POST /api/admin/logger-ids/scan).
--
-- Not a scoring input: it is shown and used to PROPOSE a pilot, never to
-- decide one, so it takes no score bump. The backfill writes no audit entry
-- either, because it changes nothing about any competition: the A record is
-- already in every track anyone can download.

ALTER TABLE task_track ADD COLUMN logger_id TEXT;

-- "Which tracks did this logger write?" — every lookup. A comparison on
-- logger_id implies IS NOT NULL, so SQLite uses the partial index for it.
CREATE INDEX IF NOT EXISTS idx_task_track_logger_id
  ON task_track(logger_id, uploaded_at)
  WHERE logger_id IS NOT NULL;

-- "Which tracks has the backfill not read yet?" — empty once it has finished,
-- so the hourly check costs nothing from then on.
CREATE INDEX IF NOT EXISTS idx_task_track_logger_unread
  ON task_track(task_track_id)
  WHERE logger_id IS NULL;
