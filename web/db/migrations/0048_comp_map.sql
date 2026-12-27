-- A competition's map picture (docs/comp-map.md): the ground its tasks are
-- flown over, painted once by competition-api and kept in R2, so a page shows
-- it like a photograph and never waits for a map library.
--
-- NOT a scoring input, and never audited: a picture is made from the routes
-- and waypoints, which are.

-- The picture a competition has now. No row: none painted yet, and the pages
-- draw on plain ground.
--   picture     names its files in R2 (comp-maps/<picture>-large.webp), a
--               hash of everything that decides how it looks
--   rev         MAP_PICTURE_REV that painted it; an older one is painted again
--   frame       where it lies on the earth, JSON (base-map/src/frame.ts)
--   towns       the towns the page may name on it, JSON
CREATE TABLE "comp_map" (
  "comp_id"    INTEGER PRIMARY KEY REFERENCES "comp"("comp_id") ON DELETE CASCADE,
  "picture"    TEXT NOT NULL,
  "rev"        INTEGER NOT NULL,
  "frame"      TEXT NOT NULL,
  "towns"      TEXT NOT NULL,
  "painted_at" TEXT NOT NULL
);

-- How far a task's flights went, in degrees: written when its tracks are
-- thinned for a drawing (routes/visualization.ts), so the picture reaches as
-- far as the pilots did and not only as far as the route.
--   tracks   names the set of tracks it was measured from (diagramTracksKey()).
--            Another set on file, and it is measured again: a track that was
--            replaced can be put back (0046), and the thinned tracks from
--            before are then still in the cache.
CREATE TABLE "task_reach" (
  "task_id" INTEGER PRIMARY KEY REFERENCES "task"("task_id") ON DELETE CASCADE,
  "tracks"  TEXT NOT NULL,
  "south"   REAL NOT NULL,
  "west"    REAL NOT NULL,
  "north"   REAL NOT NULL,
  "east"    REAL NOT NULL
);

-- Competitions whose picture may be out of date. The triggers below fill it
-- and comp-map.ts drains it, as search_dirty (0026) is filled and drained, and
-- for the same reason: no route handler has to remember.
--
-- comp_id has no foreign key. The triggers run inside the write that fires
-- them, and a key that could fail would fail the organiser's save with it.
--   marked      counts the changes, so one that lands while a picture is
--               being painted is not forgotten when the painting ends
--   not_before  seconds since 1970. Set ahead when a painter takes the job,
--               so two never take the same one and a job that dies is taken
--               up again later
--   tries       how often it was taken, which spaces the retries out
CREATE TABLE "comp_map_dirty" (
  "comp_id"    INTEGER PRIMARY KEY,
  "marked"     INTEGER NOT NULL DEFAULT 1,
  "not_before" INTEGER NOT NULL DEFAULT 0,
  "tries"      INTEGER NOT NULL DEFAULT 0
);

CREATE TRIGGER "comp_waypoints_map_ai" AFTER INSERT ON comp_waypoints BEGIN
  INSERT INTO comp_map_dirty(comp_id) VALUES (new.comp_id)
    ON CONFLICT(comp_id) DO UPDATE SET marked = marked + 1;
END;

CREATE TRIGGER "comp_waypoints_map_au" AFTER UPDATE OF waypoints ON comp_waypoints BEGIN
  INSERT INTO comp_map_dirty(comp_id) VALUES (new.comp_id)
    ON CONFLICT(comp_id) DO UPDATE SET marked = marked + 1;
END;

CREATE TRIGGER "task_map_ai" AFTER INSERT ON task WHEN new.xctsk IS NOT NULL BEGIN
  INSERT INTO comp_map_dirty(comp_id) VALUES (new.comp_id)
    ON CONFLICT(comp_id) DO UPDATE SET marked = marked + 1;
END;

CREATE TRIGGER "task_map_au" AFTER UPDATE OF xctsk ON task WHEN new.xctsk IS NOT old.xctsk BEGIN
  INSERT INTO comp_map_dirty(comp_id) VALUES (new.comp_id)
    ON CONFLICT(comp_id) DO UPDATE SET marked = marked + 1;
END;

-- Every competition there is needs its first picture.
INSERT OR IGNORE INTO comp_map_dirty(comp_id) SELECT comp_id FROM comp;
