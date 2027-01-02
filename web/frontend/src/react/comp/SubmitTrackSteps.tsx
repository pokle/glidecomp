/**
 * The pieces the submit-track flow is assembled from: one card of the form,
 * the registration picker, the help a refusal carries, and the receipt for
 * an accepted track. What comes from the chosen files (the file button, the
 * competition, a card for each file, the logger's pilot) is in
 * SubmitTrackFiles.tsx.
 *
 * Split out of SubmitTrackForm, which carried all of them below the component
 * that uses them and ran to 1,180 lines. The flow's decisions still live in
 * submit-track.ts, DOM-free and directly tested; this is only the rendering.
 */
import { CloudUploadIcon, MapIcon, ReceiptTextIcon, UserIcon, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { Button, LinkButton } from "@/react/rac/button";
import { Card } from "@/react/rac/card";
import { Alert, AlertDescription, AlertTitle } from "@/react/rac/alert";
import { Input, Label } from "@/react/rac/field";
import { useOptionalFormState } from "@/react/rac/form";
import type { FootActions } from "@/react/rac/page-foot";
import { Loading } from "@/react/rac/progress";
import { ChoiceList, SearchableChoiceList } from "@/react/rac/choice-list";
import { useUnits } from "../lib/units";
import { pilotPath, taskTracksMapPath } from "../lib/slug";
import type { PilotListEntry } from "./types";
import {
  IDENTIFIER_KINDS,
  NEW_PILOT_SENTINEL,
  formatClockInZone,
  formatDuration,
  formatRetryAfter,
  formatTrackAltitude,
  formatTrackDistance,
  needsSignIn,
  sameName,
  SUBMIT_FIELD,
  type FlightSummaryWire,
  type IdentifierKind,
  type RegistrationState,
  type SubmitError,
  type SubmitTrackResult,
} from "./submit-track";
import { SUBMIT_STRINGS as S } from "./submit-strings";


/**
 * The card of the form that is about all the files at once: the button that
 * chooses them, and the competition they go to. Each file is a card of its
 * own, with everything else (SubmitTrackFiles.tsx, FileCard).
 *
 * The steps carried numbers until 5 December 2026. Only the file step is on
 * the page at first, and each file is then a card of its own, so a count of
 * steps no longer described the page (owner's decision).
 *
 * `fields` are the kit-form fields that answer it: while one of them carries
 * an error, the card's border says so too.
 */
export function StepBox({
  title,
  children,
  fields = [],
}: {
  title: string;
  children: React.ReactNode;
  fields?: readonly string[];
}) {
  const fieldErrors = useOptionalFormState()?.fieldErrors;
  const highlight = fields.some((f) => fieldErrors?.[f]);
  // A highlighted step keeps the card background and states itself with the
  // border. A translucent `bg-destructive/5` would have replaced `bg-card`
  // rather than sitting on it, tinting the page through instead of the panel.
  return (
    <Card className={highlight ? "border-destructive/40" : undefined}>
      <h2 className="text-sm font-semibold">{title}</h2>
      <div>{children}</div>
    </Card>
  );
}

/**
 * "Which registration are you?" — asked of a signed-in pilot when the comp
 * holds registrations nobody has claimed.
 *
 * This exists because the alternative is worse than a question. An organiser
 * who typed a pilot's email wrongly used to get a SECOND roster entry for that
 * pilot, silently: their own entry empty, a self-made one carrying the track,
 * and a pilot count that feeds launch validity (S7F §10.1) counting a phantom.
 *
 * Nothing is preselected, deliberately. Preselecting the likeliest candidate
 * is exactly how somebody files a track against a stranger without noticing —
 * and the list is ORDERED by name likeness, which is a hint, never a verdict.
 */
/**
 * True when the submitter's own registration is a QUESTION: the roster holds
 * entries nobody has claimed, and one of them may be theirs. Every other
 * state is something the page knows and says ({@link RegistrationNote}).
 */
export function registrationAsks(
  registration: RegistrationState | null
): registration is Extract<RegistrationState, { state: "choose" }> {
  return registration?.state === "choose";
}

/**
 * What the page knows of the submitter's own registration, when there is
 * nothing to ask: that the entry their track is filed under is not under
 * their account's name, or that submitting adds them. Said under the pilot
 * of a file that is their own, on its card. The entry itself is named by the
 * pilot row ({@link SUBMIT_STRINGS.ownEntry}), so it is not said twice.
 *
 * It was a card of its own, "Who is the track for?", until 5 December 2026.
 * A card with a question for a title and no question in it, under a file
 * card that had already named the pilot (owner's question).
 *
 * Nothing while there IS a question: {@link RegistrationPicker} asks it.
 */
export function RegistrationNote({
  registration,
  accountName,
}: {
  registration: RegistrationState | null;
  /** The signed-in account's name, to say when the entry carries another. */
  accountName: string | null | undefined;
}) {
  // Null means "we do not know yet", which is NOT "you are new". Saying so
  // is the honest render.
  if (registration === null) {
    return <Loading className="text-sm">Checking your registration…</Loading>;
  }
  if (registration.state === "linked") {
    // The pilot row above already names the entry, so there is nothing to
    // add unless that name is not the account's. Then it is said, because the account may have been linked to somebody else's
    // entry: an organiser's was linked to a pilot's in Big K 2026, and every
    // "Myself" upload of theirs went to that pilot.
    const entryName = registration.comp_pilot.registered_pilot_name;
    if (!accountName || sameName(entryName, accountName)) return null;
    return <p className="text-sm text-muted-foreground">{S.entryNotYours(accountName)}</p>;
  }
  if (registration.state === "new") {
    return (
      <p className="text-sm text-muted-foreground">
        {registration.may_register
          ? "You're not on the roster yet. Submitting adds you."
          : registration.full
            ? "You're not on the roster, and it is full. Ask the organiser."
            : "You're not on the roster, and this competition doesn't let pilots add themselves. Ask the organiser."}
      </p>
    );
  }
  return null;
}

export function RegistrationPicker({
  registration,
  chosen,
  onChoose,
  onIdentifier,
  identifierOverride,
  accountEmail,
  accountName,
  forOthers,
}: {
  registration: RegistrationState | null;
  chosen: string | null;
  onChoose: (value: string) => void;
  onIdentifier: (v: { kind: IdentifierKind; value: string } | null) => void;
  identifierOverride: { kind: IdentifierKind; value: string } | null;
  accountEmail: string;
  accountName: string | null | undefined;
  /** The submitter may file for other pilots: warn that this list is not for that. */
  forOthers: boolean;
}) {
  const [showIdent, setShowIdent] = useState(false);
  const [kind, setKind] = useState<IdentifierKind>("civl_id");
  const [value, setValue] = useState("");
  const find = () => onIdentifier(value.trim() ? { kind, value: value.trim() } : null);

  // Nothing to ask: the page says what it knows beside the pilot.
  if (!registrationAsks(registration)) {
    return <RegistrationNote registration={registration} accountName={accountName} />;
  }

  const candidates = registration.candidates;
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">
        {registration.matched_by
          ? "That's registered here. Which entry is yours?"
          : "Which of these is you?"}
      </p>
      {forOthers ? <p className="text-sm text-muted-foreground">{S.notForOthers}</p> : null}
      {/* Full-width rows, not a radio dot beside a line of text (#638). This
          is the picker that exists so a pilot's registration is never guessed
          — the one place a mis-tap files a track under somebody else's entry —
          so it is the picker that most wants a 44px target. The name leads and
          the class and masked email become its secondary line, which is the
          same three pieces of text with the identifying one given the weight.
          RAC composes the accessible name from both. */}
      <ChoiceList
        aria-label="Which registration are you?"
        name={SUBMIT_FIELD.registration}
        value={chosen ?? ""}
        onChange={onChoose}
        options={[
          ...candidates.map((cand) => ({
            value: cand.comp_pilot_id,
            label: cand.registered_pilot_name,
            // The entry the file's logger last flew for is first, and says
            // so. It is not chosen for them: a logger may propose, never
            // dispose (docs/track-submission.md, "Which logger is this?").
            description: [
              cand.pilot_class,
              cand.notify_email_masked,
              cand.logger_match ? S.loggerMatchedEntry : null,
            ]
              .filter(Boolean)
              .join(" · "),
          })),
          ...(registration.may_register
            ? [
                {
                  value: NEW_PILOT_SENTINEL,
                  label: "None of these — register me as a new pilot",
                },
              ]
            : []),
        ]}
      />

      {showIdent ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="flex flex-col gap-2 sm:w-56">
            <SearchableChoiceList
              label="Find me by"
              value={kind}
              onChange={(v) => setKind(v as IdentifierKind)}
              options={IDENTIFIER_KINDS}
              searchLabel="Find me by"
            />
          </div>
          <div className="flex flex-1 flex-col gap-2">
            <Label htmlFor="reg-ident-value">
              {IDENTIFIER_KINDS.find((k) => k.value === kind)?.label}
            </Label>
            <Input
              id="reg-ident-value"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              // Enter here finds the pilot, as Find me does. Left to the form,
              // it would submit the track.
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                find();
              }}
            />
          </div>
          <Button variant="outline" onPress={find}>
            Find me
          </Button>
        </div>
      ) : (
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          onPress={() => {
            setShowIdent(true);
            setValue(accountEmail && kind === "email" ? accountEmail : "");
          }}
        >
          I'm registered under a different name
        </Button>
      )}
      {identifierOverride && candidates.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Nothing on this roster answers to that. Pick yourself from the list, or
          ask the organiser.
        </p>
      ) : null}
    </div>
  );
}

/**
 * What a pilot can do about a refusal no field of the form can fix: sign in,
 * wait, or write to the organiser. Shown under the refusal's message beside
 * Submit (the kit form's `help`).
 *
 * Where the pilot cannot fix it themselves — a duplicated roster row, a comp
 * that has closed — it names the organiser and links a real mailto, exactly as
 * the public comp page does.
 */
export function RefusalHelp({ failure }: { failure: SubmitError }) {
  const organisers = failure.organisers ?? [];
  return (
    <>
      {needsSignIn(failure.code) ? (
        <p className="mt-2">
          <LinkButton
            size="sm"
            href={`/signin?next=${encodeURIComponent(
              typeof window === "undefined" ? "/submit" : window.location.pathname
            )}`}
          >
            Sign in to submit
          </LinkButton>
        </p>
      ) : null}
      {failure.retry_after_seconds ? (
        <p className="mt-2">
          Try again {formatRetryAfter(failure.retry_after_seconds)}.
        </p>
      ) : null}
      {organisers.length > 0 ? (
        <p className="mt-2">
          {organisers.length === 1 ? "Organiser: " : "Organisers: "}
          {organisers.map((o, i) => (
            <span key={o.email}>
              {i > 0 ? ", " : ""}
              {o.name} (
              <a className="underline underline-offset-4" href={`mailto:${o.email}`}>
                {o.email}
              </a>
              )
            </span>
          ))}
        </p>
      ) : null}
    </>
  );
}

/**
 * What we received.
 *
 * The scores are a background revalidation away and depend on everyone else's
 * tracks, so this is the moment — and the only cheap one — at which a pilot
 * can notice they sent yesterday's file. Hence the times and the distance
 * rather than a bare tick.
 *
 * Several files were several submissions, and each gets its own receipt in
 * the order it was sent: a pilot checking four days wants each day's facts
 * beside that day's score card, not a count.
 *
 * There may be none yet: a track that got no answer is kept on the device
 * (SubmitOutbox.tsx says so above this), and its receipt arrives when it goes.
 */
export function TracksAccepted({ results }: { results: readonly SubmitTrackResult[] }) {
  return (
    <div className="flex flex-col gap-4">
      {results.length > 1 ? (
        <h2 className="text-base font-semibold">{S.severalSubmitted(results.length)}</h2>
      ) : null}
      {results.map((result, i) =>
        results.length > 1 ? (
          <Card key={`${result.taskId}/${result.compPilotId}/${i}`}>
            <TrackReceipt result={result} />
            <div>
              <LinkButton variant="outline" href={outcomeOf(result).to}>
                {outcomeOf(result).label}
              </LinkButton>
            </div>
          </Card>
        ) : (
          <TrackReceipt key="only" result={result} />
        )
      )}
      {results.some((r) => !r.unscored) ? (
        <p className="text-sm text-muted-foreground">
          Scores are provisional — they move as other pilots submit.
        </p>
      ) : null}
    </div>
  );
}

/**
 * The way to what a submission made: the pilot's score card for the task, or
 * the flight itself where the task has no score card: it has no route, or was
 * cancelled.
 */
export function outcomeOf(result: SubmitTrackResult): {
  label: string;
  icon: LucideIcon;
  to: string;
} {
  if (result.unscored) {
    return {
      // The report card's name for the same page.
      label: "Climbs and glides",
      icon: MapIcon,
      to: taskTracksMapPath(result.compId, result.taskId, result.compPilotId),
    };
  }
  return {
    label: "View provisional score card",
    icon: ReceiptTextIcon,
    to: pilotPath(
      result.compId,
      result.compName,
      result.taskId,
      result.taskName,
      result.compPilotId,
      result.pilotName
    ),
  };
}

/**
 * The buttons under the receipts. One track's score card is the main one: it
 * is the answer to "what did my track do". Several have one on each receipt,
 * beside that day's facts.
 *
 * No "Go to the task" here. The task page is one click on from the score
 * card, and a second button beside it only asks the pilot to choose between
 * two things they cannot tell apart.
 */
export function tracksAcceptedFoot({
  results,
  onAnother,
  signedIn,
}: {
  results: readonly SubmitTrackResult[];
  onAnother: () => void;
  signedIn: boolean;
}): FootActions {
  return [
    results.length === 1 && outcomeOf(results[0]!),
    { label: "Submit another track", icon: CloudUploadIcon, onAction: onAnother },
    signedIn && { label: "My Flights", icon: UserIcon, to: "/u/me" },
  ];
}

/**
 * The flight in a tracklog, as facts a pilot can recognise it by: on the
 * receipt, and beside each track on the page that restores one
 * (pages/RestoreTrackPage.tsx).
 */
export function FlightFacts({
  summary: s,
  timezone,
}: {
  summary: FlightSummaryWire;
  timezone: string | null;
}) {
  const units = useUnits();
  return (
    <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(7rem,100%),1fr))] gap-x-6 gap-y-2 text-sm">
      <Fact label="Date" value={s.flight_date ?? "Not stated in the file"} />
      <Fact label="Take off" value={formatClockInZone(s.takeoff_at, timezone)} />
      <Fact label="Landing" value={formatClockInZone(s.landing_at, timezone)} />
      <Fact label="Airborne" value={formatDuration(s.duration_seconds)} />
      <Fact label="Track length" value={formatTrackDistance(s.track_length_m, units)} />
      <Fact label="Highest point" value={formatTrackAltitude(s.max_altitude_m, units)} />
      {s.header_glider_type ? <Fact label="Glider" value={s.header_glider_type} /> : null}
      {s.header_pilot_name ? (
        <Fact label="Named in the file" value={s.header_pilot_name} />
      ) : null}
    </dl>
  );
}

/** One accepted track: what it was filed as, and the flight. */
function TrackReceipt({ result }: { result: SubmitTrackResult }) {
  const s = result.flightSummary;
  const findings = result.trackQuality.findings;

  return (
    <div className="flex flex-col gap-4">
      <Alert>
        <AlertTitle>
          {result.duplicate
            ? S.alreadySubmitted
            : result.replaced
              ? "Track replaced"
              : "Track submitted"}
          {result.pilotName ? ` for ${result.pilotName}` : ""}
        </AlertTitle>
        <AlertDescription>
          <p>
            {result.taskName ? `${result.taskName}, ` : ""}
            {result.compName ?? "your competition"}.{" "}
            {/* A file already on file changed nothing, and says so in place of
                asking the pilot to check a flight they checked the first
                time. */}
            {result.duplicate ? S.alreadySubmittedBody : "Check this is the right flight."}
            {result.unscored === "no-route"
              ? " This task has no route, so the flight is not scored."
              : result.unscored === "cancelled"
                ? " This task was cancelled, so the flight is not scored."
                : ""}
          </p>
        </AlertDescription>
      </Alert>

      {s ? <FlightFacts summary={s} timezone={result.timezone} /> : null}

      {findings.length > 0 ? (
        <Alert variant="destructive">
          <AlertTitle>
            {result.trackQuality.hard_failed
              ? "This track will not be scored as it stands"
              : "This track needs checking"}
          </AlertTitle>
          <AlertDescription>
            {findings.map((f) => (
              <p key={f.id}>{f.detail}</p>
            ))}
            <p className="mt-2">
              It&rsquo;s saved anyway. Submitting another file replaces it.
            </p>
          </AlertDescription>
        </Alert>
      ) : null}

      {/* The logger that wrote this file last flew for somebody else here. It
          is on the public log too. Said to the submitter because they are the
          one person who can tell a lent instrument from a mis-filed track. */}
      {result.loggerLastFlewFor ? (
        <p className="rounded-md border border-warning/50 bg-warning/10 p-3 text-sm">
          {S.loggerLastFlewFor(result.loggerLastFlewFor)}
        </p>
      ) : null}

      {result.notified?.emailed ? (
        <p className="text-sm text-muted-foreground">
          We emailed {result.notified.masked_to ?? "the pilot"} to tell them
          {result.replaced
            ? " their track was replaced."
            : " a track was submitted for them."}
        </p>
      ) : null}
      {/* "no address" only. The other reasons — the address IS the submitter's
          own, or the file was already on file and nothing changed — need no
          line: telling somebody we did not email them about a thing they just
          did would be noise. */}
      {result.notified &&
      !result.notified.emailed &&
      result.notified.reason === "no_registered_email" ? (
        <p className="text-sm text-muted-foreground">
          We could not email a confirmation — no address is registered for this
          pilot. Tell the organiser if this was not you.
        </p>
      ) : null}
    </div>
  );
}

export function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-medium">{value}</dd>
    </div>
  );
}
