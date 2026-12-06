-- A competition's hazards and areas of interest (docs/area-features.md).
--
-- One row per competition, like comp_waypoints (migration 0015), and for the
-- same reason: the set is read whole, written whole and never queried into.
--
--   features   a GeoJSON FeatureCollection (RFC 7946) of points, lines and
--              polygons; each feature's properties are { name, description?,
--              layer?, colour? } as its author drew it
--   source     where the set came from, so a reader can open the map it was
--              drawn on: { kind: "google-my-maps", mid, name, layers } or
--              { kind: "file", name, layers }. NULL when the set is empty.
--
-- NOT a scoring input, and never searched: nothing here names a pilot, a
-- task or a turnpoint, so no score goes stale and the search index
-- (migration 0026) does not watch it.
CREATE TABLE "comp_area_features" (
  "comp_id"    INTEGER PRIMARY KEY REFERENCES "comp"("comp_id") ON DELETE CASCADE,
  "features"   TEXT NOT NULL,
  "source"     TEXT,
  "updated_at" TEXT NOT NULL
);
