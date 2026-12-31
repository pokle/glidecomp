import { Hono } from "hono";
import type { AuthedEnv } from "../env";
import { encodeId } from "../sqids";
import { sqidsMiddleware } from "../middleware/sqids";
import { requireAuth, optionalAuth, requireCompAdmin } from "../middleware/auth";
import { isSuperAdmin } from "../super-admin";
import { allRows, firstRow, readVisibleComp } from "../comp-visibility";
import { ensureShareKey, newShareKey } from "../share-key";
import { createCompSchema, updateCompSchema, validated } from "../validators";
import {
  boolFromDb,
  boolToDb,
  deepChanged,
  planPatch,
  type PatchFieldTable,
} from "../lib/patch-fields";
import type { z } from "zod";
import { audit, auditAll, describeChange, excerpt } from "../audit";
import { bumpAndRevalidateScores, taskIdsForComp } from "../score-store";
import { taskListRouteFacts } from "../xctsk-summary";
import { compMapStatement, paintCompMaps, reachOf, readCompMap } from "../comp-map";
import { afterResponse } from "../lib/after-response";
import {
  defaultsFor,
  resolveCompGapParams,
  resolveLeadingTimeRatio,
  storedHgClass2Classes,
  type GAPParameters,
} from "@glidecomp/engine";
import { deriveTimezone, type DerivedTimezone } from "../comp-timezone";
import { deleteWithTrackFiles, trackFilesOf } from "../track-files";
import { deleteCompStatements } from "../comp-deletion";
import { classRefusal } from "../pilot-classes";
import { removeDroppedTaskClasses } from "../task-classes";

export const MAX_COMPS_PER_ACCOUNT = 50;

type GapParamInput = Partial<Omit<GAPParameters, "nominalDistance">> & {
  nominalDistance?: number | null;
  /** Pilot classes flown as FAI HG Class 2 (issue #601) — see
   * `storedHgClass2Classes`. Comp-level, so not a GAPParameters key. */
  hgClass2Classes?: string[];
};

type CompCategory = "hg" | "pg";

/**
 * The Wing, in the words the settings form's own radio group uses
 * (`CategoryField` in the frontend's comp/fields.tsx). The column is called
 * `category`, but no screen has ever shown a reader that word or the stored
 * codes — the audit log was the one place they leaked out.
 */
const WING_LABEL: Record<CompCategory, string> = {
  hg: "Hang Gliding",
  pg: "Paragliding",
};

const wingLabel = (value: unknown): string =>
  WING_LABEL[value as CompCategory] ?? String(value);

/**
 * The GAP scoring class a Wing implies.
 *
 * The Wing is a GLOBAL competition setting that happens to have a copy inside
 * the formula: `gap_params.scoring` is derived from it and never picked
 * independently — the Settings dialog says as much ("The scoring class (HG/PG)
 * follows the Wing above") and has no control for it. `defaultsFor` is where
 * that mapping lives, so read it rather than restating it here.
 */
const scoringForWing = (category: CompCategory): GAPParameters["scoring"] =>
  defaultsFor(category).scoring;

/**
 * Force a gap_params payload's scoring class to follow the Wing.
 *
 * Applied on every write, because the read side lets the copy outrank the
 * original: `resolveCompGapParams` starts from `defaultsFor(category)` and
 * then lets a stored `scoring` overwrite it, so a gap_params that disagreed
 * with the Wing would silently win. Deriving it as it is stored means the two
 * can never disagree in the first place, and no scoring behaviour changes for
 * anything already in the database — including the per-task overrides imported
 * AirScore comps carry.
 */
function withWingScoring<T extends GapParamInput>(
  gap: T,
  category: CompCategory
): T {
  return { ...gap, scoring: scoringForWing(category) };
}

/**
 * Resolve one side of the audit diff the way the SCORER resolves it: the
 * stored partial merged over the official per-category defaults
 * (`resolveCompGapParams`), never over the raw engine baseline.
 *
 * The two are not the same set of values — `DEFAULT_GAP_PARAMETERS` keeps
 * leading, arrival and (for PG) difficulty OFF so partial-param engine
 * callers stay backwards-compatible, while a competition is scored from
 * `defaultsFor(category)`, which turns on the terms the FAI formula uses.
 * Diffing against the baseline made a comp whose gap_params was still null
 * read as "everything off", so the first settings save announced knobs the
 * organiser never touched and rescored every task to the same numbers
 * (issue #633).
 *
 * nominalDistance is left out: null there means "auto (per task)", which a
 * resolved GAPParameters cannot represent, so it is compared from the raw
 * stored values by the caller.
 */
function resolveForAudit(
  category: CompCategory,
  gap: GapParamInput | null
): GAPParameters {
  if (!gap) return resolveCompGapParams(category, null);
  const { nominalDistance: _auto, ...rest } = gap;
  void _auto;
  return resolveCompGapParams(category, rest);
}

/**
 * Describe GAP scoring parameter changes as human-readable audit lines.
 *
 * Both sides are resolved against the category they were (and will be)
 * scored under — the pre-update category for the old values, the incoming one
 * for the new — so a category switch is described as the parameter moves it
 * really makes, not as a re-statement of every per-category default.
 *
 * Friendly units are used (km, min, %) rather than the stored
 * meters/seconds/fractions. A missing/null nominalDistance means the
 * scorer auto-computes it per task, so it reads as "auto (per task)".
 * When the whole object is reset to null, a single line is returned.
 *
 * An empty result is the "nothing moved" signal: `planPatch` neither logs nor
 * bumps the materialized scores for it, so a save that keeps the effective
 * parameters is silent and free.
 */
function describeGapParamChanges(
  oldGap: GapParamInput | null,
  newGap: GapParamInput | null,
  oldCategory: CompCategory,
  newCategory: CompCategory
): string[] {
  if (oldGap === null && newGap === null && oldCategory === newCategory) {
    return [];
  }
  const o = resolveForAudit(oldCategory, oldGap);
  const n = resolveForAudit(newCategory, newGap);
  const oDist = oldGap?.nominalDistance ?? null;
  const nDist = newGap?.nominalDistance ?? null;
  const km = (m: number | null) =>
    m == null ? "auto (per task)" : `${Math.round((m / 1000) * 10) / 10} km`;
  const min = (s: number) => `${Math.round(s / 60)} min`;
  // One decimal place, trimmed: the §11 HG default is 17.5%, and whole-percent
  // rounding would report it as 18% — and a 17.5% → 17.6% edit as a line
  // reading "from 18% to 18%".
  const pct = (f: number) => `${Math.round(f * 1000) / 10}%`;

  const out: string[] = [];
  // The scoring class is the Wing's copy inside the formula. When each side
  // matches the wing it was scored under, the wing's own sentence already
  // reports this and a second line would just repeat it in GAP's vocabulary —
  // on an open-distance comp, about a formula that never scores it. A stored
  // value that does NOT follow its wing is a setting somebody picked
  // deliberately (only reachable through the API), so that still gets a line.
  const followsWing =
    o.scoring === scoringForWing(oldCategory) &&
    n.scoring === scoringForWing(newCategory);
  if (o.scoring !== n.scoring && !followsWing) {
    out.push(describeChange("scoring class", o.scoring, n.scoring));
  }
  if (oDist !== nDist) {
    out.push(`Changed nominal distance from ${km(oDist)} to ${km(nDist)}`);
  }
  if (o.nominalTime !== n.nominalTime) {
    out.push(`Changed nominal time from ${min(o.nominalTime)} to ${min(n.nominalTime)}`);
  }
  if (o.minimumDistance !== n.minimumDistance) {
    out.push(`Changed minimum distance from ${km(o.minimumDistance)} to ${km(n.minimumDistance)}`);
  }
  if (o.useLeading !== n.useLeading) {
    out.push(
      n.useLeading
        ? "Enabled leading (departure) points"
        : "Disabled leading (departure) points"
    );
  }
  if (o.useArrival !== n.useArrival) {
    out.push(n.useArrival ? "Enabled arrival points" : "Disabled arrival points");
  }
  // FAI HG Class 2 (S7F §11, issue #601): each class moved in or out of the
  // list changes that class's arrival weight, so each is its own line — and
  // a line here is also what makes planPatch bump the scores. Only HG reads
  // it; on a PG comp the list scores nothing, so it is not described.
  if (oldCategory === "hg" || newCategory === "hg") {
    const oC2 = new Set(storedHgClass2Classes(oldGap));
    const nC2 = new Set(storedHgClass2Classes(newGap));
    for (const cls of nC2) {
      if (!oC2.has(cls)) {
        out.push(`Marked class "${cls}" as FAI hang-gliding Class 2 (no arrival points, S7F §11)`);
      }
    }
    for (const cls of oC2) {
      if (!nC2.has(cls)) {
        out.push(`Unmarked class "${cls}" as FAI hang-gliding Class 2 (arrival points as configured)`);
      }
    }
  }
  // §11 Leading Time Ratio — changes every pilot's leading↔time split, so
  // it is individually audit-logged. Read through the same clamp-and-default
  // the scorer reads it through, so an out-of-range stored value is described
  // as the value that will actually be used.
  const oLtr = resolveLeadingTimeRatio(o);
  const nLtr = resolveLeadingTimeRatio(n);
  if (oLtr !== nLtr) {
    out.push(describeChange("leading-time ratio", pct(oLtr), pct(nLtr)));
  }
  if (o.distanceOrigin !== n.distanceOrigin) {
    out.push(describeChange("distance origin", o.distanceOrigin, n.distanceOrigin));
  }
  if (o.useDistanceDifficulty !== n.useDistanceDifficulty) {
    out.push(
      n.useDistanceDifficulty
        ? "Enabled HG distance difficulty"
        : "Disabled HG distance difficulty (pure linear distance points)",
    );
  }
  // Jump-the-gun settings (S7F §13.3) directly change how HG early starts
  // are penalised, so both knobs are individually audit-logged.
  if (o.jumpTheGunFactor !== n.jumpTheGunFactor) {
    out.push(
      `Changed jump-the-gun penalty rate from 1 point per ${o.jumpTheGunFactor} s early to 1 point per ${n.jumpTheGunFactor} s early`
    );
  }
  if (o.jumpTheGunMaxSeconds !== n.jumpTheGunMaxSeconds) {
    out.push(
      `Changed jump-the-gun limit from ${o.jumpTheGunMaxSeconds} s to ${n.jumpTheGunMaxSeconds} s early (beyond it, minimum distance)`
    );
  }
  // ESS-but-not-goal (S7F §13.2): the share of time and arrival points an
  // HG pilot keeps after reaching ESS but landing before goal.
  if (o.essNotGoalFactor !== n.essNotGoalFactor) {
    out.push(
      `Changed the ESS-but-not-goal factor from ${pct(o.essNotGoalFactor)} to ${pct(n.essNotGoalFactor)} of time and arrival points kept (HG, S7F §13.2)`
    );
  }

  // Clearing the whole object is one line, not a dozen — but only when the
  // clear actually moves something. Dropping a stored set that already held
  // the per-category defaults changes no score and needs no record.
  if (newGap === null) {
    return out.length === 0 ? [] : ["Reset GAP scoring parameters to defaults"];
  }
  return out;
}

// Helper to encode comp row IDs for response. The share key never rides
// along with the row: a caller that may have it gets it from `shareKeyFor()`,
// so a SELECT that happens to name the column cannot publish it.
function encodeComp(alphabet: string, row: Record<string, unknown>) {
  const { share_key: _secret, ...rest } = row;
  return {
    ...rest,
    comp_id: encodeId(alphabet, row.comp_id as number),
  };
}

/**
 * The share key a caller's URLs need for this comp, or null.
 *
 * Only a hidden comp has a link that needs a key, and only someone who can
 * already see it is told the key: its admins, or a visitor who arrived with
 * the key in their link (so it tells them nothing new). The frontend builds
 * `${comp_id}_${share_key}` into every URL for the comp from it — which is how
 * the organiser's address bar becomes the share link (share-key.ts).
 */
function shareKeyFor(row: Record<string, unknown>, entitled: boolean): string | null {
  if (!row.test || !entitled) return null;
  return (row.share_key as string | null) ?? null;
}

/**
 * The comp row on the wire: ids encoded, SQLite's 0/1 booleans as booleans,
 * JSON columns parsed, absent columns defaulted.
 *
 * One function because GET and PATCH must answer with the same shape — they
 * used to carry two copies of this cast-by-cast, and a field added to one is
 * a field the other silently stops returning.
 */
function serializeComp(alphabet: string, row: Record<string, unknown>) {
  return {
    ...encodeComp(alphabet, row),
    test: !!(row.test as number),
    pilot_classes: JSON.parse(row.pilot_classes as string) as string[],
    default_pilot_class: row.default_pilot_class,
    gap_params: row.gap_params
      ? (JSON.parse(row.gap_params as string) as GAPParameters)
      : null,
    scoring_format: (row.scoring_format as string) ?? "gap",
    series_scoring: (row.series_scoring as string) ?? "total",
    ftv_factor: (row.ftv_factor as number | null) ?? null,
    team_best_count: (row.team_best_count as number | null) ?? null,
    open_igc_upload: !!(row.open_igc_upload as number),
    open_registration: !!(row.open_registration as number),
    organiser_notes: (row.organiser_notes as string | null) ?? "",
  };
}

/**
 * What each updatable comp field means: where it is stored, and what a change
 * to it does to the audit log and to the published scores.
 *
 * Built per request because two entries need the request in scope — the
 * timezone's audit sentence depends on whether the organiser asked for
 * "automatic", and the resolved value is worked out before the table is used.
 *
 * The `bumpsScores` column is the important one to be able to read down.
 * Series scoring (total ↔ FTV) and the FTV factor deliberately do NOT carry
 * it: FTV is a pure aggregation over the stored task scores, computed live in
 * GET /scores (which folds these two fields into its ETag), so they change
 * published SCORES without changing any per-task score. Bumping every task
 * would be wasted work that changes nothing.
 */
function compFieldTable(
  body: z.infer<typeof updateCompSchema>,
  resolvedTimezone: string | null | undefined,
  derivedTimezone: DerivedTimezone | null,
  currentCategory: CompCategory
): PatchFieldTable<z.infer<typeof updateCompSchema>> {
  const fmtLabel = (f: string) => (f === "open_distance" ? "Open distance" : "GAP");
  const seriesLabel = (s: string) => (s === "ftv" ? "FTV" : "Sum of task scores");
  const ftvLabel = (f: number | null) =>
    f === null ? "automatic" : `${Math.round(f * 100)}%`;
  const teamCountLabel = (n: number | null) => (n === null ? "all" : `best ${n}`);

  return {
    name: {
      column: "name",
      describe: (was, now) => describeChange("name", was, now),
    },
    // The Wing. It picks the per-category GAP profile every task is resolved
    // through (resolveCompGapParams), so on a comp that has never pinned its
    // own gap_params it IS the scoring formula — hence the bump. Its sentence
    // is the ONE record of the change: describeGapParamChanges suppresses the
    // scoring class that merely follows it.
    category: {
      column: "category",
      describe: (was, now) =>
        `Changed wing from ${wingLabel(was)} to ${wingLabel(now)}`,
      bumpsScores: true,
    },
    close_date: {
      column: "close_date",
      describe: (was, now) => describeChange("close date", was, now),
    },
    test: {
      column: "test",
      toDb: boolToDb,
      fromDb: boolFromDb,
      describe: (was, now) => describeChange("test flag", was, now),
    },
    pilot_classes: {
      column: "pilot_classes",
      toDb: (v) => JSON.stringify(v),
      fromDb: (v) => JSON.parse(v as string) as string[],
      changed: deepChanged,
      describe: (was, now) =>
        `Changed pilot classes from [${(was as string[]).join(", ")}] to [${(now as string[]).join(", ")}]`,
    },
    default_pilot_class: {
      column: "default_pilot_class",
      describe: (was, now) => describeChange("default pilot class", was, now),
    },
    // The scoring formula itself. describeGapParamChanges emits one line per
    // knob that moved and none at all when the object is equivalent, so an
    // untouched save neither logs nor bumps.
    gap_params: {
      column: "gap_params",
      toDb: (v) => (v ? JSON.stringify(v) : null),
      fromDb: (v) => (v ? (JSON.parse(v as string) as GAPParameters) : null),
      changed: deepChanged,
      describe: (was, now) =>
        describeGapParamChanges(
          was as GapParamInput | null,
          now as GapParamInput | null,
          currentCategory,
          body.category ?? currentCategory
        ),
      bumpsScores: true,
    },
    scoring_format: {
      column: "scoring_format",
      describe: (was, now) =>
        `Changed scoring format from ${fmtLabel(was as string)} to ${fmtLabel(now as string)}`,
      bumpsScores: true,
    },
    series_scoring: {
      column: "series_scoring",
      describe: (was, now) =>
        `Changed series scoring from ${seriesLabel(was as string)} to ${seriesLabel(now as string)}`,
    },
    ftv_factor: {
      column: "ftv_factor",
      fromDb: (v) => (v as number | null) ?? null,
      describe: (was, now) =>
        describeChange(
          "FTV discard factor",
          ftvLabel(was as number | null),
          ftvLabel(now as number | null)
        ),
    },
    // Like the FTV factor: GET /scores folds it into its ETag, and no task's
    // score reads it, so nothing is bumped.
    team_best_count: {
      column: "team_best_count",
      fromDb: (v) => (v as number | null) ?? null,
      describe: (was, now) =>
        describeChange(
          "pilots counted for each team on a task",
          teamCountLabel(was as number | null),
          teamCountLabel(now as number | null)
        ),
    },
    // The timezone stopped being presentational with track-quality.ts: the
    // "wrong day" check builds the task's LOCAL calendar day in this zone to
    // decide whether a tracklog belongs to the task at all (FAI S7A §4.4.2),
    // so changing it can change which pilots are scored.
    //
    // The body's `null` means "back to automatic", so the value written is the
    // one already derived from where the comp flies — see the caller.
    timezone: {
      column: "timezone",
      toDb: () => resolvedTimezone,
      changed: (was) => was !== resolvedTimezone,
      describe: (was) =>
        body.timezone === null
          ? derivedTimezone
            ? was
              ? `Reset timezone to automatic — derived "${derivedTimezone.zone}" from the ${derivedTimezone.from}`
              : `Set timezone to "${derivedTimezone.zone}" (derived from the ${derivedTimezone.from})`
            : "Cleared timezone (no route or waypoints to derive it from)"
          : describeChange("timezone", was, resolvedTimezone),
      bumpsScores: true,
    },
    open_igc_upload: {
      column: "open_igc_upload",
      toDb: boolToDb,
      fromDb: boolFromDb,
      describe: (_was, now) =>
        now
          ? "Enabled open IGC upload (any registered pilot can upload on behalf)"
          : "Disabled open IGC upload (admins only)",
    },
    open_registration: {
      column: "open_registration",
      toDb: boolToDb,
      fromDb: boolFromDb,
      describe: (_was, now) =>
        now
          ? "Enabled open registration (a pilot joins by uploading a track)"
          : "Disabled open registration (only an admin can add pilots)",
    },
    // Like the task's weather notes: the audit line quotes an excerpt, and
    // notes never bump scores — no score reads them.
    organiser_notes: {
      column: "organiser_notes",
      fromDb: (v) => (v as string | null) ?? "",
      describe: (was, now) => {
        const text = (now as string).trim();
        if (text.length === 0) return "Cleared the organiser's notes";
        const had = (was as string).trim().length > 0;
        return `${had ? "Updated" : "Added"} the organiser's notes: "${excerpt(text)}"`;
      },
    },
  };
}

export const compRoutes = new Hono<AuthedEnv>()
  // ── POST /api/comp ── Create competition
  .post(
    "/api/comp",
    requireAuth,
    validated("json", createCompSchema),
    async (c) => {
      const user = c.var.user;
      const body = c.req.valid("json");

      const pilotClasses = body.pilot_classes ?? ["open"];
      const defaultClass = body.default_pilot_class ?? pilotClasses[0];

      // The default class must be one of the classes, and the FAI Class 2
      // list may name only classes the comp has. The refusal names the input
      // it is about (`field`), so a form shows it under that field.
      const classProblem = classRefusal(
        pilotClasses,
        defaultClass,
        storedHgClass2Classes(body.gap_params ?? null)
      );
      if (classProblem) return c.json(classProblem, 400);

      // Enforce per-account comp limit
      const countRow = await c.env.DB.prepare(
        "SELECT COUNT(*) as cnt FROM comp_admin WHERE user_id = ?"
      )
        .bind(user.id)
        .first<{ cnt: number }>();

      if (countRow && countRow.cnt >= MAX_COMPS_PER_ACCOUNT) {
        return c.json(
          { error: `Maximum ${MAX_COMPS_PER_ACCOUNT} competitions per account` },
          400
        );
      }

      const now = new Date().toISOString();

      // Default close_date to one month out so a forgotten close date
      // doesn't silently leave the comp open-ended forever.
      const defaultCloseDate = new Date(now);
      defaultCloseDate.setUTCMonth(defaultCloseDate.getUTCMonth() + 1);
      const closeDate =
        body.close_date ?? defaultCloseDate.toISOString().split("T")[0];

      const scoringFormat = body.scoring_format ?? "gap";

      // The formula's copy of the Wing follows the Wing — see withWingScoring.
      const gapParams = body.gap_params
        ? withWingScoring(body.gap_params, body.category)
        : null;

      // New PG GAP comps default to FTV series scoring (the paragliding norm,
      // S7A §5.2.5.1); HG and open-distance comps default to sum-of-tasks. The
      // DB column default stays "total", so this only affects newly created
      // comps — existing comps' published scores never change silently.
      const seriesScoring =
        body.series_scoring ??
        (body.category === "pg" && scoringFormat === "gap" ? "ftv" : "total");
      const ftvFactor = body.ftv_factor ?? null;
      const teamBestCount = body.team_best_count ?? null;

      // A new comp starts HIDDEN unless the caller says otherwise. Public by
      // default meant every comp someone made to try GlideComp out sat in the
      // public list; going public is now the setup guide's last step. The DB
      // column default stays 0 — this INSERT always names the value.
      const test = body.test ?? true;
      const shareKey = newShareKey();

      const compResult = await c.env.DB.prepare(
        `INSERT INTO comp (name, creation_date, close_date, category, test, share_key, pilot_classes, default_pilot_class, gap_params, scoring_format, series_scoring, ftv_factor, team_best_count, timezone)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          body.name,
          now,
          closeDate,
          body.category,
          test ? 1 : 0,
          shareKey,
          JSON.stringify(pilotClasses),
          defaultClass,
          gapParams ? JSON.stringify(gapParams) : null,
          scoringFormat,
          seriesScoring,
          ftvFactor,
          teamBestCount,
          body.timezone ?? null
        )
        .run();

      const compId = compResult.meta.last_row_id;

      // Add creator as first admin
      await c.env.DB.prepare(
        "INSERT INTO comp_admin (comp_id, user_id) VALUES (?, ?)"
      )
        .bind(compId, user.id)
        .run();

      await audit(c.env.DB, c.var.user, compId, {
        subject_type: "comp",
        subject_id: compId,
        subject_name: body.name,
        description: body.close_date
          ? `Created competition "${body.name}"`
          : `Created competition "${body.name}" (close date defaulted to ${closeDate})`,
      });

      return c.json(
        {
          comp_id: encodeId(c.env.SQIDS_ALPHABET, compId),
          // The creator administers it; a hidden comp's URLs need the key.
          share_key: test ? shareKey : null,
          name: body.name,
          category: body.category,
          creation_date: now,
          close_date: closeDate,
          test,
          pilot_classes: pilotClasses,
          default_pilot_class: defaultClass,
          gap_params: gapParams,
          scoring_format: scoringFormat,
          series_scoring: seriesScoring,
          ftv_factor: ftvFactor,
          team_best_count: teamBestCount,
          timezone: body.timezone ?? null,
          open_igc_upload: true,
          open_registration: true,
        },
        201
      );
    }
  )

  // ── GET /api/comp ── List competitions
  .get("/api/comp", optionalAuth, async (c) => {
    const user = c.var.user;
    const alphabet = c.env.SQIDS_ALPHABET;
    // `?admin=1`: only the comps the caller administers, and none for a
    // visitor who is signed out. The point popup on every map asks this to
    // offer "Add waypoint to …" (frontend analysis/map-add-waypoint.ts), and
    // has no use for the public list.
    const adminOnly = c.req.query("admin") === "1";

    // Public comps: non-test, created within last 24 months
    const cutoff = new Date();
    cutoff.setMonth(cutoff.getMonth() - 24);
    const cutoffStr = cutoff.toISOString();

    const publicComps: { results: Record<string, unknown>[] } = adminOnly
      ? { results: [] }
      : await c.env.DB.prepare(
          `SELECT comp_id, name, category, creation_date, close_date, test, pilot_classes, default_pilot_class, gap_params, scoring_format, timezone, open_igc_upload, open_registration
           FROM comp
           WHERE test = 0 AND creation_date >= ?
           ORDER BY creation_date DESC`
        )
          .bind(cutoffStr)
          .all();

    let adminComps: { results: Record<string, unknown>[] } = { results: [] };

    if (user) {
      // A super admin administers every competition, so surface all comps —
      // including test comps created by any comp admin, which the public query
      // hard-filters out. A regular admin sees only comps they hold a
      // `comp_admin` row for.
      adminComps = isSuperAdmin(user)
        ? await c.env.DB.prepare(
            `SELECT c.comp_id, c.name, c.category, c.creation_date, c.close_date, c.test, c.share_key, c.pilot_classes, c.default_pilot_class, c.gap_params, c.scoring_format, c.timezone, c.open_igc_upload, c.open_registration
             FROM comp c
             ORDER BY c.creation_date DESC`
          ).all()
        : await c.env.DB.prepare(
            `SELECT c.comp_id, c.name, c.category, c.creation_date, c.close_date, c.test, c.share_key, c.pilot_classes, c.default_pilot_class, c.gap_params, c.scoring_format, c.timezone, c.open_igc_upload, c.open_registration
             FROM comp c
             JOIN comp_admin ca ON c.comp_id = ca.comp_id
             WHERE ca.user_id = ?
             ORDER BY c.creation_date DESC`
          )
            .bind(user.id)
            .all();
    }

    // Task date range per comp — the list shows when a comp *runs* (first
    // task to last task), not when its row was created.
    const taskDates = await c.env.DB.prepare(
      `SELECT comp_id, MIN(task_date) AS first_task_date, MAX(task_date) AS last_task_date
       FROM task GROUP BY comp_id`
    ).all();
    const datesByComp = new Map(
      taskDates.results.map((r) => [
        r.comp_id as number,
        {
          first_task_date: r.first_task_date as string,
          last_task_date: r.last_task_date as string,
        },
      ])
    );

    // Merge admin + public (deduped); ordering is applied after the merge.
    // A super admin administers every comp, so mark the public ones as
    // admin too.
    const superAdmin = isSuperAdmin(user);
    const adminIds = new Set(
      adminComps.results.map((r) => r.comp_id as number)
    );
    const merged = [
      ...adminComps.results.map((r) => ({
        ...encodeComp(alphabet, r),
        // So the list links straight to the URL that carries the key, and
        // the organiser's address bar is the share link from the first click.
        // Null for a hidden comp that has no key yet: the list stays a pure
        // read, and opening the comp mints one (GET /api/comp/:comp_id), then
        // moves the organiser onto the keyed URL.
        share_key: shareKeyFor(r, true),
        is_admin: true,
        pilot_classes: JSON.parse(r.pilot_classes as string),
        gap_params: r.gap_params ? JSON.parse(r.gap_params as string) : null,
        test: !!(r.test as number),
        open_igc_upload: !!(r.open_igc_upload as number),
        open_registration: !!(r.open_registration as number),
        first_task_date: datesByComp.get(r.comp_id as number)?.first_task_date ?? null,
        last_task_date: datesByComp.get(r.comp_id as number)?.last_task_date ?? null,
      })),
      ...publicComps.results
        .filter((r) => !adminIds.has(r.comp_id as number))
        .map((r) => ({
          ...encodeComp(alphabet, r),
          is_admin: superAdmin,
          pilot_classes: JSON.parse(r.pilot_classes as string),
          gap_params: r.gap_params ? JSON.parse(r.gap_params as string) : null,
          test: !!(r.test as number),
          open_igc_upload: !!(r.open_igc_upload as number),
          open_registration: !!(r.open_registration as number),
          first_task_date: datesByComp.get(r.comp_id as number)?.first_task_date ?? null,
          last_task_date: datesByComp.get(r.comp_id as number)?.last_task_date ?? null,
        })),
    ];

    // Most recent event first: the list displays each comp's task date range,
    // so sort by when the comp *ran* (last task date), not when its row was
    // inserted. Comps with no tasks yet fall back to creation_date. Task
    // dates (YYYY-MM-DD) and creation_date (ISO timestamp) both compare
    // lexicographically, so one string compare orders the mix correctly.
    merged.sort((a, b) => {
      const aKey =
        a.last_task_date ?? ((a as Record<string, unknown>).creation_date as string);
      const bKey =
        b.last_task_date ?? ((b as Record<string, unknown>).creation_date as string);
      return bKey.localeCompare(aKey);
    });

    return c.json({ comps: merged });
  })

  // ── GET /api/comp/:comp_id ── Get comp details
  .get(
    "/api/comp/:comp_id",
    optionalAuth,
    sqidsMiddleware,
    async (c) => {
      const compId = c.var.ids.comp_id!;
      const alphabet = c.env.SQIDS_ALPHABET;

      // One D1 round trip (two for a hidden comp minted a share key below):
      // the comp row with the caller's admin flag, and every read below, go
      // in one batch. Each query is a round trip to the D1 primary, and every
      // comp page waits on this route.
      const db = c.env.DB;
      const read = await readVisibleComp<Record<string, unknown>>(
        c,
        compId,
        `comp_id, name, category, creation_date, close_date, test, share_key, pilot_classes, default_pilot_class, gap_params, scoring_format, series_scoring, ftv_factor, team_best_count, timezone, open_igc_upload, open_registration, organiser_notes, settings_reviewed`,
        // Real organisers only (`comp_admin` rows). A site super admin can
        // administer without a row — that is `is_admin` below, not this list.
        // The public "Organised by" credit and the Access settings editor both
        // read `admins`, so injecting the super admin here used to name them
        // as an organiser of competitions they do not run.
        db.prepare(
          `SELECT u.email, u.name FROM comp_admin ca
           JOIN "user" u ON ca.user_id = u.id
           WHERE ca.comp_id = ?`
        ).bind(compId),
        // Tasks summary (xctsk is fetched only to derive the route facts
        // below; it is not echoed back in the response)
        db.prepare(
          `SELECT t.task_id, t.name, t.task_date, t.creation_date,
                  (t.xctsk IS NOT NULL) as has_xctsk, t.xctsk, t.practice,
                  EXISTS (SELECT 1 FROM task_track tt WHERE tt.task_id = t.task_id) AS has_tracks,
                  r.south, r.west, r.north, r.east
           FROM task t LEFT JOIN task_reach r ON r.task_id = t.task_id WHERE t.comp_id = ?
           ORDER BY t.task_date ASC, t.creation_date ASC`
        ).bind(compId),
        // Every task's classes, in primary-key order
        db.prepare(
          `SELECT tc.task_id, tc.pilot_class FROM task_class tc
           JOIN task t ON t.task_id = tc.task_id
           WHERE t.comp_id = ?
           ORDER BY tc.task_id, tc.pilot_class`
        ).bind(compId),
        db.prepare("SELECT COUNT(*) as cnt FROM comp_pilot WHERE comp_id = ?").bind(compId),
        // Waypoint count (setup-guide signal + nav count) — the set is one
        // JSON array per comp, so its length is the count. Absent row → 0.
        db.prepare(
          "SELECT json_array_length(waypoints) AS n FROM comp_waypoints WHERE comp_id = ?"
        ).bind(compId),
        // And the hazards and areas of interest drawn beside them, for the
        // copy page, which brings both or neither.
        db.prepare(
          "SELECT json_array_length(features, '$.features') AS n FROM comp_area_features WHERE comp_id = ?"
        ).bind(compId),
        compMapStatement(db, compId)
      );

      // A hidden comp opens for its admins and for whoever holds its link.
      if (!read) {
        return c.json({ error: "Competition not found" }, 404);
      }
      const { is_admin: isAdmin, ...comp } = read.comp;
      const [adminRows, taskRows, classRows, pilotRows, waypointRows, areaFeatureRows, mapRows] =
        read.rows;
      // A picture still to be painted is painted now that somebody wants it,
      // after this response, for the next reader.
      const { map, due: mapDue } = readCompMap(firstRow(mapRows));
      if (mapDue) afterResponse(c, paintCompMaps(c.env, { compId, known: true }));

      // A hidden comp's admin is about to be told its key; a comp from before
      // the column (or from the seeder or the importer) gets one now, minted in
      // the Worker like every other.
      if (comp.test && isAdmin && !comp.share_key) {
        comp.share_key = await ensureShareKey(c.env.DB, compId, null);
      }

      const admins = allRows<{ email: string; name: string }>(adminRows);
      const tasks = { results: allRows<Record<string, unknown>>(taskRows) };

      const taskClasses: Record<number, string[]> = {};
      for (const row of allRows<{ task_id: number; pilot_class: string }>(classRows)) {
        if (!taskClasses[row.task_id]) taskClasses[row.task_id] = [];
        taskClasses[row.task_id].push(row.pilot_class);
      }

      const pilotCount = firstRow<{ cnt: number }>(pilotRows);
      const waypointCount = firstRow<{ n: number }>(waypointRows);
      const areaFeatureCount = firstRow<{ n: number }>(areaFeatureRows);

      // Compute class coverage warnings. A practice day scores nobody towards
      // the competition, so a class it leaves out misses nothing.
      const pilotClasses = JSON.parse(comp.pilot_classes as string) as string[];
      const classCoverageWarnings = computeClassCoverageWarnings(
        (
          tasks.results as Array<{ task_id: number; task_date: string; practice: number }>
        ).filter((t) => !t.practice),
        taskClasses,
        pilotClasses
      );

      return c.json({
        ...serializeComp(alphabet, comp),
        // Past the gate above, anyone reading a hidden comp is entitled.
        share_key: shareKeyFor(comp, true),
        admins,
        is_admin: isAdmin,
        tasks: tasks.results.map((t) => {
          // Task-definition warnings only apply to GAP race tasks —
          // open-distance tasks are a single TAKEOFF with no speed section
          // or goal. The route is parsed once for all four facts.
          const isGap = ((comp.scoring_format as string) ?? "gap") === "gap";
          const route = taskListRouteFacts(t.xctsk as string | null, isGap);
          return {
            task_id: encodeId(alphabet, t.task_id as number),
            name: t.name,
            task_date: t.task_date,
            creation_date: t.creation_date,
            has_xctsk: !!(t.has_xctsk as number),
            // A practice day: scored, and never counted towards the comp.
            practice: !!(t.practice as number),
            pilot_classes: taskClasses[t.task_id as number] ?? [],
            missing_sss: route.missing_sss,
            missing_ess: route.missing_ess,
            line_goal: route.line_goal,
            // Enough geometry for the task list's compact route diagrams —
            // a trim of the stored xctsk, not the whole thing.
            route: route.route,
            // For the map of every task: whether there is a track to draw,
            // and how far the flights went once somebody has drawn them.
            has_tracks: !!(t.has_tracks as number),
            reach: reachOf(t as Parameters<typeof reachOf>[0]),
          };
        }),
        pilot_count: pilotCount?.cnt ?? 0,
        waypoint_count: waypointCount?.n ?? 0,
        area_feature_count: areaFeatureCount?.n ?? 0,
        settings_reviewed: !!(comp.settings_reviewed as number),
        class_coverage_warnings: classCoverageWarnings,
        // The ground its maps are drawn on, or null until one is painted
        // (routes/comp-map.ts serves the picture).
        map,
      });
    }
  )

  // ── PATCH /api/comp/:comp_id ── Update competition
  .patch(
    "/api/comp/:comp_id",
    requireAuth,
    sqidsMiddleware,
    requireCompAdmin,
    validated("json", updateCompSchema),
    async (c) => {
      const compId = c.var.ids.comp_id!;
      const body = c.req.valid("json");
      const alphabet = c.env.SQIDS_ALPHABET;

      // The pre-update row: what the audit diffs compare against, and what
      // the consistency check below reads for the fields the body omits.
      const current = await c.env.DB.prepare(
        `SELECT name, category, close_date, test, pilot_classes, default_pilot_class, gap_params, scoring_format, series_scoring, ftv_factor, team_best_count, timezone, open_igc_upload, open_registration, organiser_notes
         FROM comp WHERE comp_id = ?`
      )
        .bind(compId)
        .first<Record<string, unknown>>();
      if (!current) return c.json({ error: "Competition not found" }, 404);

      // Resolve the new timezone up front: an explicit name is stored as-is,
      // while null means "back to automatic" — re-derive it right away, from
      // the first route or the waypoints, so the change is visible immediately
      // (and stays null only when nothing yet says where the comp flies).
      const derivedTimezone =
        body.timezone === null ? await deriveTimezone(c.env.DB, compId) : null;
      const resolvedTimezone =
        body.timezone === null ? (derivedTimezone?.zone ?? null) : body.timezone;

      // Keep the formula's copy of the Wing in step with the Wing itself.
      //
      // Two cases, and the second is the one that bites: a body carrying
      // gap_params gets its scoring class derived, and a body that moves the
      // Wing while carrying NO gap_params has to rewrite the stored copy too —
      // otherwise it is left behind on the old wing, where the read side would
      // let it outrank the new one (see withWingScoring). Done here rather
      // than in the field table's toDb so the audit diff and the stored value
      // are the same object: describing a scoring change the write then
      // normalises away is exactly the class of lie issue #633 was about.
      const currentCategory: CompCategory = current.category === "pg" ? "pg" : "hg";
      const nextCategory: CompCategory = body.category ?? currentCategory;
      const patch = { ...body };
      if (patch.gap_params) {
        patch.gap_params = withWingScoring(patch.gap_params, nextCategory);
      } else if (
        patch.gap_params === undefined &&
        nextCategory !== currentCategory &&
        current.gap_params
      ) {
        patch.gap_params = withWingScoring(
          JSON.parse(current.gap_params as string) as NonNullable<
            typeof patch.gap_params
          >,
          nextCategory
        );
      }

      // The class settings as they will be after this same save: the default
      // must be one of the classes (checked only when the save touches either
      // — the stored pair is the stored pair), and the Class 2 list may name
      // only THIS comp's classes. Nothing has been written yet.
      const classesAfter =
        body.pilot_classes ??
        (JSON.parse(current.pilot_classes as string) as string[]);
      const classProblem = classRefusal(
        classesAfter,
        body.pilot_classes || body.default_pilot_class
          ? (body.default_pilot_class ?? (current.default_pilot_class as string))
          : null,
        patch.gap_params ? storedHgClass2Classes(patch.gap_params) : []
      );
      if (classProblem) return c.json(classProblem, 400);

      // The admin list, resolved to accounts BEFORE anything is written. A
      // list naming nobody with an account would leave the comp with no admin
      // at all, and finding that out after the UPDATE below meant a 500 with
      // the rest of the form already saved — half a save, and no word on
      // which field was wrong.
      const adminIds = body.admin_emails
        ? await resolveAdminIds(c.env.DB, body.admin_emails)
        : null;
      if (adminIds && adminIds.length === 0) {
        return c.json(
          {
            error:
              body.admin_emails?.length === 1
                ? "No GlideComp account uses that address. At least one admin must have a GlideComp account."
                : "No GlideComp account uses any of these addresses. At least one admin must have a GlideComp account.",
            field: "admin_emails",
          },
          400
        );
      }

      const plan = planPatch(
        patch,
        current,
        compFieldTable(patch, resolvedTimezone, derivedTimezone, currentCategory)
      );

      // Any successful settings save counts as "settings reviewed" for the
      // setup guide — including a Save that keeps every default — so the flag
      // is set unconditionally. Presentational only: no audit entry, no score
      // bump, and it is why the UPDATE always has something to write.
      await c.env.DB.prepare(
        `UPDATE comp SET ${["settings_reviewed = 1", ...plan.assignments].join(", ")} WHERE comp_id = ?`
      )
        .bind(...plan.values, compId)
        .run();

      // A save that states the class list brings the tasks in line with it:
      // a class the comp no longer has comes off every task that carried it
      // (task-classes.ts). After the UPDATE, so a failure here leaves the
      // state the task list already warns about, never a task changed for a
      // class the comp still lists.
      const taskClassChanges = body.pilot_classes
        ? await removeDroppedTaskClasses(c.env.DB, compId, body.pilot_classes)
        : [];

      // Scoring behaviour knobs apply to every task in the comp; a task that
      // lost a class is rescored whatever else the save changed.
      const bumpIds = new Set(taskClassChanges.map((t) => t.task_id));
      if (plan.bumpsScores) {
        for (const id of await taskIdsForComp(c.env.DB, compId)) bumpIds.add(id);
      }
      if (bumpIds.size > 0) await bumpAndRevalidateScores(c, [...bumpIds]);

      const compName = body.name ?? (current.name as string);
      await auditAll(c.env.DB, c.var.user, compId, [
        ...plan.audits.map((description) => ({
          subject_type: "comp" as const,
          subject_id: compId,
          subject_name: compName,
          description,
        })),
        // One line per task, in the words a task's own save uses.
        ...taskClassChanges.map((t) => ({
          subject_type: "task" as const,
          subject_id: t.task_id,
          subject_name: t.name,
          description: `Changed pilot classes from [${t.before.join(", ")}] to [${t.after.join(", ")}]`,
        })),
      ]);

      // The admin list, already resolved and checked above.
      if (adminIds) {
        await replaceAdmins(c.env.DB, compId, adminIds);
        await audit(c.env.DB, c.var.user, compId, {
          subject_type: "comp",
          subject_id: compId,
          subject_name: compName,
          description: `Updated admin list (${adminIds.length} admin${adminIds.length === 1 ? "" : "s"})`,
        });
      }

      // Return updated comp
      const updated = await c.env.DB.prepare(
        `SELECT comp_id, name, category, creation_date, close_date, test, share_key, pilot_classes, default_pilot_class, gap_params, scoring_format, series_scoring, ftv_factor, team_best_count, timezone, open_igc_upload, open_registration, organiser_notes
         FROM comp WHERE comp_id = ?`
      )
        .bind(compId)
        .first<Record<string, unknown>>();

      if (!updated) return c.json({ error: "Competition not found" }, 404);

      // Just hidden, or hidden before the column existed: the admin is about
      // to be told the key their URLs need, so make sure there is one.
      if (updated.test && !updated.share_key) {
        updated.share_key = await ensureShareKey(c.env.DB, compId, null);
      }

      const admins = await c.env.DB.prepare(
        `SELECT u.email, u.name FROM comp_admin ca
         JOIN "user" u ON ca.user_id = u.id
         WHERE ca.comp_id = ?`
      )
        .bind(compId)
        .all<{ email: string; name: string }>();

      return c.json({
        ...serializeComp(alphabet, updated),
        // requireCompAdmin: the caller administers this comp.
        share_key: shareKeyFor(updated, true),
        admins: admins.results,
      });
    }
  )

  // ── POST /api/comp/:comp_id/share-key ── Reset a hidden comp's link
  //
  // Writes a new share key, which retires every link shared so far: a URL
  // carrying the old key answers not-found to everyone but the comp's admins.
  // Admin-only like every write, and audit-logged — but the description never
  // names a key, because key holders can read a hidden comp's audit log.
  // No score bump: who can see a comp is not a scoring input.
  .post(
    "/api/comp/:comp_id/share-key",
    requireAuth,
    sqidsMiddleware,
    requireCompAdmin,
    async (c) => {
      const compId = c.var.ids.comp_id!;
      const comp = await c.env.DB.prepare(
        "SELECT name FROM comp WHERE comp_id = ?"
      )
        .bind(compId)
        .first<{ name: string }>();
      if (!comp) return c.json({ error: "Competition not found" }, 404);

      const shareKey = newShareKey();
      await c.env.DB.prepare("UPDATE comp SET share_key = ? WHERE comp_id = ?")
        .bind(shareKey, compId)
        .run();

      await audit(c.env.DB, c.var.user, compId, {
        subject_type: "comp",
        subject_id: compId,
        subject_name: comp.name,
        description: `Reset the link to hidden competition "${comp.name}" — links shared before now no longer open it`,
      });

      return c.json({ share_key: shareKey });
    }
  )

  // ── DELETE /api/comp/:comp_id ── Delete competition
  .delete(
    "/api/comp/:comp_id",
    requireAuth,
    sqidsMiddleware,
    requireCompAdmin,
    async (c) => {
      const compId = c.var.ids.comp_id!;

      // No audit() here: the comp's audit_log rows cascade away with it, so the
      // entry would go too. deleteCompStatements() records the deletion instead, in the
      // private comp_deletion table.

      // D1 cascade deletes handle child rows; the track files are R2's, so
      // they are named before the cascade removes the rows that do.
      await deleteWithTrackFiles(
        c.env.DB,
        c.env.R2,
        [
          trackFilesOf(
            c.env.DB,
            "task_id IN (SELECT task_id FROM task WHERE comp_id = ?)",
            compId
          ),
        ],
        deleteCompStatements(c.env.DB, c.var.user, compId)
      );

      return c.json({ success: true });
    }
  );

// ── Admin management helpers ──

/**
 * The accounts an admin list names, by email. An address no account uses is
 * left out; the caller refuses a list that resolves to nobody, before it
 * writes anything.
 */
async function resolveAdminIds(
  db: D1Database,
  emails: string[]
): Promise<string[]> {
  const placeholders = emails.map(() => "?").join(",");
  const users = await db
    // Whatever their capitals: an account's address is stored lower-case, and
    // "Jo@Club.org" typed here named an account that was then left out of the
    // list without a word.
    .prepare(`SELECT id FROM "user" WHERE email COLLATE NOCASE IN (${placeholders})`)
    .bind(...emails)
    .all<{ id: string }>();
  return users.results.map((u) => u.id);
}

/**
 * Replace a comp's admins with these accounts, in ONE batch. D1 runs a batch
 * as a transaction, so the comp is never left between the DELETE and the
 * INSERTs — with no admins at all — if one of them fails.
 */
async function replaceAdmins(
  db: D1Database,
  compId: number,
  userIds: string[]
): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM comp_admin WHERE comp_id = ?").bind(compId),
    ...userIds.map((userId) =>
      db
        .prepare("INSERT INTO comp_admin (comp_id, user_id) VALUES (?, ?)")
        .bind(compId, userId)
    ),
  ]);
}

// ── Class coverage warnings ──

function computeClassCoverageWarnings(
  tasks: Array<{ task_id: number; task_date: string }>,
  taskClasses: Record<number, string[]>,
  compPilotClasses: string[]
): Array<{ date: string; missing_classes?: string[]; inconsistent_groupings?: boolean }> {
  if (tasks.length === 0) return [];

  // Group tasks by date
  const byDate = new Map<string, number[]>();
  for (const t of tasks) {
    const ids = byDate.get(t.task_date) ?? [];
    ids.push(t.task_id);
    byDate.set(t.task_date, ids);
  }

  // Determine the canonical grouping from the first date
  const dates = [...byDate.keys()].sort();
  const firstDayTaskIds = byDate.get(dates[0])!;
  const canonicalGroupings = firstDayTaskIds
    .map((tid) => [...(taskClasses[tid] ?? [])].sort().join(","))
    .sort();

  const warnings: Array<{
    date: string;
    missing_classes?: string[];
    inconsistent_groupings?: boolean;
  }> = [];

  for (const date of dates) {
    const dayTaskIds = byDate.get(date)!;

    // Check missing classes
    const coveredClasses = new Set<string>();
    for (const tid of dayTaskIds) {
      for (const cls of taskClasses[tid] ?? []) {
        coveredClasses.add(cls);
      }
    }
    const missing = compPilotClasses.filter((c) => !coveredClasses.has(c));

    // Check grouping consistency
    const dayGroupings = dayTaskIds
      .map((tid) => [...(taskClasses[tid] ?? [])].sort().join(","))
      .sort();
    const inconsistent =
      JSON.stringify(dayGroupings) !== JSON.stringify(canonicalGroupings);

    if (missing.length > 0 || inconsistent) {
      warnings.push({
        date,
        ...(missing.length > 0 ? { missing_classes: missing } : {}),
        ...(inconsistent ? { inconsistent_groupings: true } : {}),
      });
    }
  }

  return warnings;
}
