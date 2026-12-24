/**
 * ChipChoice: one choice out of a few, as chips that wrap. For what a
 * SegmentedControl cannot hold: more than five options, or names too long to
 * share one line. Each chip may carry a swatch, and the chips are then the
 * graphic's legend too.
 *
 * RAC `ToggleButtonGroup` in single, non-empty selection, as SegmentedControl
 * is: a radio group to a screen reader, with arrow keys between the options.
 */
import { ToggleButtonGroup, ToggleButton, type Key } from "react-aria-components";
import { cn } from "@/react/lib/utils";

export function ChipChoice({
  value,
  onChange,
  options,
  "aria-label": ariaLabel,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  /** `swatch`: a CSS colour. */
  options: Array<{ value: string; label: string; swatch?: string }>;
  "aria-label": string;
  className?: string;
}) {
  return (
    <ToggleButtonGroup
      aria-label={ariaLabel}
      selectionMode="single"
      disallowEmptySelection
      selectedKeys={[value]}
      onSelectionChange={(keys: Set<Key>) => {
        const [next] = keys;
        if (next !== undefined && String(next) !== value) onChange(String(next));
      }}
      className={cn("flex min-w-0 flex-wrap gap-2", className)}
    >
      {options.map((o) => (
        <ToggleButton
          key={o.value}
          id={o.value}
          className={cn(
            "inline-flex h-9 max-w-full min-w-11 cursor-default items-center justify-center gap-2 rounded-full border border-input px-3.5 text-sm font-medium text-muted-foreground outline-none select-none pointer-coarse:h-11",
            "data-hovered:bg-muted data-hovered:text-foreground",
            "data-focus-visible:border-ring data-focus-visible:focus-ring",
            // An outline as well as a fill, so the choice does not rest on a tint.
            "data-selected:border-foreground data-selected:bg-muted data-selected:text-foreground"
          )}
        >
          {o.swatch ? (
            <span aria-hidden="true" className="h-1 w-4 shrink-0 rounded-full" style={{ background: o.swatch }} />
          ) : null}
          <span className="truncate">{o.label}</span>
        </ToggleButton>
      ))}
    </ToggleButtonGroup>
  );
}
