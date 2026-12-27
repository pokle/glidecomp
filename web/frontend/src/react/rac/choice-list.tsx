/**
 * ChoiceList — "pick one of N" as a list of full-width rows with a checkmark
 * on the chosen one, the way a phone's settings app does it.
 *
 * It replaces BOTH desktop controls on the settings pages: the radio group (a
 * 16px dot beside a label, sized for a mouse) and `SimpleSelect` (a floating
 * popover, which on a phone opens over the thing you were reading and can be
 * covered by the keyboard). Same information, no overlay, and the whole row
 * is the target rather than the dot.
 *
 * Built on RAC's RadioGroup/Radio, so the ARIA contract, arrow-key roving
 * focus and the real `<input type="radio">` underneath are unchanged — only
 * the presentation differs from `rac/radio-group.tsx`, which stays as the
 * compact form for dense dialogs.
 *
 * `SearchableChoiceList` is the same row, collapsed: it shows the current
 * value and expands **in flow** to a list, with a search box over it once the
 * list is long enough to need one (`searchThreshold`). In flow, not floating,
 * for the reason `comp/QuickTaskField.tsx` gives — on a phone the keyboard
 * covers a floating list. Reach for it whenever an expanded `ChoiceList` would
 * be taller than the form around it: the ~400 IANA timezones are the case it
 * was built for, but a collapsed row is also the right answer for eight
 * identifier kinds sitting beside the field they qualify.
 *
 * `ChoiceRow` is that collapsed row on its own, for a choice that opens
 * something other than `SearchableChoiceList`'s list. Two choices that sit
 * together then look like the same kind of thing, whatever each one opens.
 *
 * `CheckList` is the many-of-N member, backed by RAC CheckboxGroup: same rows,
 * same 44px target, a checkbox glyph instead of a checkmark. Together with
 * `rac/switch.tsx`'s `SwitchList` (booleans) these are the three settings-page
 * field shapes; `rac/checkbox.tsx` and `rac/radio-group.tsx` stay as the
 * compact forms for dense dialogs.
 */
import { useId, useMemo, useState } from "react";
import {
  Radio as AriaRadio,
  RadioGroup as AriaRadioGroup,
  Checkbox as AriaCheckbox,
  CheckboxGroup as AriaCheckboxGroup,
  Button as AriaButton,
  useFilter,
} from "react-aria-components";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import { cn } from "@/react/lib/utils";
import { cardSurface } from "./card";
import { Description, FieldError, Label, SearchField } from "./field";
import { ListBox, ListBoxItem } from "./list-box";

export interface Choice {
  value: string;
  label: string;
  /** Secondary line under the label. */
  description?: string;
}

/** The shared row: 44px minimum target, label left, trailing status glyph. */
const rowClass =
  "flex min-h-11 w-full cursor-default items-center gap-3 px-4 py-2.5 text-left text-sm outline-none " +
  "data-hovered:bg-muted/50 data-pressed:bg-muted data-disabled:opacity-50 " +
  "data-focus-visible:focus-ring data-focus-visible:ring-inset";

export function ChoiceList({
  label,
  description,
  value,
  onChange,
  options,
  "aria-label": ariaLabel,
  name,
  className,
}: {
  label?: React.ReactNode;
  description?: React.ReactNode;
  value: string;
  onChange: (value: string) => void;
  options: Choice[];
  /** Use when there is no visible `label` to name the group. */
  "aria-label"?: string;
  /** The field's name in a kit form, where its error is shown under it. */
  name?: string;
  className?: string;
}) {
  return (
    <AriaRadioGroup
      value={value}
      onChange={onChange}
      aria-label={ariaLabel}
      name={name}
      className={cn("flex flex-col gap-2", className)}
    >
      {label ? <Label>{label}</Label> : null}
      <div className={cn(cardSurface, "divide-y divide-border overflow-hidden")}>
        {options.map((option) => (
          <AriaRadio key={option.value} value={option.value} className={rowClass}>
            {({ isSelected }) => (
              <>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className={cn(isSelected && "font-medium")}>
                    {option.label}
                  </span>
                  {option.description ? (
                    <span className="text-muted-foreground">
                      {option.description}
                    </span>
                  ) : null}
                </span>
                {/* Kept in the layout when unselected (`invisible`, not
                    absent) so choosing doesn't reflow the row's text. */}
                <CheckIcon
                  aria-hidden
                  className={cn(
                    "size-4 shrink-0 text-link",
                    !isSelected && "invisible"
                  )}
                />
              </>
            )}
          </AriaRadio>
        ))}
      </div>
      {description ? <Description>{description}</Description> : null}
      <FieldError />
    </AriaRadioGroup>
  );
}

/**
 * The collapsed row of a choice: the value it holds now, a line about that
 * value, and the chevron that says the row opens.
 *
 * `SearchableChoiceList` is this row over its own list. A page whose choice
 * opens something else draws the same row: Submit track's task opens a
 * `ChoiceList` that stays open, beside a pilot that is a
 * `SearchableChoiceList`, and the two are one kind of thing to check.
 *
 * Its name is the visible label AND the value. The label alone named the
 * row until 5 December 2026, so a screen reader heard "Timezone, collapsed"
 * and never which zone (WCAG 4.1.2: a control states its value).
 *
 * A long value wraps. It was cut off with an ellipsis, which hid the end of
 * a name at 320px and at 200% zoom, and the end of a task's name is where
 * its class is.
 *
 * The row has no surface of its own: put it in a `cardSurface` box, alone
 * or over what it opens.
 */
export function ChoiceRow({
  labelledBy,
  value,
  detail,
  isExpanded,
  onPress,
}: {
  /** The id of the row's visible label. */
  labelledBy: string;
  value: React.ReactNode;
  /** A second line under the value, in the muted colour. */
  detail?: React.ReactNode;
  isExpanded: boolean;
  onPress: () => void;
}) {
  const valueId = useId();
  return (
    <AriaButton
      onPress={onPress}
      aria-expanded={isExpanded}
      aria-labelledby={`${labelledBy} ${valueId}`}
      className={rowClass}
    >
      <span id={valueId} className="flex min-w-0 flex-1 flex-col">
        <span className="font-medium break-words">{value}</span>
        {detail ? <span className="text-muted-foreground">{detail}</span> : null}
      </span>
      <ChevronDownIcon
        aria-hidden
        className={cn(
          "size-4 shrink-0 text-muted-foreground transition-transform",
          isExpanded && "rotate-180"
        )}
      />
    </AriaButton>
  );
}

export function SearchableChoiceList({
  label,
  description,
  value,
  onChange,
  options,
  searchLabel,
  searchPlaceholder,
  searchThreshold = 12,
  emptyLabel = "Not set",
  className,
}: {
  /** A node, so a caller can add words that are read out and not shown. */
  label: React.ReactNode;
  description?: React.ReactNode;
  value: string;
  onChange: (value: string) => void;
  options: Choice[];
  /** Accessible name for the search box, and for the list either way. */
  searchLabel: string;
  searchPlaceholder?: string;
  /**
   * Show the search box only once there are more options than this. A search
   * field over eight rows is furniture — it costs a tap and a keyboard to do
   * what scrolling already does. The list itself is unchanged either way.
   */
  searchThreshold?: number;
  /** Shown on the row when `value` matches no option. */
  emptyLabel?: string;
  className?: string;
}) {
  const labelId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const { contains } = useFilter({ sensitivity: "base" });

  const showSearch = options.length > searchThreshold;
  const selected = options.find((o) => o.value === value) ?? null;
  const filtered = useMemo(
    () => (query ? options.filter((o) => contains(o.label, query)) : options),
    // `contains` is a fresh closure each render; the query and list are the
    // real inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [options, query]
  );

  return (
    <div
      role="group"
      aria-labelledby={labelId}
      className={cn("flex flex-col gap-2", className)}
    >
      <h3 id={labelId} className="text-sm font-medium">
        {label}
      </h3>
      <div className={cn(cardSurface, "overflow-hidden")}>
        <ChoiceRow
          labelledBy={labelId}
          value={selected?.label ?? emptyLabel}
          isExpanded={open}
          onPress={() => {
            setOpen((o) => !o);
            setQuery("");
          }}
        />
        {open ? (
          <div className="flex flex-col gap-2 border-t border-border p-3">
            {showSearch ? (
              <SearchField
                aria-label={searchLabel}
                placeholder={searchPlaceholder}
                value={query}
                onChange={setQuery}
                autoFocus
              />
            ) : null}
            <ListBox
              aria-label={searchLabel}
              selectionMode="single"
              selectedKeys={value ? [value] : []}
              onSelectionChange={(keys) => {
                const key = keys === "all" ? null : [...keys][0];
                if (key == null) return;
                onChange(String(key));
                setOpen(false);
                setQuery("");
              }}
              items={filtered}
              className="max-h-72 border-0"
              renderEmptyState={() => (
                <div className="px-2 py-1.5 text-sm text-muted-foreground">
                  No matches.
                </div>
              )}
            >
              {(item: Choice) => (
                <ListBoxItem
                  id={item.value}
                  textValue={item.label}
                  className="min-h-11 items-center data-selected:font-medium"
                >
                  {item.label}
                </ListBoxItem>
              )}
            </ListBox>
          </div>
        ) : null}
      </div>
      {description ? <Description>{description}</Description> : null}
    </div>
  );
}

/**
 * "Pick any of N" as the same rows — the many-of-one sibling of ChoiceList.
 *
 * Built on RAC's CheckboxGroup/Checkbox, so the group manages the selected
 * `string[]` and each row is a real `<input type="checkbox">` inside its own
 * `<label>`. Only the presentation differs from `rac/checkbox.tsx`, which
 * stays the compact leading-box form for dense dialogs.
 *
 * The glyph is a checkBOX rather than ChoiceList's checkMARK: the difference
 * between "one of these" and "any of these" has to be visible before the row
 * is pressed, and a mark that only appears when chosen cannot say it.
 */
export function CheckList({
  label,
  description,
  errorMessage,
  value,
  onChange,
  options,
  "aria-label": ariaLabel,
  name,
  className,
}: {
  label?: React.ReactNode;
  description?: React.ReactNode;
  errorMessage?: string;
  value: string[];
  onChange: (value: string[]) => void;
  options: Choice[];
  /** Use when there is no visible `label` to name the group. */
  "aria-label"?: string;
  /** The field's name in a kit form, where its error is shown under it. */
  name?: string;
  className?: string;
}) {
  return (
    <AriaCheckboxGroup
      value={value}
      onChange={onChange}
      aria-label={ariaLabel}
      name={name}
      className={cn("flex flex-col gap-2", className)}
    >
      {label ? <Label>{label}</Label> : null}
      <div className={cn(cardSurface, "divide-y divide-border overflow-hidden")}>
        {options.map((option) => (
          <AriaCheckbox
            key={option.value}
            value={option.value}
            className={cn(rowClass, "group")}
          >
            {({ isSelected }) => (
              <>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className={cn(isSelected && "font-medium")}>
                    {option.label}
                  </span>
                  {option.description ? (
                    <span className="text-muted-foreground">
                      {option.description}
                    </span>
                  ) : null}
                </span>
                <span
                  aria-hidden
                  className={cn(
                    "flex size-5 shrink-0 items-center justify-center rounded-[4px] border border-input transition-colors dark:bg-input/30",
                    isSelected &&
                      "border-primary bg-primary text-primary-foreground"
                  )}
                >
                  {isSelected ? <CheckIcon className="size-3.5" /> : null}
                </span>
              </>
            )}
          </AriaCheckbox>
        ))}
      </div>
      {description ? <Description>{description}</Description> : null}
      {/* Renders only when the group is invalid: an `errorMessage`, or one a
          kit form hands it by `name`. */}
      <FieldError>{errorMessage}</FieldError>
    </AriaCheckboxGroup>
  );
}
