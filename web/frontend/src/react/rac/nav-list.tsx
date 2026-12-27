/**
 * NavList — a grouped list of tappable rows, the mobile-first way into a
 * hierarchy: each row names a destination (a settings group, a sub-page),
 * shows a muted summary of its current value, and navigates on press. The
 * pattern phones use for settings, adopted app-wide (one pattern everywhere,
 * desktop included) — see the comp settings pages.
 *
 * Built on RAC `Link`/`Button` so rows client-route through the
 * RouterProvider (rac/router.tsx) and carry the kit's hover/focus states.
 * Rows are a minimum 44px tall (WCAG 2.5.8 / mobile touch guideline) — the
 * whole row is the target, not just its label.
 *
 * `PlaceList` is the same list for the pages a reader goes to in order to SEE
 * something (the 3D replay, an analysis): a large icon, the name, and one line
 * that says what is there (docs/interaction-guide.md 5.4).
 *
 * `NavRow` navigates; `NavActionRow` is the same row shape for an action
 * (e.g. a destructive "Delete…" at the foot of an index). Focus rings are
 * inset because the list surface clips at its rounded corners.
 */
import { Link as AriaLink, Button as AriaButton, FileTrigger } from "react-aria-components";
import { ChevronRightIcon, DownloadIcon, type LucideIcon } from "lucide-react";
import { cn } from "@/react/lib/utils";
import { cardSurface, CardTitle } from "./card";
import { Spinner } from "./progress";

/**
 * The row treatment itself, exported so a list that ISN'T a NavList can still
 * look like one — the route editor's turnpoint list is a RAC GridList (it
 * needs a collection, and rows that hold buttons), but a reader should not be
 * able to tell it apart from the settings rows it sits beside.
 */
// `text-base`: these rows are the iOS grouped-list pattern, and the pattern's
// label is Body. At `text-sm` the app's most native-feeling surface was still
// setting its row labels at Footnote size (issue #704).
export const navRowClass =
  "flex min-h-11 w-full items-center gap-3 px-4 py-2.5 text-left text-base outline-none " +
  "data-hovered:bg-muted/50 data-pressed:bg-muted " +
  "data-focus-visible:focus-ring data-focus-visible:ring-inset";

const rowClass = navRowClass;

export function NavList({
  label,
  labelAs,
  children,
  className,
}: {
  /** Optional group heading rendered above the list surface. */
  label?: string;
  /**
   * The heading's level. `h3` where the lists are groups UNDER a section that
   * already has an `h2` (the comp page's Tasks, one list per flying day).
   */
  labelAs?: "h2" | "h3";
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={className}>
      {label ? (
        <CardTitle as={labelAs} className="mb-2">
          {label}
        </CardTitle>
      ) : null}
      <ul className={cn(cardSurface, "divide-y divide-border overflow-hidden")}>
        {children}
      </ul>
    </div>
  );
}

function RowBody({
  label,
  value,
  description,
  icon,
  end = "chevron",
}: {
  label: string;
  value?: React.ReactNode;
  description?: React.ReactNode;
  icon?: React.ReactNode;
  /** The glyph at the right: a page opens, a file is saved, or neither. */
  end?: "chevron" | "download" | null;
}) {
  const EndIcon = end === "download" ? DownloadIcon : ChevronRightIcon;
  return (
    <>
      {icon ? (
        <span aria-hidden className="shrink-0 text-muted-foreground">
          {icon}
        </span>
      ) : null}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="font-medium">{label}</span>
        {/* A step down from the label, the way a subtitle is on iOS. The
            right-hand `value` stays at the row's own size and separates by
            colour alone — also the platform's habit, and what the comp
            settings list already looked like. */}
        {description ? (
          <span className="text-sm text-muted-foreground">{description}</span>
        ) : null}
      </span>
      {value != null ? (
        <span className="min-w-0 max-w-[45%] truncate text-muted-foreground">
          {value}
        </span>
      ) : null}
      {end ? (
        <EndIcon
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground"
        />
      ) : null}
    </>
  );
}

export function NavRow({
  to,
  label,
  value,
  description,
  icon,
  download,
  className,
}: {
  to: string;
  label: string;
  /** Current-value summary, right-aligned, muted, truncated. */
  value?: React.ReactNode;
  /**
   * Secondary line under the label. A node, so a row can carry a status
   * badge beside its facts (the comp page's task rows).
   */
  description?: React.ReactNode;
  /** Left of the label: an icon, or a small figure that identifies the row. */
  icon?: React.ReactNode;
  /** `to` is a file to save, under the name the server gives it. */
  download?: boolean;
  className?: string;
}) {
  return (
    <li>
      <AriaLink href={to} download={download} className={cn(rowClass, className)}>
        <RowBody
          label={label}
          value={value}
          description={description}
          icon={icon}
          end={download ? "download" : "chevron"}
        />
      </AriaLink>
    </li>
  );
}

/** One row of a {@link PlaceList}: a page, and what the reader finds there. */
export interface Place {
  label: string;
  /** What is there, in one short line. */
  description: string;
  /** Its icon, from the table in docs/interaction-guide.md 5.5. */
  icon: LucideIcon;
  to: string;
  /** Right-aligned summary, as on a NavRow: how many there are. */
  value?: React.ReactNode;
  /**
   * `to` is a file that another app shows (a track for Google Earth). The
   * row's description says that it is a file.
   */
  download?: boolean;
}

/**
 * The pages to look at from this one, as large rows on the page. They were in
 * ⋯ alone, where a reader who did not open it never learned they existed.
 * A navigation landmark named by its heading. Renders nothing with no places.
 */
export function PlaceList({
  label,
  places,
  className,
}: {
  label: string;
  places: Place[];
  className?: string;
}) {
  if (places.length === 0) return null;
  return (
    <nav aria-label={label} className={className}>
      <NavList label={label}>
        {places.map(({ icon: Icon, ...place }) => (
          <NavRow
            key={place.to}
            {...place}
            icon={
              <span className="flex size-12 items-center justify-center rounded-xl bg-primary/10 text-link">
                <Icon className="size-6" />
              </span>
            }
          />
        ))}
      </NavList>
    </nav>
  );
}

export function NavActionRow({
  onPress,
  label,
  description,
  value,
  icon,
  destructive,
  isPending,
  isDisabled,
  pendingLabel = "In progress",
  className,
}: {
  /** Unavailable for now, as while another of the page's actions runs. */
  isDisabled?: boolean;
  onPress: () => void;
  label: string;
  description?: string;
  /** Right-aligned muted summary, as on a NavRow. */
  value?: React.ReactNode;
  icon?: React.ReactNode;
  destructive?: boolean;
  /**
   * The action is in flight (`useAction().pending`): the row says so and
   * takes no second press, and stays focusable — the kit Button's rule.
   */
  isPending?: boolean;
  /** Accessible name for the pending spinner. */
  pendingLabel?: string;
  className?: string;
}) {
  return (
    <li>
      <AriaButton
        onPress={onPress}
        isPending={isPending}
        isDisabled={isDisabled}
        className={cn(
          rowClass,
          destructive && "font-medium text-danger",
          "data-pending:cursor-default data-pending:opacity-70 data-disabled:opacity-50",
          className
        )}
      >
        <RowBody
          label={label}
          description={description}
          icon={icon}
          value={isPending ? <Spinner label={pendingLabel} /> : value}
          end={null}
        />
      </AriaButton>
    </li>
  );
}

/**
 * A row that asks for a file: pressing it opens the system's file picker.
 * It is {@link NavActionRow} for an action whose first step is a file (an
 * upload), so it sits in a list of a page's actions as one of them.
 */
export function NavFileRow({
  onSelect,
  acceptedFileTypes,
  label,
  description,
  isPending,
  isDisabled,
  pendingLabel = "In progress",
}: {
  onSelect: (files: FileList | null) => void;
  /** As the kit's FileTrigger takes them: [".igc"]. */
  acceptedFileTypes?: string[];
  label: string;
  description?: string;
  isPending?: boolean;
  isDisabled?: boolean;
  pendingLabel?: string;
}) {
  return (
    <li>
      <FileTrigger acceptedFileTypes={acceptedFileTypes} onSelect={onSelect}>
        <AriaButton
          isPending={isPending}
          isDisabled={isDisabled}
          className={cn(
            rowClass,
            "data-pending:cursor-default data-pending:opacity-70 data-disabled:opacity-50"
          )}
        >
          <RowBody
            label={label}
            description={description}
            value={isPending ? <Spinner label={pendingLabel} /> : undefined}
            end={null}
          />
        </AriaButton>
      </FileTrigger>
    </li>
  );
}
