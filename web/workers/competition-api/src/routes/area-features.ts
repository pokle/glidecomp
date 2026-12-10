import { Hono } from "hono";
import { z } from "zod";
import {
  EMPTY_AREA_FEATURES,
  MAX_AREA_DESCRIPTION,
  MAX_AREA_FEATURES,
  MAX_AREA_NAME,
  MAX_AREA_VERTICES,
  getAreaFeatureExportFormat,
  googleMyMapsKmlUrl,
  prepareAreaFeatures,
  type AreaFeature,
  type AreaFeatureCollection,
  type AreaFeatureSource,
} from "@glidecomp/engine";
import type { AuthedEnv } from "../env";
import { sqidsMiddleware } from "../middleware/sqids";
import { requireAuth, optionalAuth, requireCompAdmin } from "../middleware/auth";
import { validated } from "../validators";
import { audit } from "../audit";
import { slugify } from "./waypoints";
import { firstRow, readVisibleComp } from "../comp-visibility";

// Text from a file somebody drew: stored as written, encoded by every sink.
// Control characters are refused (they break a KML and an audit line alike);
// a description keeps its line breaks.
const oneLine = (max: number) =>
  z
    .string()
    .max(max)
    .regex(/^[^\p{Cc}]*$/u, "no control characters");
const prose = (max: number) =>
  z
    .string()
    .max(max)
    .regex(/^[^\u0000-\u0009\u000b-\u001f\u007f-\u009f]*$/, "no control characters");

const position = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);
const closedRing = z
  .array(position)
  .min(4)
  .refine(
    (ring) => ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1],
    "a polygon ring must end where it starts"
  );

const featureSchema = z.object({
  type: z.literal("Feature"),
  // Assigned here, on every save: a client's ids are not kept.
  id: z.string().max(32).optional(),
  geometry: z.discriminatedUnion("type", [
    z.object({ type: z.literal("Point"), coordinates: position }),
    z.object({ type: z.literal("LineString"), coordinates: z.array(position).min(2) }),
    z.object({ type: z.literal("Polygon"), coordinates: z.array(closedRing).min(1) }),
  ]),
  properties: z.object({
    name: oneLine(MAX_AREA_NAME),
    description: prose(MAX_AREA_DESCRIPTION).optional(),
    layer: oneLine(MAX_AREA_NAME).optional(),
    colour: z
      .string()
      .regex(/^#[0-9a-f]{6}$/, "a colour is #rrggbb")
      .optional(),
  }),
});

const layersSchema = z.array(oneLine(MAX_AREA_NAME)).max(200);
/** A Google My Maps map id: the only part of a pasted link that is kept. */
const midSchema = z.string().regex(/^[A-Za-z0-9_-]{10,100}$/, "not a Google My Maps map id");

const sourceSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("google-my-maps"),
    mid: midSchema,
    name: oneLine(MAX_AREA_NAME),
    layers: layersSchema,
  }),
  z.object({ kind: z.literal("file"), name: oneLine(MAX_AREA_NAME), layers: layersSchema }),
]);

const bodySchema = z.object({
  features: z.object({
    type: z.literal("FeatureCollection"),
    // The real ceilings are checked by the engine, which says which was hit.
    features: z.array(featureSchema).max(MAX_AREA_FEATURES),
  }),
  source: sourceSchema.nullable(),
});

const removeSchema = z.object({
  // The ids the set gave its features (`f1`, `f2`, …): one feature, or every
  // feature of a layer.
  ids: z.array(z.string().min(1).max(32)).min(1).max(MAX_AREA_FEATURES),
});

const editSchema = z.object({
  name: oneLine(MAX_AREA_NAME).trim().min(1, "Give it a name"),
  // Absent or empty: no description.
  description: prose(MAX_AREA_DESCRIPTION).optional(),
});

/** A description in an audit line: its start, so one change is one line. */
const clip = (text: string | undefined) =>
  !text ? "(empty)" : `"${text.length > 60 ? `${text.slice(0, 59).trimEnd()}…` : text}"`;

/**
 * What an edit changed, in one sentence for the audit log, or null when it
 * changed nothing.
 */
export function describeEdit(
  before: AreaFeature["properties"],
  after: AreaFeature["properties"]
): string | null {
  const changes: string[] = [];
  if (before.name !== after.name) changes.push(`changed the name from "${before.name}" to "${after.name}"`);
  if ((before.description ?? "") !== (after.description ?? "")) {
    changes.push(`changed the description from ${clip(before.description)} to ${clip(after.description)}`);
  }
  if (changes.length === 0) return null;
  return `Edited ${quoted(before.name)} in the hazards and areas of interest: ${changes.join("; ")}`;
}

/** `"Power Line"`, quoted for an audit line. */
const quoted = (name: string) => `"${name || "Unnamed"}"`;

/**
 * What a removal did, in one sentence for the audit log: one feature by its
 * name, a whole layer by the layer's, and otherwise a count and the names.
 */
export function describeRemoval(removed: AreaFeature[], kept: AreaFeature[]): string {
  if (removed.length === 1) {
    const f = removed[0].properties;
    const layer = f.layer && f.layer !== f.name ? ` (layer ${quoted(f.layer)})` : "";
    return `Removed ${quoted(f.name)}${layer} from the hazards and areas of interest`;
  }
  const layers = new Set(removed.map((f) => f.properties.layer ?? ""));
  const [layer] = layers;
  if (layers.size === 1 && layer && !kept.some((f) => (f.properties.layer ?? "") === layer)) {
    return `Removed the layer ${quoted(layer)} (${count(removed.length)}) from the hazards and areas of interest`;
  }
  const names = removed.slice(0, 5).map((f) => quoted(f.properties.name));
  const more = removed.length > 5 ? ` and ${removed.length - 5} more` : "";
  return `Removed ${count(removed.length)} from the hazards and areas of interest: ${names.join(", ")}${more}`;
}

/** Largest KML read from Google: the map that prompted this was 1.9 MB. */
const MAX_KML_BYTES = 8_000_000;

const count = (n: number) => `${n} feature${n === 1 ? "" : "s"}`;

function sourceName(source: AreaFeatureSource | null): string {
  if (!source) return "";
  return source.kind === "google-my-maps"
    ? ` from the Google map "${source.name || source.mid}"`
    : ` from the file "${source.name}"`;
}

/**
 * A competition's hazards and areas of interest (docs/area-features.md): one
 * GeoJSON blob per comp, public like its waypoints. Not a scoring input, so
 * a save is audited and bumps no score.
 */
export const areaFeaturesRoutes = new Hono<AuthedEnv>()
  // ── GET — the set (public, minus hidden test comps) ──
  .get("/api/comp/:comp_id/area-features", optionalAuth, sqidsMiddleware, async (c) => {
    const compId = c.var.ids.comp_id!;
    // One D1 round trip: the gate and the set in one batch.
    const read = await readVisibleComp(
      c,
      compId,
      "name",
      c.env.DB.prepare(
        "SELECT features, source, updated_at FROM comp_area_features WHERE comp_id = ?"
      ).bind(compId)
    );
    if (!read) return c.json({ error: "Not found" }, 404);
    const row = firstRow<{ features: string; source: string | null; updated_at: string }>(
      read.rows[0]
    );

    return c.json({
      features: row ? (JSON.parse(row.features) as AreaFeatureCollection) : EMPTY_AREA_FEATURES,
      source: row?.source ? (JSON.parse(row.source) as AreaFeatureSource) : null,
      updated_at: row?.updated_at ?? null,
    });
  })

  // ── GET — a Google My Maps map as KML, for the import page (admin only) ──
  // The browser cannot read google.com itself (no CORS), so this fetches the
  // map's own KML export for it. Only the map id leaves the request: the
  // address is built here, so this can never be pointed at another host.
  // Mounted before `/:format`, which would otherwise take "google-map".
  .get(
    "/api/comp/:comp_id/area-features/google-map",
    requireAuth,
    sqidsMiddleware,
    requireCompAdmin,
    validated("query", z.object({ mid: midSchema })),
    async (c) => {
      const { mid } = c.req.valid("query");
      const refuse = (error: string, status: 404 | 413 | 502) =>
        c.json({ error, field: "link" }, status);
      let res: Response;
      try {
        // A map that is not shared answers with a redirect to a sign-in
        // page; following it would hand back HTML with a 200.
        res = await fetch(googleMyMapsKmlUrl(mid), { redirect: "manual" });
      } catch {
        return refuse("Could not reach Google Maps. Try again in a moment.", 502);
      }
      if (res.status === 404 || (res.status >= 300 && res.status < 400) || res.status === 403) {
        return refuse(
          "Google Maps would not show this map. Check the link, and that the map is shared with anyone who has the link.",
          404
        );
      }
      if (!res.ok) return refuse("Google Maps did not answer. Try again in a moment.", 502);
      const kml = await res.text();
      if (kml.length > MAX_KML_BYTES) {
        return refuse("This map is too large to bring in. Download it as KML and remove a layer.", 413);
      }
      if (!/<kml\b/i.test(kml)) {
        return refuse(
          "Google Maps would not show this map. Check the link, and that the map is shared with anyone who has the link.",
          404
        );
      }
      return c.body(kml, 200, {
        "Content-Type": "application/vnd.google-earth.kml+xml; charset=utf-8",
        "Cache-Control": "no-store",
      });
    }
  )

  // ── GET file — the set as a file (public, minus hidden test comps) ──
  .get("/api/comp/:comp_id/area-features/:format", optionalAuth, sqidsMiddleware, async (c) => {
    const compId = c.var.ids.comp_id!;
    const format = getAreaFeatureExportFormat(c.req.param("format"));
    if (!format) return c.json({ error: "Unknown format" }, 404);

    const read = await readVisibleComp<{ name: string }>(
      c,
      compId,
      "name",
      c.env.DB.prepare("SELECT features FROM comp_area_features WHERE comp_id = ?").bind(compId)
    );
    if (!read) return c.json({ error: "Not found" }, 404);
    const { comp } = read;
    const row = firstRow<{ features: string }>(read.rows[0]);
    const collection = row ? (JSON.parse(row.features) as AreaFeatureCollection) : EMPTY_AREA_FEATURES;
    return c.body(format.serialize(collection, `${comp.name}: hazards and areas of interest`), 200, {
      "Content-Type": format.mimeType,
      "Content-Disposition": `inline; filename="${slugify(comp.name)}-hazards.${format.extension}"`,
      "Cache-Control": "no-store",
    });
  })

  // ── PUT — replace the set (admin only). An empty set removes it. ──
  .put(
    "/api/comp/:comp_id/area-features",
    requireAuth,
    sqidsMiddleware,
    requireCompAdmin,
    validated("json", bodySchema),
    async (c) => {
      const compId = c.var.ids.comp_id!;
      const body = c.req.valid("json");
      // The engine's own gate, so a set stored through any door fits and
      // carries ids: the page prepares with the same function, and this is
      // the guarantee for every other path.
      const prepared = prepareAreaFeatures(
        body.features.features.map((f) => ({ ...f, id: "" }) as AreaFeature)
      );
      if (!prepared.ok) {
        return c.json(
          {
            error:
              prepared.reason === "too-many-features"
                ? `Too many features (${prepared.features}). The most is ${MAX_AREA_FEATURES}.`
                : `Too much detail to store (${prepared.vertices} points of outline; the most is ${MAX_AREA_VERTICES}). Leave a layer out.`,
            field: "layers",
          },
          400
        );
      }
      const collection = prepared.collection;
      const empty = collection.features.length === 0;
      const source = empty ? null : (body.source as AreaFeatureSource | null);

      const comp = await c.env.DB.prepare("SELECT name FROM comp WHERE comp_id = ?")
        .bind(compId)
        .first<{ name: string }>();
      const prev = await c.env.DB.prepare(
        "SELECT json_array_length(features, '$.features') AS n FROM comp_area_features WHERE comp_id = ?"
      )
        .bind(compId)
        .first<{ n: number }>();
      const prevCount = prev?.n ?? 0;

      const now = new Date().toISOString();
      if (empty) {
        await c.env.DB.prepare("DELETE FROM comp_area_features WHERE comp_id = ?").bind(compId).run();
      } else {
        await c.env.DB.prepare(
          `INSERT INTO comp_area_features (comp_id, features, source, updated_at) VALUES (?, ?, ?, ?)
           ON CONFLICT(comp_id) DO UPDATE SET features = excluded.features,
             source = excluded.source, updated_at = excluded.updated_at`
        )
          .bind(compId, JSON.stringify(collection), source ? JSON.stringify(source) : null, now)
          .run();
      }

      // Not a scoring input: audited, and no score is bumped. Nothing is
      // logged for removing a set that was not there.
      if (!(empty && prevCount === 0)) {
        await audit(c.env.DB, c.var.user, compId, {
          subject_type: "comp",
          subject_id: compId,
          subject_name: comp?.name ?? "Competition",
          description: empty
            ? `Removed the hazards and areas of interest (${count(prevCount)})`
            : prevCount === 0
              ? `Added hazards and areas of interest (${count(collection.features.length)})${sourceName(source)}`
              : `Updated the hazards and areas of interest (${prevCount} → ${count(collection.features.length)})${sourceName(source)}`,
        });
      }

      return c.json({
        ok: true,
        count: collection.features.length,
        features: collection,
        source,
        updated_at: empty ? null : now,
      });
    }
  )

  // ── PATCH …/:feature_id — rename one feature, or change its words ──
  // Its shape, layer and colour are the map's: change those on the map and
  // import again. An import replaces the set, edits included.
  .patch(
    "/api/comp/:comp_id/area-features/:feature_id",
    requireAuth,
    sqidsMiddleware,
    requireCompAdmin,
    validated("json", editSchema),
    async (c) => {
      const compId = c.var.ids.comp_id!;
      const featureId = c.req.param("feature_id");
      const edit = c.req.valid("json");
      const row = await c.env.DB.prepare("SELECT features FROM comp_area_features WHERE comp_id = ?")
        .bind(compId)
        .first<{ features: string }>();
      const collection = row ? (JSON.parse(row.features) as AreaFeatureCollection) : EMPTY_AREA_FEATURES;
      const feature = collection.features.find((f) => f.id === featureId);
      if (!feature) {
        return c.json(
          {
            error:
              "That is no longer in this competition's hazards and areas of interest. Reload the page to see them as they are now.",
          },
          404
        );
      }
      const { description: _old, ...rest } = feature.properties;
      const properties: AreaFeature["properties"] = {
        ...rest,
        name: edit.name,
        ...(edit.description ? { description: edit.description } : {}),
      };
      const description = describeEdit(feature.properties, properties);
      const updated: AreaFeature = { ...feature, properties };
      if (description) {
        const features = collection.features.map((f) => (f.id === featureId ? updated : f));
        await c.env.DB.prepare(
          "UPDATE comp_area_features SET features = ?, updated_at = ? WHERE comp_id = ?"
        )
          .bind(JSON.stringify({ type: "FeatureCollection", features }), new Date().toISOString(), compId)
          .run();
        // Not a scoring input: audited, and no score is bumped.
        const comp = await c.env.DB.prepare("SELECT name FROM comp WHERE comp_id = ?")
          .bind(compId)
          .first<{ name: string }>();
        await audit(c.env.DB, c.var.user, compId, {
          subject_type: "comp",
          subject_id: compId,
          subject_name: comp?.name ?? "Competition",
          description,
        });
      }
      return c.json({ ok: true, feature: updated });
    }
  )

  // ── POST …/remove — take features out of the set (admin only) ──
  // One feature, or a whole layer: the parts of a club's map that do not
  // belong on this competition's (the districts, say). The ids are kept as
  // they are, so a page open on another feature still names the same one.
  .post(
    "/api/comp/:comp_id/area-features/remove",
    requireAuth,
    sqidsMiddleware,
    requireCompAdmin,
    validated("json", removeSchema),
    async (c) => {
      const compId = c.var.ids.comp_id!;
      const { ids } = c.req.valid("json");
      const row = await c.env.DB.prepare(
        "SELECT features, source FROM comp_area_features WHERE comp_id = ?"
      )
        .bind(compId)
        .first<{ features: string; source: string | null }>();
      const collection = row ? (JSON.parse(row.features) as AreaFeatureCollection) : EMPTY_AREA_FEATURES;
      const wanted = new Set(ids);
      const removed = collection.features.filter((f) => wanted.has(f.id));
      // Every id must name a feature that is here: a page left open across a
      // fresh import would otherwise remove whatever now carries its id.
      if (removed.length !== wanted.size) {
        return c.json(
          {
            error:
              "That is no longer in this competition's hazards and areas of interest. Reload the page to see them as they are now.",
          },
          409
        );
      }
      const kept = collection.features.filter((f) => !wanted.has(f.id));
      const prevSource = row?.source ? (JSON.parse(row.source) as AreaFeatureSource) : null;
      // The layers still here: what an import of the same map ticks next
      // time, so a layer removed here stays out unless it is chosen again.
      const source: AreaFeatureSource | null =
        kept.length === 0 || !prevSource
          ? null
          : {
              ...prevSource,
              layers: prevSource.layers.filter((l) => kept.some((f) => (f.properties.layer ?? "") === l)),
            };

      const now = new Date().toISOString();
      if (kept.length === 0) {
        await c.env.DB.prepare("DELETE FROM comp_area_features WHERE comp_id = ?").bind(compId).run();
      } else {
        await c.env.DB.prepare(
          "UPDATE comp_area_features SET features = ?, source = ?, updated_at = ? WHERE comp_id = ?"
        )
          .bind(
            JSON.stringify({ type: "FeatureCollection", features: kept }),
            source ? JSON.stringify(source) : null,
            now,
            compId
          )
          .run();
      }

      // Not a scoring input: audited, and no score is bumped.
      const comp = await c.env.DB.prepare("SELECT name FROM comp WHERE comp_id = ?")
        .bind(compId)
        .first<{ name: string }>();
      await audit(c.env.DB, c.var.user, compId, {
        subject_type: "comp",
        subject_id: compId,
        subject_name: comp?.name ?? "Competition",
        description: describeRemoval(removed, kept),
      });

      return c.json({
        ok: true,
        removed: removed.length,
        features: { type: "FeatureCollection", features: kept } as AreaFeatureCollection,
        source,
        updated_at: kept.length === 0 ? null : now,
      });
    }
  );
