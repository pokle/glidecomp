import { useState } from "react";
import { refusal } from "@/react/rac/form";
import { Radio, RadioGroup } from "@/react/rac/radio-group";
import { underSettings } from "../../lib/crumbs";
import { FormPage } from "@/react/rac/form-page";
import { saveUnits, type UnitPreferences, useUnits, useUnitsReady } from "../../lib/units";
import { GroupLoading } from "./GroupLoading";
import { SavedFlash } from "./SavedFlash";
import { groupTitle } from "./nav";

// Preferred display units, shared with the analysis page and 3D replay via
// the glidecomp:preferences store (device-local, cloud-synced to the account
// when signed in). Changing a unit here updates every open surface live.
export const UNIT_GROUPS: {
  key: keyof UnitPreferences;
  label: string;
  description: string;
  options: { value: string; label: string }[];
}[] = [
  {
    key: "speed",
    label: "Speed",
    description: "Ground speed and wind",
    options: [
      { value: "km/h", label: "km/h" },
      { value: "mph", label: "mph" },
      { value: "knots", label: "kts" },
    ],
  },
  {
    key: "altitude",
    label: "Altitude",
    description: "Heights and altitude gains",
    options: [
      { value: "m", label: "m" },
      { value: "ft", label: "ft" },
    ],
  },
  {
    key: "climbRate",
    label: "Climb",
    description: "Climb and sink rates",
    options: [
      { value: "m/s", label: "m/s" },
      { value: "ft/min", label: "fpm" },
      { value: "knots", label: "kts" },
    ],
  },
  {
    key: "distance",
    label: "Distance",
    description: "Task and flown distances",
    options: [
      { value: "km", label: "km" },
      { value: "mi", label: "mi" },
      { value: "nmi", label: "NM" },
    ],
  },
];

const UNITS_DESCRIPTION =
  "How speeds, altitudes, climb rates and distances are displayed. Synced to your account when you're signed in.";

export function UnitsPage() {
  // The account's own units. Until it has answered, the device may hold
  // another's choices, or the defaults: the page waits, where it used to
  // draw what the device had and could change under the reader (#870).
  const ready = useUnitsReady();
  if (!ready) return <GroupLoading title={groupTitle("units")} />;
  return <UnitsForm />;
}

function UnitsForm() {
  const units = useUnits();
  // What is chosen on this page, until Save (#870).
  const [draft, setDraft] = useState<UnitPreferences>(units);
  const [savedNonce, setSavedNonce] = useState(0);
  // The device took a save and the account did not: Save stays live, so the
  // reader can try again without changing something first.
  const [unsynced, setUnsynced] = useState(false);
  const dirty = UNIT_GROUPS.some((g) => draft[g.key] !== units[g.key]);

  return (
    <FormPage
      crumbs={underSettings()}
      title={groupTitle("units")}
      description={UNITS_DESCRIPTION}
      onSubmit={async () => {
        const outcome = await saveUnits(draft);
        setUnsynced(outcome === "failed");
        return outcome === "failed"
          ? refusal(
              "Your units are saved on this device, but could not be saved to your account. Try again."
            )
          : undefined;
      }}
      onSuccess={() => setSavedNonce((n) => n + 1)}
      dirty={dirty}
      canCommit={dirty || unsynced}
      pendingLabel="Saving your units"
      guard={{
        title: "Discard these changes?",
        message: "The units you chose have not been saved. Leaving this page will discard them.",
      }}
    >
      <div className="grid gap-1">
        {UNIT_GROUPS.map((group) => (
          // The group's own label + description ARE the RadioGroup's label
          // and description slots now, so there is no aria-labelledby to wire.
          <RadioGroup
            key={group.key}
            value={draft[group.key]}
            onChange={(value) => setDraft((d) => ({ ...d, [group.key]: value }))}
            aria-label={group.label}
            // An iOS-style grouped row: label left, control right, hairline
            // between rows rather than a gap. The four rows then read as one
            // list instead of four floating clusters.
            //
            // `flex-row` is load-bearing: RadioGroup's own base is `flex-col`,
            // and `flex-wrap` does NOT override it (different CSS property, so
            // tailwind-merge keeps both) — which is why these rows were
            // stacking and centring rather than sitting label-left/control-right.
            className="flex flex-row flex-wrap items-center justify-between gap-x-8 gap-y-2 border-b border-border py-3 first:pt-0 last:border-b-0 last:pb-0"
          >
            <span className="grid gap-1">
              <span className="text-sm leading-none font-medium">{group.label}</span>
              <span className="text-sm text-muted-foreground">{group.description}</span>
            </span>
            {/* Segmented control: one bordered track, the selected pill filled.
                Short mutually-exclusive options read better joined than as
                separate outlined chips — and it halves the width they take. */}
            <span className="flex shrink-0 flex-row overflow-hidden rounded-lg bg-muted p-0.5">
              {group.options.map((option) => (
                <Radio
                  key={option.value}
                  value={option.value}
                  // The radio dot is hidden INSIDE the track: the raised pill
                  // is already the selected indicator, and drawing both says
                  // the same thing twice in a 40px-wide chip. It stays a real
                  // radio — RAC keeps the roving focus and aria-checked.
                  //
                  // Selection is carried by fill, elevation, a ring AND text
                  // colour, never by hue alone. `bg-card` on a `bg-muted`
                  // track is what separates them in BOTH themes; the earlier
                  // `bg-muted/40` track put the pill within a hair of its own
                  // background in dark mode and the selection vanished.
                  className="min-h-11 cursor-pointer items-center rounded-md px-4 font-mono text-[0.8rem] font-medium text-muted-foreground tabular-nums transition-colors [&>span[aria-hidden]]:hidden data-hovered:text-foreground data-selected:bg-card data-selected:text-foreground data-selected:shadow-card data-selected:ring-1 data-selected:ring-border"
                >
                  {option.label}
                </Radio>
              ))}
            </span>
          </RadioGroup>
        ))}
      </div>
      <SavedFlash nonce={savedNonce} />
    </FormPage>
  );
}

// Names and contact details on one side, pilot registration IDs on the other —
// two groups that lay out multi-column on wider screens. The field lists live
// in auth/account.ts.
