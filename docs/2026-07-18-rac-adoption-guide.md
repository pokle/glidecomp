# React Aria Components (RAC) adoption — status, gotchas, and continuation guide

**Audience:** agents/developers working on the SPA's UI.

**Status (2026-07-27): the migration is FINISHED.** Every page and dialog in
the SPA is react-aria-components, `src/react/ui/` is deleted, and
`src/react/one-kit.test.ts` fails if anything imports from it again — but note
that guard only runs under the **frontend** vitest suite, which is
`bun run test:all` (or `bun run test:frontend`), **not** `bun run test`; see the
verification playbook.
There is no `components.json` any more either, so `bunx shadcn add` is not the
route to a missing component — add it to `rac/`. A static styled element is a
perfectly good kit member when there's no behaviour to own (`rac/badge.tsx`,
`rac/alert.tsx`). Thin wrappers over third-party widgets RAC doesn't provide
live in `src/react/vendor/`: today the `input-otp` sign-in field and the
`sonner` toaster.

*Loose end, stated neutrally because nobody has decided anything about it:*
`web/frontend/package.json` still declares `shadcn` as a dependency (the
`@base-ui/react` entry beside it has since been dropped), and `globals.css`
still does `@import "shadcn/tailwind.css"` for the token layer. So "the kit is
gone" is true of the *code* and not yet of the *manifest*.

Read the **gotchas** section before touching kit code — more than 25 of them, each
one something that cost real debugging. The rest of this doc is history: how
the migration went, what was decided and why. It is worth keeping because the
reasoning still applies to new UI.

**How it went.** The exploration converted the task detail page first
(2026-07-18), then the route editor's turnpoint grid to a **GridList card
list**, then the task-analysis pages (built RAC-native), the comp list
(PR #401), and — 2026-07-21 — the comp detail page with all its sections and
dialogs, plus the waypoints page (whose hand-rolled editable table became an
inline Tabulator grid per the policy below). That left the remaining work
planned as six waves in
[#483](https://github.com/pokle/glidecomp/issues/483), all landed 2026-07-27:

1. **Shared chrome.** The global confirm became the RAC alertdialog — the
   provider lives in `rac/confirm.tsx`, mounted app-wide by routes.tsx, which
   leaves `lib/confirm.tsx` as context and types with no UI import at all.
   That split is what lets any page call `useConfirm()` without importing a
   kit, and it deleted the `RacConfirmProvider` wrappers three pages had been
   carrying. `Shell` followed: account menu → `rac/menu` (Settings is a real
   `href` anchor now, not a div calling navigate), sign-in buttons and the
   super-admin preview pill → rac Button/ToggleButton. New: `rac/alert`,
   `rac/separator`.
2. **AdminCache, AdminUsers, Onboarding.** Small, no dialogs, no SSR. The
   users table gained a `scrollLabel` focusable scroll region — seven columns
   that a keyboard-only admin previously could not reach.
3. **SignIn.** `input-otp` stayed (RAC has no one-time-code field) and moved
   to `vendor/`.
4. **Dashboard.** Tabs, `FileTrigger` for the hidden file inputs, and the
   storage bar became a **`ProportionMeter`, not a ProgressBar** — quota used
   is a measurement, not a task running to completion.
5. **Settings.** The last two ui/ dialogs, both radio groups, the API-key
   table. `ui/card` had exactly one consumer, so it became a local
   `SettingsCard` helper rather than a kit component.
6. **Teardown.** Fourteen dead files deleted, `date-picker` moved to `rac/`
   (it was already RAC inside), `input-otp` + `sonner` to `vendor/`, the guard
   test added, `components.json` removed.

**The decision, in hindsight: RAC earned its keep.** The conversions kept
finding real accessibility defects rather than just moving code — unreachable
table columns, `title` attributes standing in for tooltips, focus dumped to
the body mid-action by `disabled` swaps, a `role="progressbar"` on something
that was never a task. The one place it did not earn its keep is editable
tables, which are Tabulator's job.

**Tabulator policy — superseded (2026-11-01, owner decision).** From
2026-07-21 editable tables were Tabulator "full stop", and the pilots editor's
grid was the model for it. The mobile-first stance (interaction guide 5.1, 2026-09-19)
undid that one grid at a time: the waypoints grid became a list of rows that
open sheets, and on 2026-11-01 the pilots grid followed, at every width — on a
phone its frozen ✕ and name columns left room for about one and a half of the
other twelve. Tabulator, `comp/TabulatorGrid.tsx` and `comp/tabulator-grid.css`
went with it. An editable collection is now a `GridList` of rows, and work
that really is spreadsheet-shaped goes to a spreadsheet through CSV export and
import.

**No full-screen overlays (2026-11-02, owner decision).** Each row opens a
PAGE with its own URL, not a `FullScreenSheet`: the pilot editor
(`comp/PilotList.tsx` → `pages/CompPilotPage.tsx`) is the model. A sheet over
a scrolled page was hit-tested in the wrong place by iOS Safari once a
keyboard had come and gone, and everything that kept sheets usable (React
Aria's iOS scroll lock, a history entry per sheet so Back could close it, a
scroll reset) imitated what a page does natively. The rule is in the interaction guide (2.1);
every sheet became a page in pokle/glidecomp#810–#822, and #817 deleted the
machinery (`FullScreenSheet`, `FormSheet`, `use-back-dismiss`,
`use-sheet-scroll-reset`; `src/react/no-overlays.test.ts` keeps them out).
Back is the browser's everywhere, a dialog open or not. Small overlays — a confirm, a menu, a combo box's
list — are fine. And a combo box on a touch device holds its list invisible
until the on-screen keyboard opens (600 ms at most): an e2e that clicks an
option must wait for the popover's opacity first (see `openList()` in
`e2e/comp-pilots.spec.ts`). Two iPhone findings from the pilot page
(2026-11-02), both found only on a phone:

- **A form field's combo box keeps no selection** (`variant="field"`). A
  selected option is where React Aria puts its virtual focus each time the
  list reopens, and that fires a `blur` at the input mid-keystroke: a held
  Backspace after picking a team deleted one letter and stopped. Chromium
  never showed it.
- **Safari's contact AutoFill ignores `autocomplete="off"`.** It offered the
  organiser's own name and email on the pilot page's Name, Email and Team
  fields, over the Team field's own list. A field `name` containing
  "search" stops it (`comp/pilot-field-names.ts`); renaming the label or
  `autocorrect="off"` did not.

Gotcha #16 and the history below still mention Tabulator; they
describe code that no longer exists.

## What exists

- **The RAC kit: `web/frontend/src/react/rac/`** — styled with the existing
  Tailwind tokens to match the shadcn look. One component-family per file:
  `button` (Button/LinkButton/ToggleButton + buttonVariants), `dialog`
  (Modal/Dialog/DialogHeader/Title/Footer — auto ✕, dismissable by default,
  alertdialog role opts out of both), `field` (TextField/NumberField/
  SearchField/Label/Description/FieldError/Input), `select` (Select/SelectItem/
  SimpleSelect — string-in/out drop-in for the old comp/fields SimpleSelect),
  `checkbox` (Checkbox/CheckboxGroup), `choice-list`
  (ChoiceList/CheckList/SearchableChoiceList — the settings-page field family:
  full-width 44px rows in flow, replacing a Select or RadioGroup wherever the
  value is part of a form that gets Saved; see the Conventions section for
  which control to reach for), `table` (Table/TableHeader/Column/Row/
  Cell), `grid-list` (GridList/GridListItem/RowContent, plus
  GridListSection/GridListHeader for named groups — a
  vertical list with `keyboardNavigationBehavior="tab"`, and since the
  mobile-first pass the kit's default answer for an editable collection that
  is not genuinely spreadsheet-shaped. `variant="cards"` is the bordered-card
  look; `variant="rows"` is the NavList row, for a list whose rows hold
  buttons — the waypoints editor and its read-only view, the altitude review
  and the route editor's turnpoints are all that. `RowContent` is the row
  body those four share: a leading slot, a name with one truncating line of
  detail under it, a trailing slot and an optional chevron. A section is a
  `rowgroup` named by its header, which arrow keys step over; the pilots
  page's "Sort: Team" is the worked example), `combo-box` (ComboBox/ComboBoxItem — text input
  + floating filtered suggestions; **use this, not SearchField + list-box**,
  whenever typing filters a list: it owns the ARIA combobox contract that a
  searchbox beside a detached listbox doesn't provide — see gotcha #12),
  `list-box` (standalone option list; one caller — `comp/QuickTaskField.tsx`
  renders the "Enter task" field's inline waypoint suggestions as a
  `ListBox`/`ListBoxItem`, deliberately *in flow* under the textarea rather
  than a ComboBox popover, because on a phone the keyboard would cover a
  floating list), `menu`,
  `page-bar` (PageBar/Page — the one bar every page has, and the column under
  it; see "The page bar" below. It replaced the app header, `breadcrumbs` and
  `priority-nav`, which are gone. Its vanilla twin, for the prerendered pages,
  is in `static/src/components/SiteHeader.astro`),
  `tooltip`, `tag-group`, `disclosure`,
  `meter` (DivergingMeter/ProportionMeter — a **measurement**, `role="meter"`;
  NOT ProgressBar, which means task completion. RAC's own `Meter` is imported
  inside the file as `AriaMeter` and is not exported. `DivergingMeter` draws a
  signed value from a centred zero axis for the task-analysis ρ bars: sign is
  which side it grows toward, never colour alone, and the signed number is
  always printed beside it. `ProportionMeter` is the part-of-a-whole reading —
  deliberately plainer (thinner, no axis) — used by the Dashboard's storage bar
  and the task-analysis coverage bars),
  `popover` (standalone DialogTrigger+Popover+Dialog,
  reusing `popoverClass` from select.tsx — **use this, not tooltip, whenever
  the content is prose**: tooltips are hover-only, so touch users never see
  them, and they dismiss before a sentence can be read),
  `radio-group` (RadioGroup/Radio —
  label part of each Radio, same slot pieces as field.tsx), `tree` (Tree/
  TreeItem/TreeItemContent/TreeChevron — hierarchical rows with
  expand/collapse; first consumer is the Dashboard's competition-flights
  grouping), `tabs` (Tabs/TabList/Tab/TabPanel — styled like ui/tabs' default
  pill variant; controlled via `selectedKey`/`onSelectionChange`, panels pair
  with tabs by `id`, and tab keys can't be `""` — map an "All" filter through
  a sentinel key, see ActivitySection. The strip **scrolls sideways** once it
  outgrows its container, with a fade at whichever end still has tabs behind
  it, and it keeps the selected tab in view; consumers do nothing. Unlike
  `table`'s `scrollLabel` it takes **no** tab stop of its own — every item in
  this scroller is already focusable and RAC drags the strip along with
  arrow-key focus, so the off-screen tabs are keyboard-reachable without one), `progress` (ProgressBar/Spinner/
  Loading — **task completion**, role="progressbar"; the mirror of `meter`'s
  "measurement" distinction. Label row + thin track like ui/progress; pass a
  heading node as `label` and point `aria-labelledby` at it. Also the app's
  **loading-state family** — see the section below), `badge` (static span — RAC
  has no presentational components), `alert` (static panel — `role="alert"`,
  overridable to `role="status"` for a standing notice; the old ui/alert),
  `separator` (RAC Separator + the ui/separator styling), `confirm`
  (**ConfirmProvider — the app's only confirm provider**, mounted once in
  routes.tsx; it supplies lib/confirm.tsx's ConfirmContext, so every
  `useConfirm()` anywhere gets this RAC alertdialog), `menu` (Menu/MenuItem/
  MenuSection/MenuHeader/MenuSeparator — a Header must sit inside a
  MenuSection to name the group, and `placement` forwards to the popover),
  `router` (RacRouterProvider — bridges RAC `href` links to react-router;
  SSR-safe), `nav-list` (NavList/NavRow/NavActionRow — the
  grouped tappable-row list for hierarchical settings screens: each row is a
  RAC Link (or Button, for `NavActionRow` actions like "Delete competition")
  showing a label, a muted current-value summary and a chevron, on a minimum
  44px target. First consumer: the comp settings pages
  (`comp/settings/CompSettingsIndex.tsx`), which replaced the old
  Competition Settings dialog with routed pages —
  `/comp/:id/settings[/:group]` — one pattern at every viewport size),
  `choice-list` (ChoiceList/SearchableChoiceList — **"pick one of N" without an
  overlay**: full-width rows with a checkmark on the chosen one, on RAC's
  RadioGroup/Radio so the ARIA contract, roving focus and the real
  `<input type="radio">` are unchanged. It replaces BOTH desktop controls on
  the settings pages — the radio group's 16px dot and `SimpleSelect`'s floating
  popover. `SearchableChoiceList` is the same row collapsed, expanding **in
  flow** to a search box over a filtered `ListBox`; use it past a dozen or so
  options — the ~400 IANA timezones are what it was built for. `radio-group`
  stays as the compact form for dense dialogs),
  `switch` (SwitchField/SwitchList — **an on/off setting as a phone-style row**:
  label and hint on the left, the control on the RIGHT, the whole row tappable
  at 44px. On RAC's Switch, so the control is a real focusable input with
  `role="switch"` — semantically an on/off setting rather than a form checkbox,
  which is what these are. `SwitchList` groups consecutive rows onto one card
  with dividers, as a phone's settings app does. Used by the settings pages'
  booleans (Access's three, the Scoring page's GAP toggles); **dialogs keep
  `rac/checkbox`**, whose 16px leading box suits a dense panel — so a dialog
  boolean still answers to `role="checkbox"` in tests while a settings-page one
  answers to `role="switch"`).
- **Converted files:** `pages/TaskDetail.tsx` (page + EditTaskDialog +
  turnpoints table), `comp/TaskScores.tsx`, `comp/RouteEditor.tsx` (Tabulator
  grid → RAC Table → GridList card list → RAC Table again via the shared
  read-only `comp/TurnpointsTable.tsx` → **`comp/TurnpointList.tsx`, a GridList
  styled as NavList rows**, #661 — see "Route editor: how it works now"),
  `comp/SubmitTrackDialog.tsx` (since deleted: the task page links to
  `/submit`, #820),
  `comp/ManualFlightDialog.tsx`, `comp/AddWaypointDialog.tsx`,
  `comp/TaskExportButtons.tsx`, `comp/ScoreFreshness.tsx` (button only),
  `pages/TaskAnalysis.tsx` + `pages/CompAnalysis.tsx` and all of
  `react/analysis/` (built RAC-native from the start — 2026-07-19),
  `pages/Competitions.tsx` (2026-07-21 — list cards are RAC Links, create
  dialog on the kit, plus a client-side SearchField filter over the loaded
  list; see gotcha #13), and — 2026-07-21 — the whole comp detail page:
  `pages/CompDetail.tsx` (hero LinkButtons, Create Task dialog on
  Form/TextField/CheckboxGroup),
  `comp/SettingsDialog.tsx` (kit Modal/Dialog; numeric GAP params became
  NumberFields holding numbers with NaN-as-blank — since replaced by the
  routed settings pages in `comp/settings/`, 2026-08), `comp/CompScoresSection.tsx`
  (rac tabs + sortable RAC-grid tables), `comp/ScoresSection.tsx` (onRowAction
  + AriaLink rows), `comp/ActivitySection.tsx` (rac tabs),
  `comp/CompSetupProgress.tsx` (rac ProgressBar; the Card became a plain
  styled div), `comp/PilotsSection.tsx` (RAC read-only table + dialog shell
  around the kept Tabulator grid), and `comp/fields.tsx` is now **fully** RAC:
  SimpleSelect re-exports rac/select's, and SearchableSelect is a select-like
  kit ComboBox (menuTrigger="focus", controlled selectedKey+inputValue, "at
  rest shows the selected label → list everything; edited → filter",
  onSelectionChange(null) restores the label — the gotcha #12 rules applied
  to a value-holding picker). That retired `ui/select` and `ui/combobox`
  entirely (files deleted).
  Also converted: `pages/PilotScoreDetail.tsx` (mostly bespoke map/narrative
  markup; the kit pieces it uses are rac), `components/PageToc.tsx` (rac
  Select for the mobile section jump), `components/Timestamp.tsx` (rac
  Tooltip), and `rac/tree.tsx` in `pages/Dashboard.tsx` (the flights Tree —
  the rest of the Dashboard followed in the 2026-07-27 waves; it is now rac
  tabs/meter/button/tooltip throughout).
  And — 2026-07-21 — the waypoints page: `pages/CompWaypoints.tsx` (RAC
  buttons/FileTrigger/ToggleButton, read-only RAC table for non-admins;
  the editable grid became an **inline Tabulator grid**
  per the Tabulator policy — gotcha #16), `comp/WaypointDeviceExport.tsx`
  (rac Menu with href/onAction download items, ToggleButton QR toggle, rac
  Checkbox — retired `ui/checkbox`, file deleted), and `comp/FullScreenQR.tsx`
  (was a bare `fixed inset-0` div with hand-rolled Esc/scroll-lock listeners;
  now RAC ModalOverlay/Modal/Dialog primitives, so focus trap/restore, Esc
  and scroll-locking come from react-aria; since deleted: the task's QR is a
  page of its own, `pages/TaskQrPage.tsx`, #813).
  Note that dialogs like SubmitTrackDialog/AddWaypointDialog are **shared** —
  which is why they could be converted ahead of every page that renders them:
  RAC components work fine outside converted pages (`RacRouterProvider` is
  global in `Shell`, so `href`-based client routing just works).
- **Nothing is left unconverted** — the six waves finished on 2026-07-27 and
  `src/react/ui/` is gone. For where each kind of code lives now, see
  [Where the UI lives](#where-the-ui-lives-2026-07-27-post-migration) at the
  end of this doc. Tabulator stayed in the pilots dialog and the waypoints
  grid by design until both became lists of sheets (2026-09-19 and
  2026-11-01) — see the superseded Tabulator policy at the top.
- The date/time pickers were already RAC before the migration and moved across
  unchanged; they live at `rac/date-picker.tsx` (lazy-loaded via
  `date-picker.impl.tsx` so they stay out of the SSR bundle).
  - `DatePicker` takes an **`inline`** prop (2026-08): the month grid renders
    in the page under the segments, with 44px day cells, instead of behind an
    "Open calendar" trigger. That is the settings-page form — nothing to open,
    nothing a phone keyboard can cover. Dialogs keep the dropdown (32px
    cells), where an always-open calendar would outgrow the panel. Both share
    one `CalendarBody`; the overlay is presentation, not plumbing, since the
    grid reads its state from the DatePicker's CalendarContext either way.

## Loading and in-flight states (2026-07-27)

The rule is in the [interaction guide](interaction-guide.md) (5.8): anything
waiting on an API response says so. This section is how to build it. The
shape of the wait picks the component — all three live in `rac/progress.tsx`:

| The wait | Use | What it renders |
| --- | --- | --- |
| A page **section** is fetching | `<Loading>Loading scores…</Loading>` | `role="status"` (polite live region) + the sentence + a decorative spinner |
| An **action** is in flight | `<Button isPending pendingLabel="Saving">` | Spinner before the unchanged label |
| A **known background job** is running | `<ProgressBar isIndeterminate>` | The travelling stripe (ScoreFreshness's re-score/pending alerts) |

Points worth knowing before you reach for one:

- **Indeterminate IS the ARIA answer to "busy".** A progressbar with no
  `aria-valuenow` is what says "working, duration unknown"; the spinner is a
  circular skin over the same thing, not a separate concept. That's why
  `Spinner` is an `AriaProgressBar` whenever it carries a label.
- **`isPending` beats `isDisabled={saving}` + a "Saving…" label swap** and has
  replaced it at every converted call site (task/settings/route/pilots Save,
  Submit-track Upload, Record flight, Recompute scores). RAC keeps the button
  **focusable** while refusing presses — a plain `disabled` drops focus to the
  body mid-action — flips `type="submit"` to `"button"` so Enter can't
  double-submit, and announces the transition assertively. Keeping the visible
  label also keeps the button's width, so the footer doesn't jump.
- **`pendingLabel` is a real accessible name, not decoration.** RAC publishes a
  `ProgressBarContext` id around the button's children and folds a nested
  progressbar's label into the button's `aria-labelledby` while pending — that
  label is the text it announces. A bare `<svg>` there announces nothing.
- **Spinner has two modes and picking wrong is the bug.** With a `label` it's
  an announced progressbar; without one it's `aria-hidden` decoration. Inside
  `Loading` it must be decoration — the sentence is already in the live
  region, and a labelled spinner would read it twice. Same reason
  ScoreFreshness's bar is `aria-hidden`: those Alerts already carry deliberate,
  hand-written copy (see the COPY note in that file).
- **Reduced motion is designed, not inherited.** globals.css collapses every
  animation app-wide under `prefers-reduced-motion`, which would park the
  travelling stripe mid-track and read as "stuck at 40%". So
  `.gc-progress-indeterminate` has an explicit fallback: a static striped fill
  across the whole track (striped, because a solid full bar reads as "100%,
  done"). The spinner simply stops, and its ring gap keeps it legible as an
  indicator — in both modes a label or adjacent sentence carries the meaning.
- Contracts are covered by `rac/progress.test.ts` (the absence of
  `aria-valuenow`, the absence of a second accessible name, aria-disabled
  without `disabled`) — the failure modes all render identically.

## The page bar (2026-11-15, #863)

Every page of the app renders one bar, `PageBar`, as the first thing inside
the Shell's `<main>`, through `Page`, which also gives the content its column:

```tsx
import { Page, PageBar, commitClass } from "@/react/rac/page-bar";

<Page
  width="wide"                       // "narrow" (default) or "wide"
  bar={
    <PageBar
      title="Scores"                 // one line; the page's <h1>
      trail={underComp(compId, comp?.name)}          // lib/crumbs.ts
      related={compPages(compId, comp, isAdmin, "Scores")}
      actions={[{ id: "csv", label: "CSV spreadsheet", to: csvPath, download: true }]}
      status={busy ? <Spinner label="Recomputing scores" /> : undefined}
      below={<TabList aria-label="Class">…</TabList>}
    />
  }
>
  …the page: information…
</Page>
```

What goes in the bar, and why, is in the [interaction guide](interaction-guide.md)
(5.3 to 5.6). This section is how to use the component; the header comment of
`rac/page-bar.tsx` is its specification. What to know before using it:

- **Three slots.** Left: back to the page above (from `trail`), the word
  Cancel on a form (`cancel`), or the main menu on a top-level page (no
  `trail`). Centre: `title` over the tree menu (`trail`, `related`, and the
  top-level places). Right: `commit` on a form; else `status`, `add` (+) and
  `actions` (⋯).
- **A form** is `FormPage` in `rac/form-page.tsx`, which renders the kit
  `Form`, the `Page` and the bar together, because the commit button is in the
  bar and so the form has to wrap it. It draws the commit again at the foot,
  and `danger` last in its own card. A page that leaves its own way (through a
  draft's editor) passes `leaveTo` as a function. The form element is `display: contents`, so the
  bar still sticks to the page. Where Enter in some other field of the page
  would then submit (the route page's place search), give the `Form` only the
  bar and the error banner. `FormErrorBanner` is the first thing in the
  column.
- **The commit button is live only when there is something to commit.**
  `dirty` on a form that edits; the required fields on a form that makes
  something new (`canCommit`). Done is always live.
- **Pass only the actions this reader may use.** The bar does not know who is
  signed in beyond its own main menu. `group: true` draws a rule above a row;
  `children` puts a second menu behind one, which opens BELOW its row.
- **`below` is a search field, tabs or a class picker.** Nothing else sticks.
  Tabs in `below` mean `Tabs` wraps the `Page`. A picker between views of the
  same content, with no panels of its own, is `SegmentedControl`
  (`rac/segmented-control.tsx`, a radio group): its segments, not the strip,
  are the 44 px targets, so the strip is 51 px with its padding. In a
  fit-content strip give the segments `flex-none`, or they shrink and
  truncate their own labels.
- **`fill`** is a page that is one thing with the screen to itself (a map at
  full size): the page does not scroll and the Shell's footer is hidden.
- **Loading**: render the bar before the data, with the fallback labels the
  crumb builders have ("Competition", "Task"), so the page does not jump.
- **With the menus closed**, the trail and every ⋯ row that opens a page are
  still links in the markup, in two visually hidden `<nav>`s. Do not rely on
  the menus for anything a crawler or a reader without JavaScript needs.
- **Widths.** The bar is as wide as the column under it.
- **Sticky offsets.** The bar is 60px and the safe-area inset; with a `below`
  layer about 120px. A `scroll-mt-*` under it must be at least that.
- **Measuring in Playwright.** A full-page screenshot under a device
  descriptor turns `(pointer: coarse)` off for that page. Measure first.

`e2e/page-bar.spec.ts` holds the bar's own rules on a desktop and a phone.

## Conventions

- Style with the app's existing tokens; use RAC's **data attributes** for
  states (`data-hovered:`, `data-pressed:`, `data-focus-visible:`,
  `data-selected:`, `data-entering:`/`data-exiting:` for overlay animation) —
  not CSS pseudo-classes — so mouse/touch/keyboard behave identically.
- Kit components accept plain `className` strings (they wrap RAC's
  className-render-prop API).
- Buttons use `onPress`, fields use `isDisabled`/`isRequired`, dialogs use
  `isOpen`/`onOpenChange` on `Modal`. A `<Button slot="close">` anywhere in a
  Dialog closes it.
- Non-SPA URLs (`/analysis.html`, `/replay`, API download links) must be plain
  `<a className={buttonVariants(...)}>` — RAC Links inside RacRouterProvider
  client-route every relative href (links with `download` or `target=_blank`
  are exempt).
- Keep page visuals identical to the shadcn kit unless intentionally changing
  design — the exploration compares behavior/DX, not looks.
- **Picking a "choose one of these" control.** The rule is in the interaction
  guide (5.6): a value in a form the user will Save is a list in flow, and a
  control that chooses what to look at stays a popover select. The components:
  `ChoiceList` (one of N), `CheckList` (any of N) and `SearchableChoiceList`
  (one of N, collapsed to a row, with a search box past `searchThreshold`) in
  `rac/choice-list.tsx`, plus `SwitchList` in `rac/switch.tsx` for booleans;
  `Select`/`SimpleSelect` for a view or filter control (`rac/select.tsx` names
  the surviving call sites). `rac/checkbox.tsx` and `rac/radio-group.tsx`
  remain the compact forms for a small dialog.
- **An editor is a page, never a sheet or a centred modal** (interaction guide
  2.1). Build one from `components/SettingsPage` + `rac/form-page` +
  `rac/nav-list`, guarded by `lib/use-unsaved-changes-guard`. Create flows are
  pages too (`/comp/new`, `/comp/:id/task/new`).
- **44px on a coarse pointer** (interaction guide 3.9). A control below 44px
  on a phone gets there via a `pointer-coarse:` size utility, or — where
  growing it would re-flow its neighbours — the `touch-target` utility in
  `react/globals.css`, which widens the hit area without painting anything.
  `rac/nav-list.tsx` rows are the precedent.
- **The app runs edge to edge** (`viewport-fit=cover`, issue #642), so any kit
  surface that touches a viewport edge holds its CONTENT clear of the notch and
  the home indicator while its background stays full-bleed. The `pt-safe` /
  `pb-safe` / `p-safe` / `px-gutter-safe` / `px-page-safe` / `pb-gutter-safe`
  utilities in `react/globals.css` are the vocabulary. `env()` is
  0px everywhere else, so none of it costs the desktop anything.

## Hard-won gotchas (read before touching RAC code)

1. **NumberField snaps values to `minValue + k·step`.** `minValue={1}
   step={100}` displayed stored 1000/5000/400 as 1001/5001/401. Keep `step={1}`
   (or align minValue to the step grid) whenever stored values are arbitrary.
   Use `formatOptions={{ useGrouping: false }}` for machine-ish numbers.
   Home/End in a NumberField set min/max — standard ARIA spinbutton behavior.
2. **Table is a navigation/selection grid, not an edit grid.** Cells attach a
   **capture-phase** keydown handler (`useGridCell`) that steals
   Arrow/Left/Right for cell navigation — bubble-phase `stopPropagation` on an
   inner input can never win, so carets can't move in inline editors. No
   table in the app holds a live input today: the route editor's rows moved
   to a GridList, and `CellEditZone` (rac/table.tsx), which suspended cell
   navigation while focus was inside an editor, was deleted unused on
   2026-11-25. If a table needs one again, Table has taken
   `keyboardNavigationBehavior="tab"` since RAC 1.20, as GridList does, and
   Tree since 1.19 (rac/tree.tsx sets it). It is not tried on a Table here,
   so drive it before you rely on it.
   Spectrum 2's answer (`EditableCell` in @react-spectrum/s2) is a popover
   editor — no live inputs in the grid at all; there is no RAC equivalent yet.
3. **RAC collections cache each item's render by object identity.** Row props
   derived from *outside* the item (row number from index, legs/dirs computed
   from the whole route) go stale on reorder or when another row's edit shifts
   them. Fix: `dependencies={[...]}` on TableBody/ListBox/Menu (documented
   cache-invalidation prop on all collection components).
4. **Drag-and-drop:** the `slot="drag"` button is `pointer-events: none` BY
   DESIGN — mouse/touch drag the row itself (`tr[draggable]`); the button is
   the keyboard/AT path. The default DropIndicator is invisible — pass
   `renderDropIndicator` with `data-drop-target:outline-*` classes. **Caveat
   (why the route editor dropped it, 2026-07-23):** row dragging is **native
   HTML5 drag**, which does not start on touch without a long-press — unusable
   on a phone. For touch-first reorder, prefer explicit up/down arrow buttons
   over DnD — which is what the route editor's **Reorder mode** does (#661):
   the buttons exist only while the mode is on, so a list at rest keeps clean
   rows. Nothing in the app uses these hooks.
5. **Grid focus management redirects programmatic `.focus()`** to the cell's
   cached child — Playwright drives must navigate like a user (click a cell,
   then arrow keys), not `.focus()` + key events.
6. **Dialog defaults differ from Base UI:** RAC has no built-in ✕ and is not
   outside-click dismissable by default. The kit's Modal/Dialog add both;
   `role="alertdialog"` opts out (decisions get explicit buttons only).
7. **Table Column `width`/`minWidth` props** require ResizableTableContainer —
   use className widths in a plain Table.
8. `spellCheck` is a **string** (`"false"`) in RAC types.
9. Commit-on-blur/Enter pattern for inline cell editors (local draft state,
   Escape reverts) keeps expensive derived recompute per-edit, not
   per-keystroke. This is the RAC analogue of Tabulator's `cellEdited`. (The
   worked example was `EditableCell` in the route editor; its list has no inline
   editors at all now — a row opens `comp/TurnpointSheet.tsx`, which is the same
   idea one step further out: a local draft applied on the way out, so the route
   recomputes once per edit rather than per keystroke.)
10. **SSR:** all converted components hydrate clean (`test:e2e:ssr` green).
    RAC Table renders native `<table>` markup. Keep the CLAUDE.md SSR rules
    (no window at module scope, deterministic dates, identical trees); heavy
    admin-only stuff (map) stays behind `lazy()`.
11. **(History: `rac/breadcrumbs.tsx` went with issue #863. The page bar now
    renders the trail, as the tree in its title menu and as a visually hidden
    `<nav aria-label="Breadcrumb">` of plain links. The gotcha about RAC's
    `Breadcrumbs` still holds if the collection is ever used again.)**
    **Breadcrumbs follow the ARIA-native pattern — the last crumb IS the
    current page.** `rac/breadcrumbs.tsx` used RAC's `Breadcrumbs`/`Breadcrumb`
    collection: parent crumbs are RAC `Link`s (client-routed via the
    RouterProvider), and the current page is the final crumb rendered as plain
    text with `aria-current="page"` (per the WAI-ARIA breadcrumb pattern). API:
    `<Breadcrumbs items={[{label,to},…]} current="This page" />`. **Gotcha:** RAC
    hard-codes the LAST `Breadcrumb` (`node.nextKey == null`) as current — it
    disables that item's `Link` and sets `aria-current`. So you must pass the
    current page as the last item; if you (wrongly) end the trail on a parent
    link, RAC disables it (this was the original task-page bug — the comp crumb
    was last and came out disabled). This is now the app's ONLY breadcrumb
    component: the older parents-only `components/Breadcrumbs.tsx` (react-router
    `<Link>`s, no current-page crumb, relied on the H1 below) has been deleted
    and its three pages converted. Pass `items` from `lib/crumbs.ts`. RAC's
    `Breadcrumbs` renders a bare `<ol>`, so the kit wraps it in a
    `<nav aria-label="Breadcrumb">` landmark. Verified live (comp crumb
    navigates, current crumb carries `aria-current="page"`) + clean `:task`
    hydration.

12. **Type-to-filter lists belong in a `ComboBox`, and a fully-controlled one
    makes you own the resets.** RAC's `Autocomplete` is built for *inline*
    filtering inside an already-floating surface (searchable menu, command
    palette) — it renders no popover, so a list under it is in normal flow.
    Two consequences bit the route editor's waypoint picker:
    - **In flow, inside a `flex flex-col` dialog body, it collapsed to ~6px on a
      phone.** `overflow-y-auto` sets an element's automatic minimum size to 0,
      so it was the one flex item that could absorb the overflow. A floating
      popover sidesteps the whole class of bug (it's out of flow, and can't be
      clipped by the dialog's scroll container either).
    - **A `searchbox` next to a detached `listbox` isn't the ARIA combobox
      pattern** — no `role="combobox"`, no `aria-expanded`/`aria-controls`.
      `rac/combo-box.tsx` gets these for free.

    When you control **both** `selectedKey` and `inputValue`, react-stately
    hands syncing back to you (`useComboBoxState`: *"it's the user's
    responsibility to update inputValue in onSelectionChange"*). It calls
    `onSelectionChange(null)` on the Esc/blur revert — **if you ignore the null
    case, Esc silently does nothing and the popover can never be dismissed.**
    Pin `selectedKey={null}` when picking should copy values elsewhere rather
    than leave the field holding a selection (it also lets the same item be
    re-picked). Keep the empty query mapping to an *empty* list so the popover
    stays shut at rest — if an empty query lists everything, Esc's revert
    reopens it immediately. Gate `allowsEmptyCollection` on having a query so
    "No matches" still shows while searching. **Every sentence in this paragraph
    assumes the items are a local array that is already in hand — for a remote
    collection all three pieces of advice are wrong. See gotcha #21.**

    **Don't put a toggle/clear button in the field.** react-aria's
    `ariaHideOutside` aria-hides everything except the input and the popover
    while the list is open — including RAC's *own* trigger button — so any
    button there is invisible to AT exactly when it's on screen. Esc dismisses;
    blur and picking both clear.

    **Testing gotchas:** that same `ariaHideOutside` makes Playwright *role*
    locators fail for the rest of the dialog while the list is open (CSS
    locators still work — role locators respect `aria-hidden`); measure boxes
    only after the `zoom-in-95` entrance animation settles or everything reads
    ~5% small; and don't "blur by clicking the field below" — the popover now
    covers it, so the click selects an option instead.

13. **Playwright can't `.click()` a RAC Checkbox by role.** RAC visually hides
    the real `<input type=checkbox>` (1px, clipped) inside the wrapping
    `<label>`, so `getByRole("checkbox").click()` fails actionability forever —
    the label/box "intercepts pointer events". Click the visible label text
    like a user (`getByText("Hidden?").click()`) and assert with
    `expect(getByRole("checkbox")).toBeChecked()`. (Bit comp-creation.spec.ts
    when the create-comp dialog converted.) A page-content *filter* (narrowing
    an already-visible list) is a plain `SearchField` — gotcha #12's
    "use ComboBox" rule is about *picking one item* from floating suggestions,
    not filtering page content in place; the kit SearchField skips its sr-only
    fallback label when you pass `aria-label`.

14. **Flex-centering an overlay clips the TOP of an oversized dialog.** The
    kit Modal originally centred the panel with `items-center` on the
    scrollable overlay; a panel taller than the viewport (Competition
    Settings with Advanced open) then overflows *above the scroll origin* —
    `scrollTop` can't go negative, so the title and first fields are
    unreachable. Fixed in rac/dialog.tsx the canonical way: no `items-center`
    on the overlay; the panel carries `my-auto` instead (cross-axis auto
    margins centre a fitting panel and collapse to 0 on overflow, making the
    whole panel scrollable). Don't re-add `items-center` to the overlay, and
    don't give tall dialogs their own `max-h`/`overflow-y-auto` unless you
    specifically want an inner scroll region (the pilots dialog does, for its
    fixed-height grid).

15. **RAC Table sorting always starts a new column ascending — override it in
    `onSortChange` when scores should read best-first.** With a controlled
    `sortDescriptor`, clicking an unsorted column always yields
    `direction: "ascending"`; CompScoresSection's SortableTable keeps the old
    per-column first-click direction by replacing the descriptor when the
    column *changes* (same column = RAC's toggle is already right). Also:
    RAC Columns filter non-ARIA DOM attributes, so a `title` tooltip must
    ride on a span *inside* the Column, and every sortable/interactive
    Column still needs exactly one `isRowHeader` column beside it.

16. *(Historical: there has been no Tabulator in the app since 2026-11-01.)*
    **Inline Tabulator on a page (not in a dialog) — the waypoints pattern.**
    When an editable grid lives on the page beside other React-driven UI (the
    waypoints map), keep React state as the source of truth and let the grid
    mirror into it: render `<TabulatorGrid>` only where the grid belongs
    (`isAdmin && !loading` — mount/unmount replaces the old effect gating, and
    `initialColumns`/`initialData` are thunks the wrapper calls once at build,
    so passing them inline can't tear the grid down per keystroke or recompute
    per render); wire
    `cellEdited`/`rowDeleted` → `setRows(table.getData()...)` so the map/dirty
    check/save all read state; push *external* changes (file upload, add
    dialog) into the grid imperatively via `tableRef` (`setData`/`addRow`)
    beside the `setRows` call. `initialData` rows are cloned by the wrapper
    (Tabulator edits row objects in place), so returning React state is safe.
    Cell formatters must build DOM nodes and assign
    `textContent` — a string return is innerHTML, and grid values come from
    user-supplied waypoint files. Static icon markup (the pin/✕ buttons) as
    HTML strings is fine. `columnDefaults: { headerSort: false }` unless you
    actually want sorting (saved row order vs sorted view is a trap). SSR:
    the admin variant server-renders an empty container div and the grid
    builds client-side; the anonymous/crawler variant stays a real RAC
    `<table>` so the page keeps its SSR content (the ssr.spec.ts waypoints
    test asserts a waypoint code appears in the raw HTML).

17. **`isPending` does NOT set `data-disabled` — style `data-pending`
    separately.** RAC reports `isDisabled: props.isDisabled || isPending` to
    the *render props* but writes the DOM attribute from `props.isDisabled`
    alone, so the kit's `data-disabled:opacity-50` never fires on a pending
    button. `rac/button.tsx` carries its own `data-pending:opacity-70` for
    exactly that reason — don't "fix" it by passing `isDisabled` as well,
    which would take the button out of the tab order and undo the whole point
    of `isPending`. Press/hover ARE already neutralised by RAC, so only the
    visuals are yours. Also note `isPending` renders `aria-disabled="true"`
    with **no** `disabled` attribute, so a test that asserts on the `disabled`
    property will read the button as enabled. Assert `aria-disabled` and that
    the press handler never fired (what `rac/progress.test.ts` does).

18. **A server-rejected value must be cleared on change, or the form can
    never be submitted again.** RAC's default `validationBehavior` is
    `"native"`, so `isInvalid` on a TextField is not merely an ARIA state —
    RAC calls `setCustomValidity()` on the real input. The browser then blocks
    `submit` outright, and your `onSubmit` handler (where you'd normally clear
    the error) never runs. Onboarding hit this exactly: enter a taken
    username, get "Username is already taken", type a free one — and Continue
    silently does nothing, forever. Clear the server error in the field's
    `onChange`, not in the submit handler:

    ```tsx
    onChange={(value) => { setUsernameValue(value); setUsernameError(null); }}
    isInvalid={usernameError !== null}
    errorMessage={usernameError ?? undefined}
    ```

    The Base UI version had no such trap — its `<FieldError>` was inert
    markup — so this is a hazard the conversion *introduces*, and it is
    invisible to typecheck, unit tests and a first-attempt click-through.
    Drive the retry path. (The alternative, `validationBehavior="aria"`, drops
    the native `required` enforcement too — only reach for it on a field with
    no native constraints.)

19. **RAC's `Button` has no `title` prop — that's the library refusing the
    attribute, not an oversight.** A `title` hint is invisible to keyboard
    users, unreliable for screen readers, and unreachable on touch, so RAC
    simply doesn't type it. TypeScript catches every one at conversion time
    (four on the Dashboard's row actions), and the fix is a `TooltipTrigger`
    wrapper from `rac/tooltip.tsx`:

    ```tsx
    <TooltipTrigger>
      <Button variant="outline" size="sm" onPress={…}>Download</Button>
      <Tooltip>Download IGC</Tooltip>
    </TooltipTrigger>
    ```

    Only for *supplementary* hints on a control that already has a visible
    label. If the hint is the only name the control has, it belongs in the
    accessible name (`aria-label`), and if it's prose, use `rac/popover` —
    tooltips are hover-only and dismiss before a sentence can be read.

20. **An external URL in a RAC `href` is mangled by the router bridge.**
    `RacRouterProvider` hands RAC react-router's `useHref`, and RAC writes
    whatever comes back into the anchor — so `useHref("https://sheets.new")`
    resolved that against the current path and rendered
    `/comp/<comp>/scores/https:/sheets.new`. A 404 nobody sees until they click
    it, because the anchor *looks* fine in the source. `rac/router.tsx` now
    passes anything with a scheme (`https:`, `mailto:`, `tel:`) or a
    protocol-relative `//` straight through, on both the `useHref` and
    `navigate` sides, so a RAC `Link` / `LinkButton` / `MenuItem` may hold an
    external href like any other. If you see a route that has swallowed a URL,
    this is why. (Plain `<a>` elements were never affected — the provider only
    touches RAC's own components, which is why the app's other outbound links
    survived.)

21. **An ASYNC ComboBox inverts gotcha #12's advice, because RAC decides
    everything from the collection it can see *at that instant* — and for a
    remote list, that is empty.** Found building `comp/PlaceSearchField.tsx`
    (Mapbox place search); the three rules that changed:
    - **`allowsEmptyCollection` cannot be gated on having a query.**
      `useComboBoxState.open()` refuses to open a menu whose collection is
      empty unless the flag is set, and it runs *inside the keystroke*, when
      the request hasn't returned and the gate is still reading the PREVIOUS
      query. The open is swallowed and the results land with nowhere to go.
      Leave it on, and let `renderEmptyState` carry the states a local list
      never has: below the minimum query length, in flight, and **failed** —
      a search that 500s must not read as "no matches".
    - **Pinning `selectedKey={null}` leaves the popover open over a map that
      has already moved.** The close-on-selection path is *"the display value
      changed"*, so with nothing committed there is nothing to close on.
      Control `selectedKey` for real, and drop it back to null when the user
      next edits the field — which is also what lets the same item be re-picked.
    - **Even then it stays open when the picked label equals what was typed**
      (search "Corryong", pick "Corryong" — the display value never changed).
      Emptying the collection on the settled render is the deterministic close:
      RAC shuts a menu whose collection went empty *and* whose
      `allowsEmptyCollection` is off, so turn both off together for exactly
      that render. Writing the fuller label back (`"Corryong, Victoria,
      Australia"`) is worth doing anyway — six places are called Manilla.

    Debounce (300 ms) plus an `AbortController` per keystroke; ignore
    `AbortError` in the catch or your own cancellation renders as an error.
    And do not retry a failed search — the next keystroke is already a fresh
    request, and each one is billed.
22. **RAC popover positioning is only correct against a `position: static`
    body — never reposition the popover, and never position the body.** RAC
    portals popovers to `<body>` and positions them with an inline
    `position: absolute` whose numbers assume the initial containing block:
    `top` is emitted in document coordinates, and when a popover flips
    UPWARDS (trigger low on screen) it emits `bottom` computed against the
    *viewport-sized* ICB. Any other containing block breaks one case or the
    other, and both failures shipped:
    - `body { position: relative }` (a Base UI quick-start requirement that
      outlived the Base UI kit) made the document-height body box the
      containing block, displacing every upward-flipped popover by
      `scrollHeight - innerHeight` — found by the CIVL ranking picker, which
      sits low in a tall dialog on the 64-pilot roster page and so flipped
      every time.
    - The `fixed!` class patched over that by anchoring popovers to the
      viewport — which broke the *other* emission: `top` is document
      coordinates, so every downward popover opened `scrollY` px below the
      viewport once the page was scrolled. Found by the manual-flight
      dialog's turnpoint select, ~2,500 px down the task page.
    Both symptoms look identical: the control "does nothing", yet
    `aria-expanded="true"` and every option is in the DOM. **Diagnose by
    rect, not by eye** — the popover is open, just off-screen. The fix is to
    leave both ends alone: body stays static (globals.css says why) and
    `popoverClass` (rac/select.tsx, reused by ComboBox/Menu/Popover), the
    date picker's calendar and the Tooltip carry no `position` class.

    **Neither control that found this exists any more, and the rule is
    unchanged by that.** The CIVL picker dissolved when `CivlFillDialog`
    became a sentence and a button; the manual-flight form is a routed page
    with a `ChoiceList` since #637/#638. What they were is history that
    explains the rule — keep it — but do not read the rule as being about
    dialogs. It is about where RAC puts a body-portalled popover on a
    scrolled document, which is a property of the kit and the page, not of
    whatever opened it. Every surviving popover is subject to it.

    Coverage: `e2e/popover-position.spec.ts`, which drives the manage
    table's per-row pilot-status select — same page and same scroll depth as
    the manual-flight case, without a dialog in between — and asserts the
    open listbox lands inside the viewport. Asserting visibility would pass
    either bug; Playwright's visibility check does not require the element
    to be on-screen.

23. **A Menu is named by its TRIGGER, and a MenuItem cannot carry
    `aria-current`.** Two separate limits, both found building the
    priority+overflow nav (`rac/priority-nav.tsx`, issue #639; deleted with
    #863, but the page bar's menus obey the same two limits), and both quiet:
    - `MenuTrigger` wires `aria-labelledby` from the button onto the menu, and
      `aria-labelledby` beats `aria-label`. An `aria-label` on the Menu is
      therefore inert — the comp page's two "More" menus were BOTH named
      "More", which is exactly the ambiguity a label was meant to remove. Name
      the **trigger** instead (`aria-label="More sections"`), keeping the
      visible word inside it (WCAG 2.5.3, label in name); the menu inherits it.
    - RAC runs an item's props through `filterDOMProps`, which passes `data-*`
      and the four labelling `aria-*` and drops everything else —
      `aria-current` included. Marking the current page in a menu therefore
      takes `data-current` for the ink plus a visually hidden phrase for AT. A
      hand-written `role="menuitem"` anchor (SiteHeader.astro) keeps the real
      attribute, so the two implementations differ here on purpose.

24. **Retired with #817: a dialog opened from inside a full-screen sheet
    opened BEHIND it.** The sheet's overlay was `z-[100]` and `Modal`'s
    `z-50`, so `Modal` grew an `elevated` knob to lift itself over one.
    There are no full-screen sheets now, and the knob went with them; the
    number is kept so references to the later gotchas still hold.

25. **Retired with #817: a safe-area utility inside a full-screen sheet
    counted the inset twice**, because the sheet already spent it on its own
    `p-safe`. On a page, the edge-to-edge convention above is the whole
    story.

26. **`variant="rows"` already lays a GridList row out.** `navRowClass` is
    `flex min-h-11 w-full items-center gap-3 px-4 py-2.5 …`, so a row
    restating `className="flex items-center gap-3"` is saying nothing — and
    two lists doing so is what made three different row bodies look like the
    same shape. Put `RowContent` inside the item instead; it owns the
    `min-w-0 flex-1` middle block, the truncating detail line and the
    chevron.

27. **Nothing pushes a history entry to catch Back — Back is the
    browser's.** Until #817, `lib/use-back-dismiss.ts` pushed an entry for
    every open sheet and dialog, and for every dirty form, so that Back
    could close or ask instead of leaving. Keeping those entries straight
    took a stack (a popstate reaches every listener), ground-floor layers for
    the forms, a queue so two walks never popped for the same entry, and
    dead-entry handling for releases that lost a race — all of it found by
    the e2e, which were the flaky ones in CI — and a page that went Back
    straight after a confirmation still had to wait for the dialog to give
    its entry back. All of it is deleted. A dialog holds no entry: Back
    navigates, and the dialog closes with the page it was over
    (`rac/dialog.tsx`'s `CloseOnNavigation`, which matters for the
    app-wide confirm). Navigate through the router, never with
    `history.pushState`/`back`/`go` by hand:
    `src/react/no-overlays.test.ts` fails if you do.

28. **A checkbox item in a Menu is a one-item `MenuSection`, not a `MenuItem`
    with an `onAction` that toggles state.** `selectionMode` is a prop on
    `MenuSection` as well as on `Menu` (RAC's section-level selection), so a
    menu can hold a checkable option ABOVE a list of plain action items
    without making the actions selectable too. That is what the waypoints
    page's "Swap code & name" is (`comp/WaypointDeviceExport.tsx`): the
    section gives it `role="menuitemcheckbox"` and `aria-checked` for free,
    which an `onAction` item cannot have. Two things it needs from you:
    - **`shouldCloseOnSelect={false}`**, or picking the option dismisses the
      menu you were about to choose a format from. Kept open, the items below
      re-render — which matters, because on a touch device each format item is
      a real `href` to the hosted file and the swap state is in that URL.
    - **The tick is yours to draw.** The kit's `MenuItem` styles a row and
      nothing more, so render the item's children as a function and key an
      icon off `isSelected` (`opacity-0` when it is off, so the label does not
      shift as it toggles). Give the item a `textValue` too: the visible label
      can be the short one while AT hears the whole sentence, and WCAG 2.5.3
      is satisfied as long as the visible words are inside it.
29. **A DatePicker's calendar is given `autoFocus`, which a calendar in the
    page must turn off.** `useDatePicker` hands its `Calendar` `autoFocus:
    true` through `CalendarContext`, so the selected day takes focus as the
    dropdown opens. A calendar rendered straight into the page inherits it
    too, and its selected day can then take focus while someone types in
    another field: on the task settings page, "1530" typed into the stop time
    lost the "0" to the calendar and saved 15:03. `CalendarBody inPage` in
    `rac/date-picker.impl.tsx` passes `autoFocus: false`, which wins over the
    context. Covered by "a stop time typed at full speed keeps every key" in
    `e2e/task-settings-pages.spec.ts`.

## Verification playbook (all part of "done" for RAC work)

```bash
bun run typecheck:all
bun run test                       # engine + workers unit tests — NOT the frontend's
bun run test:all                   # adds the workspaces, incl. the frontend vitest suite
bun run build                      # Vite + SSR bundle + Astro
bun run test:e2e:ssr               # needs no other servers running
bun run test:e2e                   # full suite (one known flaky dev-login test; rerun)
```

- **`bun run test` does not run any of this guide's own tests.** The root
  `test` script runs `bun test` over `.`, `web/engine`, the airscore-api and
  dev-router workers and `web/scripts` — `web/frontend` is not in that list, so
  `src/react/one-kit.test.ts`, `rac/progress.test.ts` and `rac/router.test.ts`
  are all skipped by it. They run under the frontend's own `vitest run`, which
  is reached by `bun run test:all` (via `test:workspaces`) or directly by
  `bun run test:frontend`. Run one of those two for RAC work, or the kit guard
  passes by never executing.

- **`waitUntil: "networkidle"` never settles on a page with a freshness
  poller** (task analysis, and any scores surface showing a stale banner) —
  `ScoreFreshness` deliberately keeps a conditional request in flight. Wait on
  the DOM (`waitUntil: "domcontentloaded"` + a role locator) instead, or the
  drive times out on a page that rendered fine.
- SSR-suite gotcha: its `discover()` takes the **first non-test comp**; cruft
  comps left by other e2e runs (e.g. "API Doc Comp …") break it with "Sample
  comp has no scored pilots". Delete the cruft row from local D1 (`comp`
  table) or reseed.
- **Headless driving of admin UI:** start `bun run dev`, seed
  (`bun run seed`), then in Playwright: goto an SPA page, dev-login as
  the super-admin **tushar.pokle@gmail.com** via
  `fetch('/api/auth/dev-login', {method:'POST', body: JSON.stringify({name, email}), credentials:'include'})`
  from `page.evaluate`, then navigate to the task page. Drive dialogs by role
  (`getByRole("dialog")`, `getByRole("grid", { name: "Turnpoints" })` —
  scope selectors, several listboxes/dialogs can coexist). FileTrigger renders
  a hidden `input[accept=…]`, still driveable with `setInputFiles`.
- `bun run kill-dev` clears stale servers (port-in-use crashes on dev start).

## Route editor: how it works now (2026-08, rev. #661)

The route editor is **`comp/RouteEditor.tsx`**, a routed page
(`/comp/:c/task/:t/route`). Since **#661** a whole route can be set here
without typing the quick-task syntax at all.

**Since #812 (2026-11) the sheets and dialogs below are pages** (the overlays
rule in the interaction guide, 2.1): one turnpoint is `pages/TaskRouteTurnpointPage.tsx` at
`/route/:n`, Quick entry `pages/TaskRouteQuickPage.tsx` at `/route/quick`,
and Load from XContest and Add waypoint are `/route/xcontest` and
`/route/add-waypoint`. They all edit one stored draft of the route
(`comp/route-draft.ts`, `comp/use-route-editor.ts`, docs/drafts.md), and a
turnpoint's page writes each change into it rather than applying on the way
out. What the bullets say about each piece otherwise still holds. Five pieces:

- **`comp/TurnpointList.tsx` — the editable turnpoint list.** A RAC `GridList`
  with **`variant="rows"`**, which paints it as `rac/nav-list.tsx` rows (the
  two literally share `navRowClass`) — so it reads as the same family as the
  settings lists while being a real collection underneath. It has to be a
  GridList and not a NavList: its rows hold buttons in Reorder mode, and a
  `<button>` inside NavList's `<a>` row is not legal HTML. Rows render from
  **`rows`**, not from the derived `XCTask` — `buildRoute` drops a row whose
  coordinates don't parse, so a list built from the derived task would hide the
  very turnpoint you need to tap to fix; `route-editor.ts`'s `rowProblem()`
  prints what a row still needs, off the same bounds `buildRoute` uses.
  `dependencies={[geometry, reordering, lastRow]}` — gotcha #3, since roles,
  legs and positions are all computed from outside the item.
- **`comp/TurnpointSheet.tsx` — one turnpoint, at full screen.** Was
  `TurnpointDetailsDialog`, a centred `Modal` whose form scrolled inside a
  `max-h-[calc(100dvh-2rem)]` box; then a full-screen sheet (deleted in #817). It carries
  **Delete**, and it has **no Cancel**: nothing here is saved, so Done and the
  back gesture both keep the edits and the page's own Cancel is what throws the
  route away. The draft applies on the way OUT, not per keystroke.
- **Reorder is a MODE.** A `Reorder` ToggleButton beside "Add turnpoint"; while
  it is on, rows stop opening the sheet and carry **Move up / Move down**
  (`moveRow`-style swap, disabled at the ends), the role column becomes the
  position number, and the leg distance stands down to make room on a phone.
  Still **no drag-and-drop** — see gotcha #4. Three things the mode owes:
  per-row accessible names that say the subject ("Move ELL up", not "Up"), a
  `role="status"` announcement ("ELL moved to 2 of 7"), and focus that follows
  the moved turnpoint rather than the position it left (`TurnpointList` finds
  the button by `data-move-row`/`data-move-dir` after the swap).
- **`comp/QuickEntrySheet.tsx` — "Quick entry", the syntax, behind a button.**
  `QuickTaskField` is no longer a live mirror of the route. It was: the field
  sat above the listing, showed the loaded task as text and pushed every pause
  in your typing back into the route. The line is a LOSSY view — it names
  waypoints, radii, types and the start, and cannot say a turnpoint's
  coordinates, altitude or long name — so the mirror discarded exactly those,
  on a keystroke rather than on a decision. Now the field is controlled by the
  sheet, applying is one press (**"Use this route"**), and dismissing with the
  text changed asks first.
- **`comp/route-reconcile.ts` — applying the line RECONCILES, never rebuilds.**
  Walk the picks in order, claim the first unclaimed row with the same name,
  reuse it (id, coordinates, altitude, description) and overwrite only what the
  line actually said. Two rules that are easy to get wrong and are unit-tested:
  - **The exact-name guard.** A token spelling a turnpoint the route already
    has is taken at its word and never fuzzy-matched (`quickTaskApply`'s
    `knownNames`) — otherwise an imported XContest route, whose names match no
    competition waypoint, comes back as the nearest guesses.
  - **A radius nobody typed is not a claim.** `parseQuickTask` fills an
    unstated radius from `defaultRadius`, so applying it would silently resize
    a hand-set cylinder. `QuickTaskPick.radiusStated` carries the difference
    (a leading distance — "2k ell mitta" — counts as stated), and
    `quickTaskText` omits the token for a `null` radius so **Enter-to-tidy
    can't invent one either**. For the same reason the field no longer tidies
    **on blur**: rewriting the text in the instant the reader reaches for the
    button changes what they are about to apply, after they decided.

`comp/TurnpointsTable.tsx` is still the READ-ONLY listing on the task page —
server-rendered, with the day's leg wind, and now a deliberate FORK of the
editable one rather than a shared component with an `editable` prop. They show
the same facts in the same order and diverge only where editing needs them to.
**Both render a grid labelled "Turnpoints"** (the editor's says "Turnpoints,
reordering" in the mode), so scope every e2e query. Coverage:
`e2e/task-settings-pages.spec.ts`.

**`comp/RouteMap.tsx` carries a ComboBox that obeys the opposite rules to the
sheet's waypoint search.** `comp/PlaceSearchField.tsx` (#540) sits above the map
so you can find the valley before there is a waypoint to fit to. It is remote
(Mapbox place search), so every piece of gotcha #12's advice inverts: see
**gotcha #21** before touching it. Two pickers in one editor following
contradictory rules is not an inconsistency to tidy up — it is what local and
async collections each require.

## Route editor list view (BUILT — 2026-07-18) — SUPERSEDED

**Superseded 2026-08, and half of it came back with #661.** The list went to
`TurnpointsTable` (a RAC Table) and then to `comp/TurnpointList.tsx`, a
GridList again — so of the specifics below, the **GridList**, the **per-row
up/down reorder** (now only inside Reorder mode) and the
`dependencies={[...]}` are true again, while the per-row **Edit / remove**
buttons (both live in the turnpoint sheet now), the inline row chrome and the
`onAction` → `RouteMap` `focus={{lat,lon,key}}` **map-pan** (dropped: a row
press opens the sheet) are not. Read "Route editor: how it works now" above for
the current shape. Kept for the reasoning, which
still applies to any card-shaped editable collection; read "Route editor: how it
works now" above for the current shape.

The cramped-table problem (horizontal scroll broke row context on small
screens) is solved: the turnpoint Table is now a **vertical list of cards**
(`rac/grid-list.tsx` → RAC GridList/GridListItem), replacing the Table
entirely (no table+list in parallel — the list wins on desktop too, and its
narrow column frees width for the map). Verified live (headless admin drive,
0 console errors) + typecheck + unit + build + SSR e2e. What shipped:

- **Layout:** the list is at the **top** of the dialog and never scrolls
  internally (every turnpoint visible; the dialog itself scrolls). The map
  preview sits **full-width below** it; the waypoint picker is no longer on
  this dialog at all (it moved into `TurnpointDetailsDialog` — see below).
- **`GridList` with `keyboardNavigationBehavior="tab"`** — arrows move between
  cards, Tab reaches focusable children (contrast the Table, gotcha #2). `selectionMode="none"`.
- **Reorder is per-row up/down arrow buttons, NOT drag-and-drop** (changed
  2026-07-23). The row was `useDragAndDrop`'d with a `slot="drag"` handle, but
  that handle is `pointer-events:none` (gotcha #4) so the drag lives on the
  whole row via **native HTML5 drag** — which never fires on touch without a
  long-press. Since the route is set on a phone on the hill, a normal
  press-drag did nothing. Replaced with `moveRow(id, ±1)` (swap with neighbour)
  behind two kit `Button`s per row, disabled at the ends — reliable on mouse,
  touch AND keyboard, the pattern XCTrack itself uses. The `useDragAndDrop`
  hooks, `slot="drag"` handle, `DropIndicator` and `GripVerticalIcon` are gone
  from this dialog; gotcha #4 stays as general RAC knowledge but has no consumer
  now.
- **Each row is an XCTrack-style flight-plan row** (no inline edit controls):
  up/down arrows · role (TAKEOFF/SSS/ESS/GOAL) with an Exit badge beneath · code
  · name with radius (and altitude) stacked under it · right-aligned optimized
  leg km · Edit / remove. Matches the read-only task-page turnpoint table.
- **`TurnpointDetailsDialog`** — a controlled kit `Modal`/`Dialog` (nested
  inside the route-editor Modal) that both **Add turnpoint** and a row's **Edit**
  open. It edits a **local draft** (`TurnpointDraft`) and only commits on Save —
  so adding is draft-first (**nothing joins the route until Save**, Cancel adds
  nothing) and editing is atomic (Cancel keeps the turnpoint as it was); the
  parent's `onSave` appends (add) or `updateRow`-patches (edit). "Load from a
  waypoint" is the kit **`ComboBox`**: matches float in a popover over the
  fields below, so they can't be clipped or squashed by the dialog's scroll
  container and they flip above the field when there's no room (phone with the
  keyboard up). Type to filter, arrow/Enter to pick via virtual focus, which
  fills the draft and clears the query. Filtering is done at the call site
  (`useFilter().contains` over `code + name`, also each item's `textValue`)
  because RAC doesn't filter a controlled `items`; an empty query yields an
  empty list so the popover stays shut at rest — and so Esc can close it, see
  gotcha #12.
  Then every field: code, name, Type (SimpleSelect), Radius (preset chips
  **400 / 1 km / 2 km / 3 km / 5 km** + custom NumberField, step 1,
  `useGrouping:true` — gotcha #1), coordinates (`validate` → inline FieldError),
  altitude. Save is gated on a non-empty code + valid coords.
- **The route-editor dialog no longer carries the waypoint picker** (it moved
  into the details dialog). Start (SSS) / Goal Disclosures are **collapsed by
  default** (defaults suit most comps). The map preview is full-width below the
  list. Its **"Add from map"** toggle still creates a *competition waypoint*
  (the tap seeds `AddWaypointDialog` with coordinates + terrain elevation +
  nearest place label + peak-snap, all from `mapbox-provider.ts` `onMapClick`
  → `MapPickDetails`; the `queryRenderedFeatures` label lookup means code/name
  only pre-fill where the style renders a label — rural taps get coords +
  elevation only). The old **"New point"** button was removed (redundant with
  "Add turnpoint"). `AddWaypointDialog` now shows a **"Filled … from the map"**
  call-out so the non-peak prefill is visible.
- **Tapping a turnpoint row pans the map to it** (GridList `onAction` →
  `RouteMap` `focus={{lat,lon,key}}` → `provider.panTo`; the key bumps each tap
  so re-tapping re-centres). The reorder/Edit/Remove buttons are separate
  targets and don't trigger the row action.
- **Footer holds only Cancel / Save.** Import .xctsk, Load from XContest,
  Export .xctsk/.csv moved up into the Add-turnpoint toolbar row. **Load from
  XContest** is now its own small pop-up (code input + Load) instead of an
  inline field, controlled by `xcImportOpen`; `importXContest` closes it on a
  successful load.
- Reused unchanged: rows state + `derived` memo, `dependencies={[rows,
  derived]}` on the GridList (gotcha #3 — legs/dirs would otherwise stale on
  reorder; verified: an up/down move recomputes legs), FileTrigger.
- **Design evolution** (all on request): inline Type+Radius on the card →
  compact row + per-row edit **popover** (live edits, snapshot-revert) →
  the current draft-on-save **Modal** shared by Add and Edit. The popover's
  live-apply/`snapshotRef` revert is gone; the draft model is simpler and gives
  a clean "Add nothing until Save".

New gotchas learned building it:
- **`keyboardNavigationBehavior` typechecks** (it's on `AriaGridListProps`,
  inherited by `GridListProps`) even though it isn't spelled out in
  `GridList.d.ts`'s own body. It defaults to `'arrow'`; `layout="grid"` forces
  `'tab'` regardless.
- **The task page and the editor both render a grid `aria-label="Turnpoints"`**
  (the read-only page table sits behind the open dialog). Scope drives/queries
  to the dialog, or disambiguate on a marker only the editor has (e.g. a
  `Custom radius` input), or the first match is the read-only page table.
- The turnpoint editor now edits a **local draft** and commits on Save, so it
  never re-runs the route `derived` memo per keystroke (an earlier popover
  iteration did, to live-update the map). Draft-on-save also sidesteps the
  commit-on-blur pattern the Table's in-cell editors needed.

Not done (follow-ups): a true full-width bottom sheet for the edit popover on
mobile (today it's a fitted floating panel). The map now sits below the list
(so it never obscures it), which made the earlier "collapsible map preview"
idea unnecessary.

## Adding or changing UI (recipe)

The migration is over, so this is now "how to build a page with the kit"
rather than "how to convert one".

1. Nothing to wrap: `RacRouterProvider` is mounted globally in
   `components/Shell.tsx` and the global `ConfirmProvider` (`rac/confirm.tsx`,
   mounted in routes.tsx) means `useConfirm()` already resolves to the RAC
   alertdialog anywhere. Both are SSR-safe.
2. Reach for the kit piece, not the DOM element: Button (`onPress`,
   `isDisabled`, `isPending`), Modal/Dialog, TextField (self-labelling — no
   `useId` plumbing), Select/SimpleSelect, CheckboxGroup, RadioGroup,
   FileTrigger for file inputs, TooltipTrigger instead of `title=` (RAC's
   Button has no `title` prop at all — see gotcha #19).
3. Tables: read-only ones are Table/TableHeader/Column/Row/Cell — give the
   Table an `aria-label`, one column `isRowHeader`, rows an `id`, and a
   `scrollLabel` if it can overflow. Row-click navigation = `onRowAction` plus
   a real AriaLink in the name cell (keeps a crawlable anchor).
4. **There is no editable grid.** An editable collection is a `GridList` of
   rows each opening a PAGE (never a `FullScreenSheet` any more — the
   overlays rule in the interaction guide) — `comp/PilotList.tsx` and
   `comp/WaypointList.tsx` are the worked examples (see the superseded Tabulator
   policy at the top of this doc).
5. Measurement vs completion: `rac/meter` for a reading within a range,
   `rac/progress` for a task running to completion. They document the split
   from both sides.
6. Verify per the playbook; SSR pages additionally must pass `test:e2e:ssr`
   before "done".

## Where the UI lives (2026-07-27, post-migration)

| Directory | What's in it |
|---|---|
| `src/react/rac/` | **The kit.** One component family per file. Includes `date-picker` (RAC under the hood, lazy-loaded so it stays out of the SSR bundle) and two behaviour-free static pieces, `badge` and `alert`. |
| `src/react/vendor/` | Thin wrappers over third-party widgets RAC doesn't provide: `input-otp` (the sign-in code field) and `sonner` (the toaster). Not a kit — don't grow it without a reason of that kind. |
| `src/react/comp/`, `pages/`, `analysis/`, `weather/` | Feature code. Uses the kit; owns no primitives. Local one-page helpers are fine (`SettingsCard` in Settings.tsx, which is all `ui/card` ever was). |
| `src/analysis/`, `src/replay/` | Vanilla TS entries — own styling, no React, deliberately outside all of this. |
| `web/frontend/static/` | The prerendered Astro content pages. No framework by design. |

`src/react/one-kit.test.ts` enforces the first rule of this table: no
`src/react/ui/` directory, and nothing importing from one.

## Reference

- Branches: `explore/rac-task-detail` (the original conversion, worktree
  `.claude/worktrees/explore-rac`), then `explore/rac-route-editor-list`
  (PR #374 — the GridList route editor + ARIA-native breadcrumbs). All
  merged (PRs #373, #374, #378, and #401 for the comp list).
- RAC version in web/frontend: `^1.22.1` (a caret range, resolving to 1.22.1
  in `bun.lock` on 2026-11-25 — not a hard pin). Upgrades: re-run the drives —
  `dependencies` behavior is the fragile seam.
- RAC 1.22 added a `Sheet` (a swipeable overlay). We do not use it: a screen
  is a page (interaction guide 2.1), and `no-overlays.test.ts` holds that.
- Docs: react-aria.adobe.com (RAC), react-spectrum.adobe.com (Spectrum 2 —
  same behavior engine, Adobe-styled; its TableView `EditableCell` popover
  pattern is a good future model for *occasional*-edit tables).
