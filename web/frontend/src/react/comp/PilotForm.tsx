/**
 * One pilot's editor — a PAGE of its own (/comp/:id/pilots/:pilotId, or
 * /pilots/new), reached from a row of the pilots list (comp/PilotList.tsx) or
 * its +. The route lives in pages/CompPilotPage.tsx; this is the form.
 *
 * **A page, not a sheet over the list.** It was a full-screen sheet until
 * 2026-11, and on an iPhone that sheet sometimes stopped answering taps: a
 * fixed layer over a scrolled page, after a keyboard had come and gone, was
 * drawn in one place and hit-tested in another. Every workaround (scroll
 * locks, history entries for Back, scroll resets) imitated something a page
 * does natively, so editing became a page: Back is the browser's Back, the
 * keyboard behaves as on any form, and the list keeps its scroll by the
 * router's restoration. See the overlays rule in docs/interaction-guide.md.
 *
 * **Save saves this pilot, and only this pilot** (Add, on a new one). It is
 * in the page's bar, with Cancel on the other side (rac/form-page.tsx,
 * issue #863): live only when something changed, or, on a new pilot, once
 * there is a name. An existing pilot is a PATCH
 * of the fields that changed (comp/pilot-edit.ts), a new one a POST. A pilot
 * is a row of its own on the server, with its own audited route, so there is
 * nothing to batch — and on a hill with one bar of signal, a morning of
 * roster edits waiting on one Save is a morning one stray tap can lose.
 *
 * It is a kit `Form` (rac/form.tsx), which owns what happens when Save does
 * not work: the form's own checks and the server's refusals land under the
 * field they are about, focused and scrolled into view, and one about no
 * field in the banner that is first in the column. Field `name`s are what the
 * server's refusals are mapped onto (SERVER_FIELDS).
 *
 * Leaving with unsaved edits asks first for Cancel, a reload, a tab close or
 * a link; Back is left to the browser, as on any page.
 *
 * Remove is at the foot, apart from everything else, and asks first — naming
 * the tracks that go with the pilot. A pilot who is on the list twice is
 * merged instead (pages/CompPilotMergePage.tsx, from ⋯), and both Remove's
 * card and a line over the form say so where another entry looks like theirs.
 */
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { MergeIcon, Trash2Icon } from "lucide-react";
import { Button } from "@/react/rac/button";
import { TextField } from "@/react/rac/field";
import { FIELD_NAME, asFieldNames } from "./pilot-field-names";
import { FormSection, useFormAction, useFormState } from "@/react/rac/form";
import { Radio, RadioGroup } from "@/react/rac/radio-group";
import { FormPage } from "@/react/rac/form-page";
import { api } from "../../comp/api";
import { useConfirm } from "../lib/confirm";
import { underCompPilots } from "../lib/crumbs";
import { compPilotMergePath } from "../lib/slug";
import { toast } from "../lib/toast";
import { formatRankingMonth, listLabel } from "./civl-rankings";
import { emptyRow, normalizeRow, pilotToRow, type CompPilot, type ParsedRow } from "./csv";
import {
  confirmHint,
  createBody,
  draftProblems,
  emailHint,
  isBlankDraft,
  isDirtyDraft,
  linkedAccountLine,
  linkedAgain,
  patchBody,
  unlinkWords,
  LINK_AGAIN_HINT,
  NOT_LINKED,
  type EntryLinkFacts,
} from "./pilot-edit";
import { TeamField } from "./TeamField";
import { matchTeam, teamKey, type RosterTeam } from "./team-names";
import { countOf } from "../lib/format";

/** The sporting-body IDs in the "Other IDs" group, in the CSV's order. */
const OTHER_IDS = [
  ["safa_id", "SAFA ID"],
  ["ushpa_id", "USHPA ID"],
  ["bhpa_id", "BHPA ID"],
  ["dhv_id", "DHV ID"],
  ["ffvl_id", "FFVL ID"],
  ["fai_id", "FAI ID"],
] as const;

/** The server's name for each field → the field's `name` in this form. */
const SERVER_FIELDS: Record<string, string> = {
  registered_pilot_name: FIELD_NAME.name,
  registered_pilot_email: FIELD_NAME.email,
  registered_pilot_glider: "glider",
  registered_pilot_civl_id: "civl_id",
  registered_pilot_safa_id: "safa_id",
  registered_pilot_ushpa_id: "ushpa_id",
  registered_pilot_bhpa_id: "bhpa_id",
  registered_pilot_dhv_id: "dhv_id",
  registered_pilot_ffvl_id: "ffvl_id",
  registered_pilot_fai_id: "fai_id",
  team_name: FIELD_NAME.team_name,
};

type DraftKey = Exclude<keyof ParsedRow, "comp_pilot_id">;

/**
 * Where a score came from, under the field that holds it: the CIVL list and
 * month a fill copied it from, or that an organiser typed it.
 */
function pointsSource(draft: ParsedRow): string | undefined {
  if (!normalizeRow(draft).wprs_points) return undefined;
  if (!draft.civl_ranking_slug) return "Set by an organiser";
  return `From ${listLabel(draft.civl_ranking_slug)}, ${formatRankingMonth(draft.civl_ranking_date ?? null)}`;
}

export function PilotForm({
  compId,
  compName,
  compClasses,
  pilot,
  initialName,
  teams,
  alike = [],
  onDone,
}: {
  /** The comp's id as it goes in URLs (share key and all, for a hidden comp). */
  compId: string;
  compName: string;
  compClasses: string[];
  /** The pilot to edit, or null for a new one. */
  pilot: CompPilot | null;
  /** The roster's teams, for the Team field (comp/TeamField.tsx). */
  teams: RosterTeam[];
  /** Other entries that may be this pilot (comp/pilot-merge.ts). */
  alike?: CompPilot[];
  /** A new pilot's name, from a search that found nobody. */
  initialName?: string;
  /** Saved or removed: back to the list. */
  onDone: () => void;
}) {
  const [start] = useState<ParsedRow>(() =>
    pilot ? pilotToRow(pilot) : { ...emptyRow(compClasses), name: initialName ?? "" }
  );
  const [draft, setDraft] = useState<ParsedRow>(start);
  // The team name "New team" was chosen for, if any: a name that is no team
  // saves only once that choice has been made.
  const [newTeam, setNewTeam] = useState<string | null>(null);
  // Set the moment a save or a remove lands, so the guard stands down before
  // the page navigates away.
  const [finished, setFinished] = useState(false);

  /**
   * The draft as it will be sent: a team name that IS a roster team (only
   * case, spacing or accents differ) goes under the roster's spelling.
   */
  const toSend = (): ParsedRow => {
    const team = draft.team_name?.trim() ?? "";
    const exact = team ? matchTeam(team, teams).exact : null;
    return exact ? { ...draft, team_name: exact.name } : draft;
  };

  /** The form's own checks: the draft's, then the team's. */
  const problems = (): Record<string, string | undefined> => {
    const found: Record<string, string | undefined> = draftProblems(draft, compClasses);
    const team = draft.team_name?.trim() ?? "";
    const unchanged = !!pilot && teamKey(team) === teamKey(pilot.team_name ?? "");
    const chosen = newTeam !== null && teamKey(newTeam) === teamKey(team);
    if (team && !unchanged && !chosen && !matchTeam(team, teams).exact) {
      found.team_name = `Choose a team from the list, or New team: ${team}.`;
    }
    return found;
  };

  /** Whether leaving would lose anything. */
  const unsaved = pilot ? isDirtyDraft(start, draft) : !isBlankDraft(draft);

  const finish = () => {
    setFinished(true);
    onDone();
  };

  return (
    <FormPage
      crumbs={underCompPilots(compId, compName)}
      title={pilot?.name ?? "New pilot"}
      description={
        pilot && alike.length > 0 ? (
          <LookAlikes compId={compId} compName={compName} pilot={pilot} alike={alike} />
        ) : undefined
      }
      actions={
        pilot
          ? [
              {
                id: "merge",
                label: "Merge with another pilot…",
                icon: MergeIcon,
                to: compPilotMergePath(compId, compName, pilot.comp_pilot_id, pilot.name),
              },
            ]
          : undefined
      }
      validate={() => (unsaved ? asFieldNames(problems()) : {})}
      fieldNames={SERVER_FIELDS}
      onSubmit={async () => {
        if (!unsaved) return undefined;
        return pilot
          ? api.api.comp[":comp_id"].pilot[":comp_pilot_id"].$patch({
              param: { comp_id: compId, comp_pilot_id: pilot.comp_pilot_id },
              json: patchBody(pilot, toSend()),
            })
          : api.api.comp[":comp_id"].pilot.$post({
              param: { comp_id: compId },
              json: createBody(toSend()),
            });
      }}
      onSuccess={async (res) => {
        if (res) {
          const saved = await res.json();
          toast.success(`Saved ${saved.name}`);
        }
        finish();
      }}
      // Stands down the moment a save or a remove lands, before the page
      // navigates away.
      dirty={unsaved && !finished}
      // Save once something changed; Add once the new pilot has a name (the
      // class starts chosen, and the form's checks say the rest).
      canCommit={pilot ? unsaved : !!normalizeRow(draft).name}
      submitLabel={pilot ? "Save" : "Add"}
      pendingLabel={pilot ? "Saving" : "Adding"}
      guard={{
        title: "Discard changes?",
        message: pilot ? `Your changes to ${pilot.name} are not saved.` : "This pilot is not saved.",
      }}
      danger={
        pilot ? (
          <RemovePilot compId={compId} compName={compName} pilot={pilot} onRemoved={finish} />
        ) : undefined
      }
    >
      <PilotFields
        compId={compId}
        compClasses={compClasses}
        pilot={pilot}
        draft={draft}
        setDraft={setDraft}
        teams={teams}
        onNewTeam={setNewTeam}
      />
    </FormPage>
  );
}

/** The form's body: inside it, so it can read and report its errors. */
function PilotFields({
  compId,
  compClasses,
  pilot,
  draft,
  setDraft,
  teams,
  onNewTeam,
}: {
  compId: string;
  compClasses: string[];
  pilot: CompPilot | null;
  draft: ParsedRow;
  setDraft: React.Dispatch<React.SetStateAction<ParsedRow>>;
  teams: RosterTeam[];
  onNewTeam: (name: string) => void;
}) {
  const confirm = useConfirm();
  const { pending } = useFormState();
  // Confirm, Unlink and Link are not the form's submit: a refusal goes in the form's
  // banner, focused, like a failed Save.
  const linking = useFormAction();
  // The link as it is now, so the page says so without a reload.
  const [link, setLink] = useState<EntryLinkFacts | null>(pilot);
  // The button that was pressed goes when the link changes, so focus goes to
  // the line that says what the link is.
  const linkLine = useRef<HTMLParagraphElement>(null);
  const linkChanged = link !== pilot;
  useEffect(() => {
    if (linkChanged) linkLine.current?.focus();
  }, [link, linkChanged]);

  const set = (key: DraftKey, value: string) =>
    setDraft((d) =>
      key === "wprs_points"
        ? // A typed score is the organiser's own number, so the list and
          // month it may have come from stop being true of it.
          { ...d, wprs_points: value, civl_ranking_slug: null, civl_ranking_date: null }
        : { ...d, [key]: value }
    );
  const text = (key: DraftKey) => (draft[key] ?? "") as string;
  const account = link
    ? (linkedAccountLine(link) ??
      (linkChanged || link.link_state === "unlinked" ? NOT_LINKED : null))
    : null;
  // Link account is about the address that is stored, so not while the field
  // holds another.
  const canLinkAgain =
    link?.link_state === "unlinked" && text("email").trim() === (pilot?.email ?? "");

  // Confirm and Unlink name the account this page shows: the server refuses if
  // the entry has passed to another since (routes/pilot.ts).
  const param = () => ({ comp_id: compId, comp_pilot_id: pilot!.comp_pilot_id });
  const request = () => ({ param: param(), json: { linked_account: link!.linked_account! } });
  const entry = api.api.comp[":comp_id"].pilot[":comp_pilot_id"];

  // An organiser's word that the account is this pilot's. Nothing is asked
  // first: Unlink takes it back.
  async function confirmLink() {
    const res = await linking.run(() => entry["confirm-link"].$post(request()), { key: "confirm" });
    if (!res) return;
    setLink(await res.json());
    toast.success(`Confirmed ${pilot!.name}’s account`);
  }

  // Drops the account link and nothing else: the way to undo a registration
  // somebody claimed by mistake.
  async function unlink() {
    const words = unlinkWords(pilot!, link!);
    const ok = await confirm({ title: words.title, message: words.message, confirmLabel: "Unlink" });
    if (!ok) return;
    const res = await linking.run(() => entry.unlink.$post(request()), { key: "unlink" });
    if (!res) return;
    setLink(await res.json());
    toast.success(words.done);
  }

  // Unlink pressed by mistake: the account with the address on the entry, back.
  async function linkAgain() {
    const res = await linking.run(() => entry.link.$post({ param: param() }), { key: "link" });
    if (!res) return;
    const linked = await res.json();
    setLink(linked);
    toast.success(linkedAgain(pilot!.name, linked));
  }

  return (
    <>
      {/* Six named parts, in the order an organiser fills them in, and none
          folds away: Other IDs used to, and a field behind a fold is one
          nobody finds — the reader scanning for it, or the kit moving focus
          to it when it is the field with the problem. */}
      <div className="flex flex-col gap-4">
        <FormSection title="Required">
          <TextField
            label="Name"
            name={FIELD_NAME.name}
            value={text("name")}
            onChange={(v) => set("name", v)}
            autoComplete="off"
          />
          <RadioGroup
            label="Class"
            name="pilot_class"
            value={draft.pilot_class || null}
            onChange={(v) => set("pilot_class", v)}
            orientation="horizontal"
          >
            {/* A row of thumb-sized targets: the kit's radio is as tall as its
                text, and a comp's classes are few enough to sit side by side. */}
            <div className="flex flex-wrap gap-x-5">
              {compClasses.map((c) => (
                <Radio key={c} value={c} className="min-h-11 pr-1 text-base md:text-sm">
                  {c}
                </Radio>
              ))}
            </div>
          </RadioGroup>
        </FormSection>

        {/* The glider is how people pick the pilot out in the air (and a
            rough read of their flying). Nothing scores it, so it can be as
            descriptive as a spotter needs. */}
        <FormSection title="In the air">
          <TextField
            label="Glider"
            name="glider"
            autoComplete="off"
            value={text("glider")}
            onChange={(v) => set("glider", v)}
            description="Make, model and colours, so they can be picked out in the air — e.g. green and yellow Airborne F2-190."
          />
        </FormSection>

        <FormSection title="Contact">
          {/* Which account the entry is linked to: the field below is the
              roster's own, and is empty for a pilot who joined by uploading a
              track. `break-words` because an address has no space to wrap at
              on a narrow phone. */}
          {account ? (
            <p
              ref={linkLine}
              tabIndex={-1}
              className="rounded-sm text-sm break-words text-muted-foreground"
            >
              {account}
            </p>
          ) : null}
          {pilot && link?.link_state === "unconfirmed" ? (
            <p className="text-sm text-muted-foreground">{confirmHint(pilot)}</p>
          ) : null}
          {link?.linked ? (
            <div className="flex flex-wrap gap-2">
              {link.link_state === "confirmed" ? null : (
                <Button
                  variant="outline"
                  size="sm"
                  isPending={linking.pendingKey === "confirm"}
                  pendingLabel="Confirming"
                  isDisabled={pending || linking.pending}
                  onPress={() => void confirmLink()}
                >
                  Confirm account
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                isPending={linking.pendingKey === "unlink"}
                pendingLabel="Unlinking"
                isDisabled={pending || linking.pending}
                onPress={() => void unlink()}
              >
                Unlink account
              </Button>
            </div>
          ) : null}
          {canLinkAgain ? (
            <>
              <p className="text-sm text-muted-foreground">{LINK_AGAIN_HINT}</p>
              <Button
                variant="outline"
                size="sm"
                className="self-start"
                isPending={linking.pendingKey === "link"}
                pendingLabel="Linking"
                isDisabled={pending || linking.pending}
                onPress={() => void linkAgain()}
              >
                Link account
              </Button>
            </>
          ) : null}
          <TextField
            label="Email"
            name={FIELD_NAME.email}
            type="email"
            inputMode="email"
            autoComplete="off"
            value={text("email")}
            onChange={(v) => set("email", v)}
            description={emailHint(link)}
          />
        </FormSection>

        <FormSection title="CIVL">
          <TextField
            label="CIVL ID"
            name="civl_id"
            inputMode="numeric"
            autoComplete="off"
            value={text("civl_id")}
            onChange={(v) => set("civl_id", v)}
          />
          {/* Spelled out: an organiser filling in a roster may not know the
              acronym, and this is where they meet the number. */}
          <TextField
            label="World Pilot Ranking Scheme points"
            name="wprs_points"
            inputMode="decimal"
            autoComplete="off"
            value={text("wprs_points")}
            onChange={(v) => set("wprs_points", v)}
            description={pointsSource(draft)}
          />
        </FormSection>

        <FormSection title="Team">
          <TeamField
            value={text("team_name")}
            onChange={(v) => set("team_name", v)}
            teams={teams}
            onNewTeam={onNewTeam}
          />
          <TextField
            label="Driver"
            name="driver_contact"
            autoComplete="off"
            value={text("driver_contact")}
            onChange={(v) => set("driver_contact", v)}
          />
        </FormSection>

        <FormSection title="Other IDs">
          {OTHER_IDS.map(([key, label]) => (
            <TextField
              key={key}
              label={label}
              name={key}
              autoComplete="off"
              value={text(key)}
              onChange={(v) => set(key, v)}
            />
          ))}
        </FormSection>

      </div>
    </>
  );
}

/**
 * The one destructive action: in the form's danger card, last on the page
 * and apart from Save, and behind a question.
 */
function RemovePilot({
  compId,
  compName,
  pilot,
  onRemoved,
}: {
  compId: string;
  compName: string;
  pilot: CompPilot;
  onRemoved: () => void;
}) {
  const confirm = useConfirm();
  const { pending } = useFormState();
  // Its refusal goes in the form's banner, focused, like a failed Save.
  const removal = useFormAction();

  async function remove() {
    const n = pilot.track_count;
    const ok = await confirm({
      title: `Remove ${pilot.name}?`,
      message: n > 0 ? `Their ${countOf(n, "track")} will be deleted too.` : undefined,
      confirmLabel: "Remove",
      destructive: true,
    });
    if (!ok) return;
    const res = await removal.run(() =>
      api.api.comp[":comp_id"].pilot[":comp_pilot_id"].$delete({
        param: { comp_id: compId, comp_pilot_id: pilot.comp_pilot_id },
      })
    );
    if (!res) return;
    toast.success(`Removed ${pilot.name}`);
    onRemoved();
  }

  return (
    <>
      <p className="text-sm text-muted-foreground">
        Removing a pilot deletes their tracks. If they are on the list twice,{" "}
        <Link
          className="underline underline-offset-4"
          to={compPilotMergePath(compId, compName, pilot.comp_pilot_id, pilot.name)}
        >
          merge the two entries
        </Link>{" "}
        instead.
      </p>
      <Button
        variant="destructive"
        isPending={removal.pending}
        pendingLabel="Removing"
        isDisabled={pending}
        onPress={() => void remove()}
      >
        <Trash2Icon className="size-4" aria-hidden="true" />
        Remove this pilot
      </Button>
    </>
  );
}

/** Another entry that may be this pilot. It proposes, and decides nothing. */
function LookAlikes({
  compId,
  compName,
  pilot,
  alike,
}: {
  compId: string;
  compName: string;
  pilot: CompPilot;
  alike: CompPilot[];
}) {
  const only = alike.length === 1 ? alike[0]! : null;
  return (
    <span className="[overflow-wrap:anywhere]">
      {only ? only.name : `${alike.length} other entries`} may be the same pilot.{" "}
      <Link
        className="underline underline-offset-4"
        to={compPilotMergePath(
          compId,
          compName,
          pilot.comp_pilot_id,
          pilot.name,
          only?.comp_pilot_id
        )}
      >
        {only ? "Compare the two entries" : "Compare them"}
      </Link>
    </span>
  );
}
