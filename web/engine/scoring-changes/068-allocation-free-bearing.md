# Bearing and bounding box calculated without Turf (no points move)

The engine no longer uses Turf.js. Two functions in `geo.ts` changed.

`calculateBearing()` now computes the spherical initial bearing directly
instead of calling Turf's `bearing()`. It is the same formula. The change
removes two object allocations per call; circle detection calls it twice for
every pair of fixes, and runs about 40% faster.

The bearings are not bit-identical. Turf converts each longitude to radians
before subtracting them; GlideComp now subtracts in degrees first. The two
agree to within about 0.0000001° on steps of around a kilometre, and to about
0.000002° on steps of a centimetre. Due south is 180° in both.

Scoring reads bearings in two places: the ends of a LINE goal and the origin
of an open-distance flight. A difference of 0.0000001° moves either by far
less than a millimetre.

`getBoundingBox()`, which track quality uses, is now a plain loop over the
fixes instead of Turf's `bbox()` over a GeoJSON line. It no longer builds an
array for every fix. Its results are identical, including skipping a NaN
coordinate.

## Whose points move

Nobody's. Measured with `web/scripts/audit-scoring-change.ts`, before and
after, over the bundled comps (13 tasks): the output is byte-for-byte
identical.

PR #1020.
