/**
 * What this task did to the pilot's competition score.
 *
 * The report card ends at the task total, which leaves the reader's last
 * question unanswered: so where does that put me? On an FTV comp the answer
 * can even be "nowhere" — a task can be discarded entirely — and a pilot who
 * has just read a full accounting of 579.5 points deserves to know that
 * before they go looking for them in the scores.
 *
 * Fetched CLIENT-SIDE ONLY, deliberately, and absent from the SSR loader.
 * `/api/comp/:id/scores` is the whole comp: every pilot × every task. Adding
 * it to the report card's server render would multiply that page's payload
 * for one closing paragraph, on the page that is the site's SEO centrepiece.
 * It is supplementary — the score is fully explained without it — so it
 * arrives after hydration and simply does not appear if the request fails.
 *
 * The section itself is always there, in the server's HTML too: it also holds
 * the facts of record about the score (`children`), which need no request.
 */
import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import type { FtvTaskStatus } from "@glidecomp/engine";
import type { CompScores } from "../loaders";
import { formatScore, ordinal } from "../lib/format";
import { compPath } from "../lib/slug";
import { Card } from "@/react/rac/card";
import { PRACTICE_LABEL, PRACTICE_NOT_COUNTED } from "./practice-words";

interface TaskInCompScore {
  /** Where the pilot sits in their class overall. */
  rank: number;
  fieldSize: number;
  compTotal: number;
  /** What this task contributed to that total. */
  taskScore: number;
  seriesScoring: "total" | "ftv";
  /** FTV comps only: how this task counted toward the pilot's total
   * (engine FtvTaskStatus — 'full' | 'partial' | 'discarded'). */
  ftvStatus?: FtvTaskStatus;
  ftvCountedScore?: number;
}

function findTaskInCompScore(
  compScores: CompScores,
  taskId: string,
  compPilotId: string
): TaskInCompScore | null {
  for (const cls of compScores.class_scores) {
    const idx = cls.pilots.findIndex((p) => p.comp_pilot_id === compPilotId);
    if (idx < 0) continue;
    const pilot = cls.pilots[idx];
    const task = pilot.tasks.find((t) => t.task_id === taskId);
    if (!task) return null;
    return {
      rank: pilot.rank,
      fieldSize: cls.pilots.length,
      compTotal: pilot.total_score,
      taskScore: task.score,
      seriesScoring: compScores.series_scoring,
      ftvStatus: task.ftv_status,
      ftvCountedScore: task.ftv_counted_score,
    };
  }
  return null;
}

export function TaskInCompScores({
  compId,
  compName,
  taskId,
  compPilotId,
  practice,
  children,
}: {
  compId: string;
  compName: string | null;
  taskId: string;
  compPilotId: string;
  /** A practice day: it is in no total, so none is asked for. */
  practice: boolean;
  /** The facts of record about this task's score, last in the section. */
  children?: ReactNode;
}) {
  const [score, setScore] = useState<TaskInCompScore | null>(null);

  useEffect(() => {
    let cancelled = false;
    setScore(null);
    if (practice) return;
    (async () => {
      try {
        const res = await fetch(
          `/api/comp/${encodeURIComponent(compId)}/scores`,
          { credentials: "include" }
        );
        if (!res.ok) return;
        const compScores = (await res.json()) as CompScores;
        if (!cancelled) setScore(findTaskInCompScore(compScores, taskId, compPilotId));
      } catch {
        // Supplementary: a failure here leaves the section out, and the score
        // above it is explained in full regardless.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [compId, taskId, compPilotId, practice]);

  return (
    <Card>
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="font-semibold">This task in the competition</h2>
        {score ? (
          <span className="shrink-0 font-semibold tabular-nums">
            {ordinal(score.rank)} of {score.fieldSize}
          </span>
        ) : null}
      </div>
      {practice ? (
        <p className="text-sm text-muted-foreground">
          {PRACTICE_LABEL}. {PRACTICE_NOT_COUNTED}
        </p>
      ) : null}
      {score ? <CompTotalSentence score={score} /> : null}
      <p className="text-xs text-muted-foreground">
        <Link to={`${compPath(compId, compName)}/scores`} className="underline underline-offset-2">
          Full competition scores
        </Link>
      </p>
      {children}
    </Card>
  );
}

function CompTotalSentence({ score }: { score: TaskInCompScore }) {
  const discarded = score.ftvStatus === "discarded";
  const partial = score.ftvStatus === "partial";
  return (
    <p className="text-sm text-muted-foreground">
      {/* The FTV cases first: "your 579.5 points did not count" is the one
          thing a reader must not have to infer from a total that does not
          add up. */}
      {discarded ? (
        <>
          Under Fixed Total Validity this task was <strong>discarded</strong> —
          it was among your weakest and does not count toward your{" "}
          {formatScore(score.compTotal)}-point competition total.
        </>
      ) : partial ? (
        <>
          Under Fixed Total Validity this task counted{" "}
          <strong>in part</strong>:{" "}
          {formatScore(score.ftvCountedScore ?? score.taskScore)} of its{" "}
          {formatScore(score.taskScore)} points went into your{" "}
          {formatScore(score.compTotal)}-point competition total.
        </>
      ) : (
        <>
          These {formatScore(score.taskScore)} points are part of your{" "}
          {formatScore(score.compTotal)}-point competition total.
        </>
      )}
    </p>
  );
}
