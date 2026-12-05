/**
 * How to read the separation tables — written once, rendered twice.
 *
 * These paragraphs used to sit inline, above and below the tables: on the comp
 * page that was 87 words of intro, 128 words explaining three column headers
 * and an 85-word verdict legend, all before the first row. A reader could not
 * tell the finding from the fine print because both wore the same grey.
 *
 * So each note now hangs off the header that raises its question, behind a ⓘ
 * (rac/explain.tsx). The ⓘ is `print:hidden` and a popover cannot exist on
 * paper, so every note ALSO renders through {@link HowToReadFootnote}, which
 * is print-only. Both call the same component here — that is the point of this
 * module. A note edited in one place cannot drift from the other, and nothing
 * that left the reading flow left the page.
 *
 * PRINT-ONLY, and not visible-like the metric glossary, because these popovers
 * hold the WHOLE note. The glossary earns its place on screen: it is 26 entries
 * a reader may want in bulk, and each ⓘ links into it. Rendering this one
 * visibly as well would simply put the paragraphs back under the table they
 * were lifted out of — measured, it made the comp page taller than before the
 * change. So there is no link out of these popovers either: there is nowhere to
 * go that the popover has not already said.
 */
import { cn } from "@/react/lib/utils";
import { Footnote, type FootnoteLevel } from "./Footnotes";
import { MIN_CORRELATION_N } from "./types";

export const HOW_TO_READ_ID = "how-to-read";

/** What each verdict chip means, in the thresholds behind it. The chips read
 * as plain English ("could be chance"); this is where the statistics they
 * stand for are spelled out, so the plain words are never the whole story a
 * curious reader can get. */
export function VerdictLegend() {
  return (
    <>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        <dt className="font-medium">clear pattern</dt>
        <dd>strength of 0.5 or more, in either direction</dd>
        <dt className="font-medium">some pattern</dt>
        <dd>0.3 or more</dd>
        <dt className="font-medium">faint pattern</dt>
        <dd>below 0.3</dd>
        <dt className="font-medium">could be chance</dt>
        <dd>
          with the ranks shuffled at random, a strength this big turns up more
          than 5% of the time
        </dd>
        <dt className="font-medium">too few pilots</dt>
        <dd>fewer than {MIN_CORRELATION_N} with a value</dd>
      </dl>
      <p>
        We call something a pattern only when it is stronger than luck would
        give with that many pilots. The fewer the pilots, the stronger it must
        be: with 5 pilots, their order on the behaviour must match their order
        in the results almost exactly.
      </p>
    </>
  );
}

/** Which way the sign points. Shared by both pages. The figure shown is the
 * correlation with DOING WELL: the engine's coefficient against rank, with its
 * sign turned over (units.ts, shownRho), because rank 1 being the best rank
 * made a good behaviour read as negative. */
export function RankDirectionNote() {
  return (
    <p>
      A behaviour where more of it went with doing well shows a{" "}
      <strong>positive</strong> strength, to the right of centre. Where less
      of it went with doing well, the strength is negative, to the left.
    </p>
  );
}

/* ── Comp page columns ─────────────────────────────────────────────────── */

export function AcrossTasksNote() {
  return (
    <>
      <p>
        Each badge is the strength of this behaviour on one task, and its
        number is the number of the task. The table is in the order of the
        average of those strengths, with the signs kept, weighted by the
        number of pilots measured on each task. A behaviour that pulled the
        same way every day comes first, because days that pull opposite ways
        cancel each other there.
      </p>
      <RankDirectionNote />
    </>
  );
}

export function DayToDayNote() {
  return (
    <>
      <p>
        Reads only the tasks that showed a pattern, which are the solid
        badges. A <strong>hollow badge</strong> is a day whose strength could
        be chance. A behaviour that depends on the day is a finding, not a
        fault.
      </p>
      <p>
        A behaviour that keeps its direction and its strength across every task
        tells you about flying. A behaviour that changes between tasks tells you about the
        weather on those days.
      </p>
    </>
  );
}

export function AgainstCompScoresNote() {
  return (
    <p>
      A separate reading. For each pilot, it takes their percentile in the
      field on this behaviour on each task, and averages those over the tasks
      they flew. It then compares the pilots&rsquo; order on that average with
      their order in the overall results. The verdict and the pilot count
      belong to that reading.
    </p>
  );
}

/* ── Task page columns ─────────────────────────────────────────────────── */

/**
 * What "strength" is. `named` adds the one line that names the statistic: it
 * is said once, on "How this was measured", and nowhere a reader meets the
 * figure first.
 */
export function StrengthNote({ named = false }: { named?: boolean }) {
  return (
    <>
      <p>
        How closely the pilots&rsquo; order on this behaviour matched their
        order in the results on this task, from −1 to +1. At +1, the pilot
        with the most of it placed first, the next placed second, and so on
        down the field. At −1 the order is exactly reversed. Near 0 there is
        no link between the two orders.
      </p>
      <RankDirectionNote />
      {named ? (
        <p>
          The figure is Spearman&rsquo;s rank correlation (ρ) between the
          behaviour and the published ranks, with its sign turned over so that
          a positive figure means more of the behaviour went with better
          ranks.
        </p>
      ) : null}
    </>
  );
}

export function PilotsMeasuredNote() {
  return (
    <p>
      How much of the analysed field the behaviour applied to — a reading drawn
      from half the field is thinner than one drawn from all of it.
    </p>
  );
}

/** Why a strong-looking coefficient on ONE task is not yet a finding. */
export function OneDayCaveatNote({ behaviourCount }: { behaviourCount: number }) {
  return (
    <p>
      Rank {behaviourCount} behaviours against one day&rsquo;s ranks and a few
      will look strong on luck alone — the ones worth believing are those that
      repeat across tasks in the competition-level analysis.
    </p>
  );
}

/** Why the outcome-check table exists at all. */
export function OutcomeChecksNote({ openDistance = false }: { openDistance?: boolean }) {
  // An open-distance report's two "outcome" rows are the FACTORS of the
  // score (speed made good × time on task = distance). Neither has to
  // follow the ranks alone, so a weak pattern there is a finding and not a
  // fault — the race sentence would say the opposite of the truth.
  if (openDistance) {
    return (
      <p>
        Distance is speed made good multiplied by time on task, so these two
        are the parts of the score, not behaviours. One of them has to follow
        the ranks. Which one, and how closely, says whether the pilots who
        went further flew faster or flew longer.
      </p>
    );
  }
  return (
    <p>
      A sanity check: these should always follow the ranks. A weak pattern
      here means a fault in the numbers, not in anyone&rsquo;s flying.
    </p>
  );
}

/** The heading over the rows a ranking shows apart from the behaviours. */
export function outcomeHeading(openDistance: boolean): string {
  return openDistance ? "The score taken apart" : "Outcome checks";
}

/** The one line under that heading. */
export function outcomeIntro(openDistance: boolean): string {
  return openDistance
    ? "These are the two parts of the score, not behaviours: distance is speed multiplied by time."
    : "These measure the result, not a behaviour, so they always follow the ranks.";
}

/* ── The printed form ──────────────────────────────────────────────────── */

/**
 * Every note above, rendered statically FOR PRINT ONLY — see the module note.
 * On screen the ⓘ popovers are the way in, and they carry the same components.
 *
 * `page` picks the column set, because the two tables do not share columns:
 * the comp aggregate has Each task / Day to day / Against comp scores,
 * the per-task ranking has Strength / Pilots measured.
 */
export function HowToReadFootnote({
  page,
  behaviourCount,
  className,
  level,
  printOnly = true,
  outcomeChecks = true,
  openDistance = false,
}: {
  page: "comp" | "task";
  /** Drives the one-day caveat's wording on the task page. */
  behaviourCount?: number;
  className?: string;
  level?: FootnoteLevel;
  /**
   * Whether this is only the printed twin of the ⓘ popovers beside the table.
   * True where it sits under the table it explains (the comp report), because
   * the paragraphs on screen would put back exactly what the popovers were
   * introduced to take away. False on "How this was measured", where being
   * readable is the whole point of the page.
   */
  printOnly?: boolean;
  /**
   * Whether the report has an outcome-check table to explain. An
   * open-distance report has none (the outcome checks need a course), and a
   * note about a table that is not there reads as a missing table.
   */
  outcomeChecks?: boolean;
  /** An open-distance report: its outcome rows are the two parts of the
   * score, which the note then says. */
  openDistance?: boolean;
}) {
  return (
    <div className={cn(printOnly && "hidden print:block", className)}>
      <Footnote id={HOW_TO_READ_ID} level={level} title="How to read the table">
      {page === "comp" ? (
        <>
          <NoteBlock title="Each task">
            <AcrossTasksNote />
          </NoteBlock>
          <NoteBlock title="Day to day">
            <DayToDayNote />
          </NoteBlock>
          <NoteBlock title="Against comp scores">
            <AgainstCompScoresNote />
          </NoteBlock>
        </>
      ) : (
        <>
          <NoteBlock title="Strength">
            <StrengthNote named={!printOnly} />
          </NoteBlock>
          <NoteBlock title="Pilots measured">
            <PilotsMeasuredNote />
          </NoteBlock>
          {behaviourCount !== undefined ? (
            <NoteBlock title="One task is not a finding">
              <OneDayCaveatNote behaviourCount={behaviourCount} />
            </NoteBlock>
          ) : null}
        </>
      )}
      <NoteBlock title="What it means">
        <VerdictLegend />
      </NoteBlock>
      {outcomeChecks ? (
        <NoteBlock title={outcomeHeading(openDistance)}>
          <OutcomeChecksNote openDistance={openDistance} />
        </NoteBlock>
      ) : null}
      </Footnote>
    </div>
  );
}

export function NoteBlock({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="break-inside-avoid">
      <p className="font-medium">{title}</p>
      <div className="space-y-2 text-muted-foreground">{children}</div>
    </div>
  );
}
