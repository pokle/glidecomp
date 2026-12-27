import {
  ftvDiscardFactor,
  calculatedFtv,
  computeFtvForPilot,
  type FtvTaskStatus,
} from "@glidecomp/engine";
import { rankByTotalScore, type TaskScoreResponse } from "./scoring";

/**
 * A competition's official standings: the per-task scores summed per pilot
 * per class, or re-aggregated under FTV (S7F §16), then ranked with shared
 * ties. One implementation for the comp scores endpoint and for the comp
 * analysis, which correlates its metrics against this same ranking (engine
 * review 2026-10-20, finding 5.1) — two copies would let the analysis
 * measure against a ranking nobody publishes.
 *
 * Pure: no D1, no R2. The caller loads the stored task scores.
 */

export interface StandingsComp {
  category: string | null;
  scoring_format: string;
  series_scoring: string;
  ftv_factor: number | null;
}

export interface StandingsTask {
  task_id: string;
  task_date: string;
  classes: TaskScoreResponse["classes"];
}

/** Class day-winner's score on that task is kept for FTV (validity units). */
type TaskEntry = {
  task_id: string;
  task_date: string;
  score: number;
  rank: number;
  /**
   * What the pilot did that day, so a page of one pilot's competition can say
   * "goal in 1:37:55" or "62.3 km" beside each task without fetching every
   * task's scores. Copied from the task's own result; not used in any total.
   */
  made_goal: boolean;
  flown_distance: number;
  speed_section_time: number | null;
  winner_score: number;
  ftv_status?: FtvTaskStatus;
  ftv_counted_score?: number;
  validity?: number;
};

type PilotTotals = {
  pilot_name: string;
  comp_pilot_id: string;
  team_name: string | null;
  total_score: number;
  tasks: TaskEntry[];
  calculated_ftv?: number;
};

export function buildCompStandings(
  comp: StandingsComp,
  taskScores: StandingsTask[],
  teamByPilot: Map<string, string | null> = new Map(),
  /**
   * The comp's own class order (`comp.pilot_classes`). The standings follow
   * it, because a page opens on their first class: in the order the tasks
   * list their classes, an empty Floater came before an Open of five
   * pilots, and the scores page opened on an empty table. A class the comp
   * no longer lists keeps its place after the listed ones.
   */
  classOrder: readonly string[] = []
) {
  // Maps, because a class is called whatever the organiser typed, and an
  // object treats some keys specially ("2" sorts ahead of the order they went
  // in). Each class: its pilots by id, and each task's day-winner's score.
  const classTotals = new Map<string, Map<string, PilotTotals>>();
  const classTaskWinner = new Map<string, Map<string, number>>();

  for (const task of taskScores) {
    for (const cls of task.classes) {
      // S7F 2026 §16 (PG only): a stopped task with a task validity
      // under 0.05 (the winner has fewer than 50 points) is excluded
      // from the competition ranking. It stays on the task's own scores
      // page — only the comp aggregation skips it.
      if (
        comp.category === "pg" &&
        comp.scoring_format === "gap" &&
        cls.stopped &&
        cls.task_validity.task < 0.05
      ) {
        continue;
      }
      const totals = classTotals.get(cls.pilot_class) ?? new Map<string, PilotTotals>();
      classTotals.set(cls.pilot_class, totals);
      const winners = classTaskWinner.get(cls.pilot_class) ?? new Map<string, number>();
      classTaskWinner.set(cls.pilot_class, winners);
      const winnerScore = cls.pilots.reduce(
        (max, p) => Math.max(max, p.total_score),
        0
      );
      winners.set(task.task_id, winnerScore);
      for (const pilot of cls.pilots) {
        const entry = totals.get(pilot.comp_pilot_id) ?? {
          pilot_name: pilot.pilot_name,
          comp_pilot_id: pilot.comp_pilot_id,
          team_name: teamByPilot.get(pilot.comp_pilot_id) ?? null,
          total_score: 0,
          tasks: [],
        };
        totals.set(pilot.comp_pilot_id, entry);
        // Default (sum-of-tasks) total; overwritten below under FTV.
        entry.total_score += pilot.total_score;
        entry.tasks.push({
          task_id: task.task_id,
          task_date: task.task_date,
          score: pilot.total_score,
          rank: pilot.rank,
          made_goal: pilot.made_goal,
          flown_distance: pilot.flown_distance,
          speed_section_time: pilot.speed_section_time,
          winner_score: winnerScore,
        });
      }
    }
  }

  // FTV (S7F §16): applies to GAP comps set to FTV with more than one task
  // (a single task can't discard anything). Pure re-aggregation over the
  // per-task scores — no task is re-scored.
  const ftvActive =
    comp.series_scoring === "ftv" &&
    comp.scoring_format === "gap" &&
    taskScores.length > 1;
  const ftvFactor = ftvActive
    ? comp.ftv_factor ?? ftvDiscardFactor(taskScores.length)
    : null;

  if (ftvActive && ftvFactor !== null) {
    for (const [clsKey, pilots] of classTotals) {
      const target = calculatedFtv(
        [...(classTaskWinner.get(clsKey)?.values() ?? [])],
        ftvFactor
      );
      for (const entry of pilots.values()) {
        const res = computeFtvForPilot(
          entry.tasks.map((t) => ({
            taskId: t.task_id,
            score: t.score,
            winnerScore: t.winner_score,
          })),
          target
        );
        entry.total_score = res.total;
        entry.calculated_ftv = target;
        const byId = new Map(res.tasks.map((t) => [t.taskId, t]));
        for (const t of entry.tasks) {
          const b = byId.get(t.task_id);
          if (!b) continue;
          t.ftv_status = b.status;
          t.ftv_counted_score = b.countedScore;
          t.validity = b.validity;
        }
      }
    }
  }

  // Build the ranked scores per class. rankByTotalScore applies S7A
  // §5.2.5.4 ties (equal published totals share a rank; no tie-break) to
  // whatever total_score holds — the sum, or the FTV total set above.
  const place = (cls: string) => {
    const i = classOrder.indexOf(cls);
    return i === -1 ? classOrder.length : i;
  };
  // A stable sort, so classes the comp does not list keep the tasks' order.
  const classScores = [...classTotals]
    .sort(([a], [b]) => place(a) - place(b))
    .map(
    ([pilotClass, pilots]) => ({
      pilot_class: pilotClass,
      pilots: rankByTotalScore([...pilots.values()]).map((p) => ({
        pilot_name: p.pilot_name,
        comp_pilot_id: p.comp_pilot_id,
        team_name: p.team_name,
        rank: p.rank,
        total_score: p.total_score,
        ...(p.calculated_ftv !== undefined
          ? { calculated_ftv: p.calculated_ftv }
          : {}),
        // Drop the internal winner_score; surface FTV fields when present.
        tasks: p.tasks.map((t) => ({
          task_id: t.task_id,
          task_date: t.task_date,
          score: t.score,
          rank: t.rank,
          made_goal: t.made_goal,
          flown_distance: t.flown_distance,
          speed_section_time: t.speed_section_time,
          ...(t.ftv_status !== undefined
            ? {
                ftv_status: t.ftv_status,
                ftv_counted_score: t.ftv_counted_score,
                validity: t.validity,
              }
            : {}),
        })),
      })),
    })
  );

  return { classScores, ftvActive, ftvFactor };
}
