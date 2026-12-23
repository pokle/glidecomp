-- ── comp_deletion ──────────────────────────────────────────────────────────
--
-- One private row for each competition that is deleted: which one, when, how
-- much went with it and who did it. audit_log cannot hold this, because its
-- rows cascade away with the competition.
--
-- The trigger writes the row, so every DELETE on comp is recorded, one typed
-- into the database console included. SQL does not know who is signed in, so
-- the delete route adds the actor in the same batch and sets in_app
-- (competition-api/src/comp-deletion.ts). in_app = 0 means that something
-- other than that route deleted the competition.
--
-- The privacy policy (/legal, sections 8 and 9) promises this table's limits:
--   * Nothing is recorded before the policy change takes effect on
--     7 January 2027. The trigger's WHEN clause holds that date, in UTC. It
--     is the only gate: with no row, the route has nothing to add a name to.
--   * The person's name goes after 12 months (data-retention.ts). The rest
--     stays, so comp_id has no foreign key: the row outlives the competition.
--
-- Never store the share key here. No route reads this table.
--
-- A later migration that rebuilds comp (DROP TABLE + RENAME) drops this
-- trigger with it, and must create it again.

CREATE TABLE "comp_deletion" (
  "deletion_id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "comp_id" INTEGER NOT NULL,
  "comp_name" TEXT NOT NULL,
  "was_hidden" INTEGER NOT NULL,
  "deleted_at" TEXT NOT NULL,
  "task_count" INTEGER NOT NULL,
  "pilot_count" INTEGER NOT NULL,
  "track_count" INTEGER NOT NULL,
  "in_app" INTEGER NOT NULL DEFAULT 0,
  "actor_user_id" TEXT REFERENCES "user"("id") ON DELETE SET NULL,
  "actor_name" TEXT
);

-- BEFORE, not AFTER: the cascade has not yet removed the rows being counted.
CREATE TRIGGER "comp_deletion_bd" BEFORE DELETE ON comp
WHEN strftime('%Y-%m-%d', 'now') >= '2027-01-07' BEGIN
  INSERT INTO comp_deletion (
    comp_id, comp_name, was_hidden, deleted_at,
    task_count, pilot_count, track_count
  ) VALUES (
    old.comp_id, old.name, old.test, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
    (SELECT COUNT(*) FROM task WHERE comp_id = old.comp_id),
    (SELECT COUNT(*) FROM comp_pilot WHERE comp_id = old.comp_id),
    (SELECT COUNT(*) FROM task_track
      WHERE task_id IN (SELECT task_id FROM task WHERE comp_id = old.comp_id))
  );
END;
