/**
 * "Which pilot has this logger flown for?"
 *
 * Asked by the submit form the moment a file is chosen, before anybody has
 * said who they are: the file's A record names the device that wrote it
 * (`igcLoggerId()` in the engine), and the tracks already filed say whose
 * device that has been. The answer lets the form open with "Submitting for
 * Jane Smith" and a way to say otherwise, where it used to open with a blank
 * identifier field (track-logger.ts; docs/track-submission.md, "Which logger
 * is this?").
 *
 * STRICTLY READ-ONLY, and an answer is only ever a PROPOSAL. A person sees
 * the name and confirms it or picks another. Nothing is filed, claimed or
 * linked here.
 *
 * Public, because the pilot it serves is signed out, and because it tells
 * nobody anything they could not already read: a competition's tracks are
 * public downloads, each one opens with its logger's ID, and the track list
 * says whose each is. So the gate is the READ gate (`hiddenFromViewer`): a
 * hidden competition answers as a missing one unless the caller administers
 * it or holds its link.
 *
 * POST rather than GET because the IDs go in a body, not a URL: a logger ID
 * is not a secret, but it is one person's device, and query strings land in
 * access logs, `Referer` and browser history.
 */

import { Hono } from "hono";
import { z } from "zod";
import type { PublicEnv } from "../env";
import { encodeId } from "../sqids";
import { sqidsMiddleware } from "../middleware/sqids";
import { optionalAuth } from "../middleware/auth";
import { hiddenFromViewer } from "../comp-visibility";
import { validated } from "../validators";
import { LOGGER_LOOKUP_MISSES, addressBucket, chargeBudget, peekBudget } from "../rate-limit";
import {
  MAX_LOGGERS_PER_LOOKUP,
  findLoggerPilots,
  isPlausibleLoggerId,
  type LoggerPilot,
} from "../track-logger";

const resolveSchema = z.object({
  logger_ids: z.array(z.string().max(80)).min(1).max(MAX_LOGGERS_PER_LOOKUP),
});

/** A proposed pilot, as the form is told about them. */
export interface LoggerPilotWire {
  comp_pilot_id: string;
  name: string;
  pilot_class: string;
  /** `comp`: this logger's last track here is theirs. `account`: its last
   * track anywhere was filed for an account that is on this roster. */
  via: LoggerPilot["via"];
  /** The task that track was for — only for `comp`. */
  last_task?: { task_id: string; name: string; task_date: string };
}

export function toLoggerPilotWire(alphabet: string, pilot: LoggerPilot): LoggerPilotWire {
  return {
    comp_pilot_id: encodeId(alphabet, pilot.comp_pilot_id),
    name: pilot.registered_pilot_name,
    pilot_class: pilot.pilot_class,
    via: pilot.via,
    ...(pilot.last
      ? {
          last_task: {
            task_id: encodeId(alphabet, pilot.last.task_id),
            name: pilot.last.task_name,
            task_date: pilot.last.task_date,
          },
        }
      : {}),
  };
}

export const loggerRoutes = new Hono<PublicEnv>().post(
  // A static segment under a comp, mounted ahead of compRoutes so it beats
  // `/api/comp/:comp_id` — the same placement as registration/resolve.
  "/api/comp/:comp_id/logger/resolve",
  optionalAuth,
  sqidsMiddleware,
  validated("json", resolveSchema),
  async (c) => {
    const compId = c.var.ids.comp_id!;
    const db = c.env.DB;
    const alphabet = c.env.SQIDS_ALPHABET;
    const clientIp = addressBucket(c.req.header("cf-connecting-ip") ?? "unknown");
    c.header("Cache-Control", "private, no-store");

    // The budget is charged for lookups that find nobody (below), so a caller
    // over it is somebody guessing. Turned away before any work is done.
    const budget = await peekBudget(db, "logger-miss", clientIp, LOGGER_LOOKUP_MISSES);
    if (!budget.allowed) {
      return c.json(
        {
          error: "That is more lookups than we accept in a day.",
          code: "rate_limited",
          retry_after_seconds: budget.retryAfterSeconds,
        },
        429,
        { "Retry-After": String(budget.retryAfterSeconds) }
      );
    }

    const comp = await db
      .prepare("SELECT comp_id, test, share_key FROM comp WHERE comp_id = ?")
      .bind(compId)
      .first<{ comp_id: number; test: number; share_key: string | null }>();
    if (!comp) return c.json({ error: "Competition not found" }, 404);
    if (await hiddenFromViewer(db, compId, comp, c.var.user, c.var.ids.comp_key)) {
      return c.json({ error: "Competition not found" }, 404);
    }

    const asked = [...new Set(c.req.valid("json").logger_ids)].filter(isPlausibleLoggerId);
    const found = await findLoggerPilots(db, compId, asked);

    // Real pilots mostly hit: their logger has flown before. A sweep through
    // made-up IDs mostly misses, and that is what pays.
    if (found.size < asked.length || asked.length === 0) {
      await chargeBudget(db, "logger-miss", clientIp, LOGGER_LOOKUP_MISSES);
    }

    const loggers: Record<string, LoggerPilotWire> = {};
    for (const [loggerId, pilot] of found) {
      loggers[loggerId] = toLoggerPilotWire(alphabet, pilot);
    }
    return c.json({ loggers });
  }
);
