import { Hono } from "hono";
import type { PublicEnv } from "../env";
import { sqidsMiddleware } from "../middleware/sqids";
import { optionalAuth } from "../middleware/auth";
import { firstRow, readVisibleComp } from "../comp-visibility";
import { mapPictureObject, type MapPictureSize } from "../comp-map";

export const compMapRoutes = new Hono<PublicEnv>()

  // ── GET /api/comp/:comp_id/map/:file ── the competition's map picture
  // (docs/comp-map.md): `<picture>-large.webp` or `<picture>-small.webp`, as
  // `map.picture` in GET /api/comp/:comp_id names it.
  //
  // Gated like the competition, because where a hidden comp flies is part of
  // what is hidden. Only the comp's own current picture is served, so the
  // route cannot be used to ask whether some other place has one. The name is
  // a hash of the picture, so a browser may keep a public one for good; what
  // a share link fetches is never stored (sqidsMiddleware).
  .get("/api/comp/:comp_id/map/:file", optionalAuth, sqidsMiddleware, async (c) => {
    const compId = c.var.ids.comp_id!;
    const read = await readVisibleComp(
      c,
      compId,
      "name",
      c.env.DB.prepare("SELECT picture FROM comp_map WHERE comp_id = ?").bind(compId)
    );
    if (!read) return c.json({ error: "Competition not found" }, 404);
    const picture = firstRow<{ picture: string }>(read.rows[0])?.picture;
    const [, name, size] = /^([0-9a-f]+)-(large|small)\.webp$/.exec(c.req.param("file")) ?? [];
    const object =
      picture && name === picture ? await c.env.BASE_MAP?.get(mapPictureObject(picture, size as MapPictureSize)) : null;
    if (!object) return c.json({ error: "No such picture" }, 404, { "Cache-Control": "no-store" });
    return c.body(object.body, 200, {
      "Content-Type": "image/webp",
      "Content-Length": String(object.size),
      "Cache-Control": `${read.comp.test ? "private" : "public"}, max-age=31536000, immutable`,
      ETag: object.httpEtag,
    });
  });
