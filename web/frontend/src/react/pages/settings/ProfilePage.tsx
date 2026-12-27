import { useEffect, useState } from "react";
import { CardGrid } from "@/react/rac/card";
import { FieldGroup, TextField } from "@/react/rac/field";
import type { Answer } from "@/react/rac/form";
import { Loading } from "@/react/rac/progress";
import { fetchWithRetry } from "@/react/lib/retry";
import { api } from "../../../comp/api";
import { underSettings } from "../../lib/crumbs";
import { FormPage } from "@/react/rac/form-page";
import { SettingsPage } from "../../components/SettingsPage";
import { useUser } from "../../lib/user";
import { ID_FIELDS, NAME_CONTACT_FIELDS, PROFILE_FIELDS } from "../../../auth/account";
import { groupTitle } from "./nav";

type ProfileValues = Record<(typeof PROFILE_FIELDS)[number]["key"], string>;

const EMPTY_VALUES = Object.fromEntries(
  PROFILE_FIELDS.map((f) => [f.key, ""])
) as ProfileValues;

export function ProfilePage() {
  // The display name is saved to the pilot profile AND to the account (the
  // server keeps the two in step — issue #539), so the header has to be told
  // rather than left holding the name this page load started with.
  const { patchUser } = useUser();
  const [values, setValues] = useState<ProfileValues>(EMPTY_VALUES);
  // The last-saved values, for dirty tracking: Save only enables (and the
  // navigation guards only arm) while the form differs from these.
  const [savedValues, setSavedValues] = useState<ProfileValues>(EMPTY_VALUES);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  // "Profile saved", from a save until the next edit. A failed save is the
  // kit form's to report (rac/form.tsx) — under the field the server refused,
  // or in the banner at the top of the page — never here, and never a toast.
  const [savedMessage, setSavedMessage] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        // Through fetchWithRetry: a dropped request or 5xx is not a failure (#481).
        const res = await fetchWithRetry(
          () => api.api.comp.pilot.$get(undefined, { init: { signal: controller.signal } }),
          { signal: controller.signal }
        );
        if (controller.signal.aborted) return;
        if (!res.ok) {
          setState("error");
          return;
        }
        const profile = (await res.json()) as Record<string, string | null>;
        if (controller.signal.aborted) return;
        const loaded = Object.fromEntries(
          PROFILE_FIELDS.map((f) => [f.key, profile[f.key] ?? ""])
        ) as ProfileValues;
        setValues(loaded);
        setSavedValues(loaded);
        setState("ready");
      } catch {
        if (!controller.signal.aborted) setState("error");
      }
    })();
    return () => controller.abort();
  }, []);

  const dirty =
    state === "ready" &&
    PROFILE_FIELDS.some((f) => values[f.key] !== savedValues[f.key]);

  /** The PATCH: every field, a cleared one as null rather than "". */
  function save() {
    const payload: Record<string, string | null> = {};
    for (const field of PROFILE_FIELDS) {
      const value = values[field.key].trim();
      payload[field.key] = value === "" ? null : value;
    }
    return api.api.comp.pilot.$patch({ json: payload });
  }

  async function saved(res: Answer<Awaited<ReturnType<typeof save>>>) {
    const stored = await res.json();
    // What the server stored (trimmed) becomes the new baseline, so the
    // form is clean again and the Save button disables.
    const normalized = Object.fromEntries(
      PROFILE_FIELDS.map((f) => [f.key, values[f.key].trim()])
    ) as ProfileValues;
    setValues(normalized);
    setSavedValues(normalized);
    // The name the SERVER stored, not the one typed: it is the account's
    // now as well, and the main menu is showing the old one until told.
    if (typeof stored.name === "string") patchUser({ name: stored.name });
    setSavedMessage(true);
  }

  // The keyboard each field asks a phone for. A phone number gets the phone
  // pad and is offered from the reader's own contact card; the emergency
  // contact's number gets the pad but is somebody else's, so it is not. The
  // CIVL ID is digits, as on the organiser's pilot page (comp/PilotForm.tsx).
  const PROFILE_INPUT: Partial<
    Record<
      (typeof PROFILE_FIELDS)[number]["key"],
      { type?: "tel"; inputMode?: "tel" | "numeric"; autoComplete?: string }
    >
  > = {
    phone: { type: "tel", inputMode: "tel", autoComplete: "tel" },
    emergency_contact_phone: { type: "tel", inputMode: "tel", autoComplete: "off" },
    civl_id: { inputMode: "numeric", autoComplete: "off" },
  };

  const renderField = (field: (typeof PROFILE_FIELDS)[number]) => (
    <TextField
      key={field.key}
      // Also the server's name for it, so a refusal lands under the field.
      name={field.key}
      label={field.label}
      // The display name reads better full-width above the paired contact rows.
      // `1 / -1` rather than `col-span-2`: an auto-fit grid may resolve to a
      // SINGLE column, and spanning 2 there would conjure an implicit second
      // one and push the field off the card.
      className={field.key === "name" ? "[grid-column:1/-1]" : undefined}
      value={values[field.key]}
      onChange={(value) => {
        setValues((v) => ({ ...v, [field.key]: value }));
        // A stale "Profile saved" next to re-edited fields reads as a lie.
        setSavedMessage(false);
      }}
      isRequired={field.key === "name"}
      {...PROFILE_INPUT[field.key]}
    />
  );

  const description = "Your pilot details, used when you register for competitions.";
  if (state !== "ready") {
    return (
      <SettingsPage crumbs={underSettings()} title={groupTitle("profile")} description={description}>
        {state === "loading" ? (
          <Loading>Loading your profile…</Loading>
        ) : (
          <p role="alert">Failed to load profile</p>
        )}
      </SettingsPage>
    );
  }

  return (
    // The form page: Save in the bar, live only while the fields differ from
    // what is stored, and the guard against silently losing edits
    // (lib/use-unsaved-changes-guard).
    <FormPage
      crumbs={underSettings()}
      title={groupTitle("profile")}
      description={description}
      onSubmit={save}
      onSuccess={saved}
      validate={() => ({
        name: values.name.trim() === "" && "Display name is required",
      })}
      dirty={dirty}
      pendingLabel="Saving your profile"
      guard={{
        title: "Discard profile changes?",
        message: "Your profile has unsaved changes. Leaving this page will discard them.",
      }}
    >
      <FieldGroup label="Name &amp; contact">
        <CardGrid min="15rem">{NAME_CONTACT_FIELDS.map(renderField)}</CardGrid>
      </FieldGroup>

      {/* Seven short codes — they pack tighter than the contact fields, so
          a narrower floor lets more sit on a row when there is room. */}
      <FieldGroup label="Pilot IDs">
        <CardGrid min="10rem">{ID_FIELDS.map(renderField)}</CardGrid>
      </FieldGroup>

      {savedMessage ? (
        <p role="status" className="text-sm text-muted-foreground">
          Profile saved. Any matching competition registrations have been linked to this
          account.
        </p>
      ) : null}
    </FormPage>
  );
}
