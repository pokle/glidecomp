# React Aria Components (RAC) adoption — status, gotchas, and continuation guide

**Audience:** agents and developers working on the SPA's UI. Read the
**gotchas** section before touching kit code: each one cost real debugging.

**Status: the migration finished on 2026-07-27**
([#483](https://github.com/pokle/glidecomp/issues/483)). Every page and dialog
in the SPA is react-aria-components, and `src/react/ui/` is deleted.
`src/react/one-kit.test.ts` fails if anything imports from it again, but it
runs only under the **frontend** vitest suite, which `bun run test` does not
reach (see the verification playbook).

- There is no `components.json`, so `bunx shadcn add` is not the way to a
  missing component: add it to `rac/`. A static styled element is a good kit
  member when there is no behaviour to own (`rac/badge.tsx`, `rac/alert.tsx`).
- Thin wrappers over third-party widgets RAC does not provide live in
  `src/react/vendor/`: the `input-otp` sign-in field (RAC has no one-time-code
  field) and the `sonner` toaster.

## Decisions that still apply

**RAC earned its keep.** The conversions kept finding real accessibility
defects: table columns a keyboard could not reach, `title` attributes standing
in for tooltips, focus dropped to the body mid-action by `disabled` swaps, and
a `role="progressbar"` on something that was never a task.

**No editable grid (owner decision, 2026-11-01).** An editable collection is a
`GridList` of rows, and work that really is spreadsheet-shaped goes to a
spreadsheet through CSV export and import. Editable tables were Tabulator from
2026-07-21 until mobile first (interaction guide 5.1) undid them: on a phone
the pilots grid's frozen ✕ and name columns left room for about one and a half
of the other twelve. Tabulator, `comp/TabulatorGrid.tsx` and
`comp/tabulator-grid.css` are gone; gotcha #16 describes code that no longer
exists.

**No full-screen overlays (owner decision, 2026-11-02).** Each row opens a
PAGE with its own URL, not a sheet. The rule and its reason are the
interaction guide's (2.1); the pilot editor (`comp/PilotList.tsx` →
`pages/CompPilotPage.tsx`) is the model. Every sheet became a page in
pokle/glidecomp#810–#822, and #817 deleted the machinery (`FullScreenSheet`,
`FormSheet`, `use-back-dismiss`, `use-sheet-scroll-reset`), which
`src/react/no-overlays.test.ts` keeps out. Back is the browser's, with a dialog
open or not. Small overlays (a confirm, a menu, a combo box's list) are fine.

A combo box on a touch device holds its list invisible until the on-screen
keyboard opens (600 ms at most). An e2e that clicks an option must wait for
the popover's opacity first (`openList()` in `e2e/comp-pilots.spec.ts`).

Two findings from the pilot page on an iPhone (2026-11-02). Chromium showed
neither.

- **A form field's combo box keeps no selection** (`variant="field"`). React
  Aria puts its virtual focus on the selected option each time the list
  reopens, and that fires a `blur` at the input mid-keystroke: a held
  Backspace after picking a team deleted one letter and stopped.
- **Safari's contact AutoFill ignores `autocomplete="off"`.** It offered the
  organiser's own name and email on the pilot page's Name, Email and Team
  fields, over the Team field's own list. A field `name` containing "search"
  stops it (`comp/pilot-field-names.ts`); renaming the label or
  `autocorrect="off"` did not.

## What exists

**The kit is `web/frontend/src/react/rac/`**, one component family per file,
styled with the app's Tailwind tokens:

- `button` — Button/LinkButton/ToggleButton + `buttonVariants`.
- `dialog` — Modal/Dialog/DialogHeader/Title/Footer. Adds a ✕ and makes the
  dialog dismissable; `role="alertdialog"` opts out of both (gotcha #6).
- `confirm` — `ConfirmProvider`, **the app's only confirm provider**, mounted
  once in routes.tsx. It supplies `lib/confirm.tsx`'s `ConfirmContext`
  (`useConfirm()`) and `ChoiceContext` (`useChoice()`, a second way to go on).
  `lib/confirm.tsx` is context and types with no UI import, so any page can
  call `useConfirm()` and get this alertdialog without importing a kit.
- `field` — TextField/NumberField/SearchField/Label/Description/FieldError/
  Input. A NumberField holds a number, with NaN as blank (the scoring
  settings' GAP parameters).
- `select` — Select/SelectItem/SimpleSelect (string in, string out), for a
  control that chooses what to look at (see Conventions).
- `choice-list` — ChoiceList/CheckList/SearchableChoiceList: **"pick one of
  N" without an overlay**, for a value in a form that gets Saved. Full-width
  44px rows in flow with a checkmark on the chosen one, on RAC's
  RadioGroup/Radio, so the ARIA contract, roving focus and the real
  `<input type="radio">` are unchanged. It replaces both the radio group's
  16px dot and `SimpleSelect`'s floating popover on the settings pages.
  `SearchableChoiceList` is the same row collapsed, expanding **in flow** to a
  search box over a filtered `ListBox`; use it past a dozen or so options (it
  was built for the ~400 IANA timezones).
- `radio-group` — RadioGroup/Radio, the label part of each Radio, same slot
  pieces as `field.tsx`. The compact form for dense dialogs.
- `checkbox` — Checkbox/CheckboxGroup. Dialogs keep it for booleans: its
  16px leading box suits a dense panel.
- `switch` — SwitchField/SwitchList: **an on/off setting as a phone-style
  row**, label and hint on the left, the control on the RIGHT, the whole row
  tappable at 44px. On RAC's Switch, so the control is a real focusable input
  with `role="switch"`. `SwitchList` groups consecutive rows onto one card
  with dividers. The settings pages' booleans use it (Access's three, the
  Scoring page's GAP toggles), so in tests a settings-page boolean answers to
  `role="switch"` and a dialog's to `role="checkbox"`.
- `table` — Table/TableHeader/Column/Row/Cell, for reading, not editing
  (gotcha #2). `scrollLabel` makes an overflowing table a focusable, named
  scroll region, so a keyboard can reach every column.
- `grid-list` — GridList/GridListItem/RowContent, plus
  GridListSection/GridListHeader for named groups. A vertical list with
  `keyboardNavigationBehavior="tab"`, and the kit's answer for an editable
  collection. `variant="cards"` is the bordered card; `variant="rows"` is the
  NavList row, for a list whose rows hold buttons (the waypoints editor and
  its read-only view, the altitude review, the route editor's turnpoints).
  `RowContent` is the row body those share: a leading slot, a name with one
  truncating line of detail under it, a trailing slot and an optional chevron
  (gotcha #26). A section is a `rowgroup` named by its header, which arrow
  keys step over; the pilots page's "Sort: Team" is the worked example.
- `combo-box` — ComboBox/ComboBoxItem: a text input with floating, filtered
  suggestions. **Use it, not SearchField + list-box, whenever typing filters a
  list to pick from**: it owns the ARIA combobox contract that a searchbox
  beside a detached listbox lacks (gotcha #12).
- `list-box` — a standalone option list. One caller: `comp/QuickTaskField.tsx`
  renders the "Enter task" field's waypoint suggestions as a
  `ListBox`/`ListBoxItem` *in flow* under the textarea, not in a ComboBox
  popover, because on a phone the keyboard would cover a floating list.
- `menu` — Menu/MenuItem/MenuSection/MenuHeader/MenuSeparator. A Header must
  sit inside a MenuSection to name the group, and `placement` forwards to the
  popover (gotchas #23, #28).
- `popover` — a standalone DialogTrigger + Popover + Dialog, reusing
  `popoverClass` from `select.tsx`. **Use it, not a tooltip, whenever the
  content is prose**: tooltips are hover-only, so touch users never see them,
  and they dismiss before a sentence can be read.
- `tooltip`, `tag-group`, `disclosure`, and `separator` (RAC Separator).
- `tree` — Tree/TreeItem/TreeItemContent/TreeChevron: rows that expand and
  collapse (the Dashboard's competition flights).
- `tabs` — Tabs/TabList/Tab/TabPanel. Controlled by `selectedKey` /
  `onSelectionChange`; panels pair with tabs by `id`; a tab key cannot be
  `""`, so map an "All" filter through a sentinel key (see ActivitySection).
  The strip **scrolls sideways** once it outgrows its container, with a fade
  at whichever end has tabs behind it, and keeps the selected tab in view;
  consumers do nothing. Unlike `table`'s `scrollLabel` it takes **no** tab
  stop of its own: every tab is focusable, and RAC scrolls the strip with
  arrow-key focus.
- `meter` — DivergingMeter/ProportionMeter: a **measurement**,
  `role="meter"`, never ProgressBar. RAC's own `Meter` is imported inside the
  file as `AriaMeter` and not exported. `DivergingMeter` draws a signed value
  from a centred zero for the task-analysis ρ bars: the sign is which side it
  grows toward, never colour alone, and the signed number is always printed
  beside it. `ProportionMeter` is part of a whole, deliberately plainer
  (thinner, no axis): the Dashboard's storage bar (quota used is a
  measurement, not a task) and the task-analysis coverage bars.
- `progress` — ProgressBar/Spinner/Loading: **task completion**,
  `role="progressbar"`, the mirror of `meter`. Pass a heading node as `label`
  and point `aria-labelledby` at it. Also the loading-state family (below).
- `badge` (a static span: RAC has no presentational components) and `alert`
  (a static panel, `role="alert"`, overridable to `role="status"` for a
  standing notice).
- `card` — Card/CardHeader/CardTitle/CardDescription/CardGrid: the app's one
  panel surface, a static element. Use it rather than hand-rolling a border
  and padding.
- `form` — Form, plus `refusal()` and `readRefusal()`: everything between
  pressing Save and the save succeeding. An error about a field goes under
  that field, wired to it; any other goes in the banner at the top. It sets
  `validationBehavior="aria"`, which its fields inherit (gotcha #18).
  `e2e/forms.spec.ts` holds it on a phone and a desktop (interaction guide
  5.6).
- `form-page` — FormPage: a page that is a form. The bar with Cancel and the
  commit, the fields in the narrow column, the commit again at the foot, the
  destructive action last. Settings, a new competition, a pilot, a penalty,
  the roster tools, Add waypoint, Load from XContest and Quick entry use it.
- `explain` — Explain: the ⓘ button that opens a paragraph of method in a
  popover, on a heading or column header. A popover, never a tooltip: a
  touch user cannot hover. Hidden in print, so what it says must also be
  readable somewhere else.
- `reading-list` — ReadingRows/ReadingRow/ReadingRowLink: a list whose every
  item is a reading (a name, a figure, a mark on an axis the list shares,
  from `meter`). Each item is a card of its own, so the section holding the
  list is a plain `<section>`, never a `Card`.
- `segmented-control` — SegmentedControl: two to five mutually exclusive
  views of the same content (a pilot class over a report), on RAC
  ToggleButtonGroup, 44 px segments. Past five options, use a select.
- `slider` — Slider: a value from a continuous range where the position is
  the point. The value is always printed beside the label.
- `page-bar` — PageBar/Page: the one bar every page has, and the column under
  it (see "The page bar"). It replaced the app header, `breadcrumbs` and
  `priority-nav`. Its vanilla twin, for the prerendered pages, is
  `static/src/components/SiteHeader.astro`.
- `page-foot` — PageFoot: the one to four buttons a page ends in, the first
  one filled. A page passes `foot` to `Page` and never draws it. `PageBar`
  reads the same list from `Page` and puts it in ⋯, so do not repeat it in
  `actions`. Each one has an `icon`, for its row there. Interaction guide 5.4 says what goes in it. Its plain-HTML twin is
  `static/src/components/PageFoot.astro`.
- `nav-list` — NavList/NavRow/NavActionRow: grouped tappable rows for
  hierarchical settings screens. Each row is a RAC Link (or a Button, for an
  action such as "Delete competition") with a label, a muted current-value
  summary and a chevron, on a 44px target. First used by the comp settings
  pages (`comp/settings/CompSettingsIndex.tsx`, `/comp/:id/settings[/:group]`).
  PlaceList is the list of pages to look at from this one (the 3D replay, an
  analysis): a large icon, the name and one line each, in a named `<nav>`.
- `router` — `RacRouterProvider`, which bridges RAC `href` links to
  react-router (gotcha #20). SSR-safe, and global in `Shell`, so a shared
  dialog's `href` links route on any page.
- `date-picker` — already RAC before the migration; lazy-loaded through
  `date-picker.impl.tsx` so it stays out of the SSR bundle. `DatePicker`
  takes an **`inline`** prop (2026-08): the month grid renders in the page
  under the segments, with 44px day cells, instead of behind an "Open
  calendar" trigger. That is the settings-page form: nothing to open, nothing
  a phone keyboard can cover. Dialogs keep the dropdown (32px cells), where an
  always-open calendar would outgrow the panel. Both share one
  `CalendarBody`, which reads its state from the DatePicker's
  `CalendarContext` either way (gotcha #29).

## Loading and in-flight states (2026-07-27)

The rule is the [interaction guide](interaction-guide.md)'s (5.8): anything
waiting on an API response says so. The shape of the wait picks the
component, all three in `rac/progress.tsx`:

| The wait | Use | What it renders |
| --- | --- | --- |
| A page **section** is fetching | `<Loading>Loading scores…</Loading>` | `role="status"` (polite live region) + the sentence + a decorative spinner |
| An **action** is in flight | `<Button isPending pendingLabel="Saving">` | Spinner before the unchanged label |
| A **known background job** is running | `<ProgressBar isIndeterminate>` | The travelling stripe (ScoreFreshness's re-score/pending alerts) |

- **Indeterminate is the ARIA answer to "busy".** A progressbar with no
  `aria-valuenow` says "working, duration unknown"; the spinner is a circular
  skin over the same thing. That is why `Spinner` is an `AriaProgressBar`
  whenever it carries a label.
- **Use `isPending`, not `isDisabled={saving}` with a "Saving…" label swap.**
  RAC keeps the button **focusable** while refusing presses (a plain
  `disabled` drops focus to the body mid-action), flips `type="submit"` to
  `"button"` so Enter cannot submit twice, and announces the change
  assertively. The visible label stays, so the button keeps its width and the
  footer does not jump.
- **`pendingLabel` is the accessible name while pending.** RAC publishes a
  `ProgressBarContext` id around the button's children and folds a nested
  progressbar's label into the button's `aria-labelledby`; that label is what
  it announces. A bare `<svg>` there announces nothing.
- **Spinner has two modes, and picking the wrong one is the bug.** With a
  `label` it is an announced progressbar; without one it is `aria-hidden`
  decoration. Inside `Loading` it must be decoration: the sentence is already
  in the live region, and a labelled spinner would read it twice. For the same
  reason ScoreFreshness's bar is `aria-hidden`: its Alerts carry hand-written
  copy (see the COPY note in that file).
- **Reduced motion is designed, not inherited.** globals.css stops every
  animation under `prefers-reduced-motion`, which would park the travelling
  stripe mid-track and read as "stuck at 40%". So
  `.gc-progress-indeterminate` falls back to a static striped fill across the
  whole track (striped, because a solid full bar reads as "100%, done"). The
  spinner stops, and its ring gap keeps it readable as an indicator; in both
  modes a label or the sentence beside it carries the meaning.
- `rac/progress.test.ts` covers the contracts (no `aria-valuenow`, no second
  accessible name, `aria-disabled` without `disabled`), because the failure
  modes all render identically.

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
`rac/page-bar.tsx` is its specification.

- **Three slots.** Left: back to the page above (from `trail`), the word
  Cancel on a form (`cancel`), or the main menu on a top-level page (no
  `trail`). Centre: `title` over the tree menu (`trail`, `related`, and the
  top-level places). Right: `commit` on a form; else `status`, `add` (+) and
  `actions` (⋯).
- **A form** is `FormPage` in `rac/form-page.tsx`, which renders the kit
  `Form`, the `Page` and the bar together, because the commit button is in
  the bar and so the form has to wrap it. It draws the commit again at the
  foot, and `danger` last in its own card. A page that leaves its own way
  (through a draft's editor) passes `leaveTo` as a function. The form element
  is `display: contents`, so the bar still sticks to the page. Where Enter in
  some other field of the page would then submit (the route page's place
  search), give the `Form` only the bar and the error banner.
  `FormErrorBanner` is the first thing in the column.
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
  still links in the markup, in two visually hidden `<nav>`s. A row the page
  has as a link of its own (at its foot, or marked `onPage`) is not in there
  twice. Do not rely on
  the menus for anything a crawler or a reader without JavaScript needs.
- **Widths.** The bar is as wide as the column under it.
- **Sticky offsets.** The bar is 60px and the safe-area inset; with a `below`
  layer about 120px. A `scroll-mt-*` under it must be at least that.
- **Measuring in Playwright.** A full-page screenshot under a device
  descriptor turns `(pointer: coarse)` off for that page. Measure first.

`e2e/page-bar.spec.ts` holds the bar's own rules on a desktop and a phone.

## Conventions

- Style with the app's tokens, and use RAC's **data attributes** for states
  (`data-hovered:`, `data-pressed:`, `data-focus-visible:`, `data-selected:`,
  `data-entering:`/`data-exiting:` for overlay animation), not CSS
  pseudo-classes, so mouse, touch and keyboard behave the same.
- Kit components take plain `className` strings (they wrap RAC's
  className-render-prop API).
- Buttons use `onPress`, fields `isDisabled`/`isRequired`, dialogs
  `isOpen`/`onOpenChange` on `Modal`. A `<Button slot="close">` anywhere in a
  Dialog closes it.
- A kit component's own props follow RAC's names: `isDisabled` (also on a
  page-bar action), `aria-label` for a name with no visible label, and
  `description` for the muted line under a label.
- **One focus ring**: the `focus-ring` utility in `react/globals.css`, behind
  the variant that shows it (`data-focus-visible:focus-ring`,
  `focus-within:focus-ring`). Do not write a ring width and colour of your own.
- Non-SPA URLs (`/analysis.html`, `/replay`, API download links) must be plain
  `<a className={buttonVariants(...)}>`: RAC Links inside RacRouterProvider
  client-route every relative href (links with `download` or `target=_blank`
  are exempt).
- **Picking a "choose one of these" control.** The rule is the interaction
  guide's (5.6): a value in a form the user will Save is a list in flow, and a
  control that chooses what to look at stays a popover select. In a form:
  `ChoiceList` (one of N), `CheckList` (any of N) or `SearchableChoiceList`
  (one of N, collapsed to a row, with a search box past `searchThreshold`) in
  `rac/choice-list.tsx`, and `SwitchList` in `rac/switch.tsx` for booleans.
  For a view or filter control: `Select`/`SimpleSelect` (`rac/select.tsx`
  names the surviving call sites). `rac/checkbox.tsx` and
  `rac/radio-group.tsx` remain the compact forms for a small dialog.
- **An editor is a page, never a sheet or a centred modal** (interaction guide
  2.1). Build one from `components/SettingsPage` + `rac/form-page` +
  `rac/nav-list`, guarded by `lib/use-unsaved-changes-guard`. Create flows are
  pages too (`/comp/new`, `/comp/:id/task/new`).
- **44px on a coarse pointer** (interaction guide 3.9). A control below 44px
  on a phone gets there through a `pointer-coarse:` size utility or, where
  growing it would re-flow its neighbours, the `touch-target` utility in
  `react/globals.css`, which widens the hit area without painting anything.
  `rac/nav-list.tsx` rows are the precedent.
- **The app runs edge to edge** (`viewport-fit=cover`, issue #642), so any kit
  surface that touches a viewport edge keeps its CONTENT clear of the notch
  and the home indicator while its background stays full-bleed. The
  `pt-safe` / `pb-safe` / `p-safe` / `px-gutter-safe` / `px-page-safe` /
  `pb-gutter-safe` utilities in `react/globals.css` are the vocabulary.
  `env()` is 0px everywhere else, so none of it costs the desktop anything.

## Hard-won gotchas (read before touching RAC code)

Code comments cite these by number. Retired ones keep their number.

1. **NumberField snaps values to `minValue + k·step`.** `minValue={1}
   step={100}` displayed stored 1000/5000/400 as 1001/5001/401. Keep
   `step={1}` (or align minValue to the step grid) whenever stored values are
   arbitrary. Use `formatOptions={{ useGrouping: false }}` for machine-ish
   numbers. Home/End in a NumberField set min/max (standard ARIA spinbutton
   behaviour).
2. **Table is a navigation/selection grid, not an edit grid.** Cells attach a
   **capture-phase** keydown handler (`useGridCell`) that takes the arrow keys
   for cell navigation; bubble-phase `stopPropagation` on an inner input can
   never win, so carets cannot move in inline editors. No table in the app
   holds a live input today (`CellEditZone`, which suspended cell navigation
   while focus was in an editor, was deleted unused on 2026-11-25). If a table
   needs one again: Table has taken `keyboardNavigationBehavior="tab"` since
   RAC 1.20, as GridList does, and Tree since 1.19 (`rac/tree.tsx` sets it).
   It is untried on a Table here, so drive it before you rely on it. On a
   GridList the prop typechecks (it is on `AriaGridListProps`) though
   `GridList.d.ts` does not spell it out; it defaults to `'arrow'`, and
   `layout="grid"` forces `'tab'`. Spectrum 2's answer (`EditableCell` in
   @react-spectrum/s2) is a popover editor with no live inputs in the grid;
   RAC has no equivalent yet.
3. **RAC collections cache each item's render by object identity.** Row props
   derived from *outside* the item (a row number from the index, legs computed
   from the whole route) go stale on reorder or when another row's edit shifts
   them. Fix: `dependencies={[...]}` on TableBody/ListBox/Menu/GridList (the
   documented cache-invalidation prop on every collection component).
4. **Drag-and-drop:** the `slot="drag"` button is `pointer-events: none` BY
   DESIGN. Mouse and touch drag the row itself (`tr[draggable]`); the button
   is the keyboard/AT path. The default DropIndicator is invisible: pass
   `renderDropIndicator` with `data-drop-target:outline-*` classes. **Row
   dragging is native HTML5 drag, which does not start on touch without a
   long-press**, so it is unusable on a phone. For touch-first reorder use
   explicit up/down buttons, as the route editor's **Reorder mode** does
   (#661): the buttons exist only while the mode is on, so a list at rest
   keeps clean rows. Nothing in the app uses the drag hooks.
5. **Grid focus management redirects programmatic `.focus()`** to the cell's
   cached child. Playwright must navigate like a user (click a cell, then
   arrow keys), not `.focus()` + key events.
6. **Dialog defaults differ from Base UI:** RAC has no built-in ✕ and is not
   outside-click dismissable by default. The kit's Modal/Dialog add both;
   `role="alertdialog"` opts out (decisions get explicit buttons only).
7. **Table Column `width`/`minWidth` props** need a ResizableTableContainer;
   use className widths in a plain Table.
8. `spellCheck` is a **string** (`"false"`) in RAC types.
9. **Commit an inline editor on blur or Enter** (local draft state, Escape
   reverts), so expensive derived recompute runs per edit, not per keystroke.
   This is the RAC analogue of Tabulator's `cellEdited`. No inline cell editor
   exists today; the route editor's rows open a page.
10. **SSR:** all kit components hydrate clean (`test:e2e:ssr` green). RAC
    Table renders native `<table>` markup. Keep the SSR rules
    ([ssr.md](ssr.md): no window at module scope, deterministic dates,
    identical trees); heavy admin-only code (the map) stays behind `lazy()`.
11. **RAC's `Breadcrumbs` hard-codes the LAST `Breadcrumb` as the current
    page** (`node.nextKey == null`): it disables that item's `Link` and sets
    `aria-current="page"`, per the WAI-ARIA breadcrumb pattern. Pass the
    current page as the last item; a trail that ends on a parent link gets
    that link disabled (the original task-page bug). RAC's `Breadcrumbs`
    renders a bare `<ol>`, so wrap it in `<nav aria-label="Breadcrumb">`. The
    app no longer uses the collection: `rac/breadcrumbs.tsx` went with #863,
    and the page bar renders the trail as the tree in its title menu and as a
    visually hidden `<nav aria-label="Breadcrumb">` of plain links. The gotcha
    holds if the collection is used again.

12. **Type-to-filter lists belong in a `ComboBox`, and a fully-controlled one
    makes you own the resets.** RAC's `Autocomplete` is built for *inline*
    filtering inside an already-floating surface (a searchable menu, a
    command palette): it renders no popover, so a list under it is in normal
    flow. Two consequences bit the route editor's waypoint picker:
    - **In flow, inside a `flex flex-col` dialog body, it collapsed to ~6px on
      a phone.** `overflow-y-auto` sets an element's automatic minimum size to
      0, so it was the one flex item that could absorb the overflow. A
      floating popover is out of flow and cannot be clipped by the dialog's
      scroll container.
    - **A `searchbox` next to a detached `listbox` is not the ARIA combobox
      pattern**: no `role="combobox"`, no `aria-expanded`/`aria-controls`.
      `rac/combo-box.tsx` gets these for free.

    When you control **both** `selectedKey` and `inputValue`, react-stately
    hands syncing back to you (`useComboBoxState`: *"it's the user's
    responsibility to update inputValue in onSelectionChange"*). It calls
    `onSelectionChange(null)` on the Esc/blur revert: **if you ignore the null
    case, Esc silently does nothing and the popover can never be dismissed.**
    Pin `selectedKey={null}` when picking should copy values elsewhere rather
    than leave the field holding a selection (it also lets the same item be
    re-picked). Map the empty query to an *empty* list so the popover stays
    shut at rest: if an empty query lists everything, Esc's revert reopens it
    at once. Gate `allowsEmptyCollection` on having a query so "No matches"
    still shows while searching. **All of this assumes the items are a local
    array already in hand. For a remote collection all three pieces of advice
    are wrong: see gotcha #21.**

    **Don't put a toggle or clear button in the field.** react-aria's
    `ariaHideOutside` aria-hides everything except the input and the popover
    while the list is open, RAC's *own* trigger button included, so any
    button there is invisible to AT exactly when it is on screen. Esc
    dismisses; blur and picking both clear.

    **Testing:** the same `ariaHideOutside` makes Playwright *role* locators
    fail for the rest of the dialog while the list is open (CSS locators still
    work; role locators respect `aria-hidden`). Measure boxes only after the
    `zoom-in-95` entrance animation settles, or everything reads ~5% small.
    Don't blur by clicking the field below: the popover covers it, so the
    click selects an option instead.

13. **Playwright can't `.click()` a RAC Checkbox by role.** RAC visually hides
    the real `<input type=checkbox>` (1px, clipped) inside the wrapping
    `<label>`, so `getByRole("checkbox").click()` fails actionability forever:
    the label "intercepts pointer events". Click the visible label text like a
    user (`getByText("Hidden?").click()`) and assert with
    `expect(getByRole("checkbox")).toBeChecked()`. Separately: a filter that
    narrows an already-visible list is a plain `SearchField` (gotcha #12's
    "use ComboBox" is about *picking one item* from floating suggestions). The
    kit SearchField skips its sr-only fallback label when you pass
    `aria-label`.

14. **Flex-centring an overlay clips the TOP of an oversized dialog.** With
    `items-center` on the scrollable overlay, a panel taller than the viewport
    overflows *above the scroll origin*; `scrollTop` cannot go negative, so
    the title and first fields are unreachable. `rac/dialog.tsx` puts no
    `items-center` on the overlay; the panel carries `my-auto` instead
    (cross-axis auto margins centre a panel that fits and collapse to 0 on
    overflow, so the whole panel scrolls). Don't re-add `items-center`, and
    don't give a tall dialog its own `max-h`/`overflow-y-auto` unless you want
    an inner scroll region.

15. **RAC Table sorting always starts a new column ascending: override it in
    `onSortChange` when scores should read best-first.** With a controlled
    `sortDescriptor`, clicking an unsorted column always yields
    `direction: "ascending"`. CompScoresSection's SortableTable keeps a
    per-column first-click direction by replacing the descriptor when the
    column *changes* (on the same column RAC's toggle is already right). RAC
    Columns also filter non-ARIA DOM attributes, so a `title` tooltip must go
    on a span *inside* the Column, and every sortable or interactive Column
    still needs exactly one `isRowHeader` column beside it.

16. *(Historical: there has been no Tabulator in the app since 2026-11-01.)*
    **Inline Tabulator on a page — the waypoints pattern.** React state was
    the source of truth and the grid mirrored into it: `cellEdited`/
    `rowDeleted` → `setRows(table.getData()...)`, so the map, dirty check and
    save all read state, and external changes (file upload, add dialog) went
    into the grid through `tableRef` (`setData`/`addRow`) beside the `setRows`
    call. `initialColumns`/`initialData` were thunks called once at build, so
    inline props could not tear the grid down per keystroke, and the wrapper
    cloned the rows, because Tabulator edits row objects in place. Cell
    formatters built DOM nodes and assigned `textContent`: a string return is
    innerHTML, and the values came from user-supplied files.
    `columnDefaults: { headerSort: false }` unless you want sorting (saved row
    order against a sorted view is a trap). For SSR the admin variant
    rendered an empty container and built the grid client-side; the
    anonymous/crawler variant stayed a real RAC `<table>`, so the page kept
    its SSR content (the `ssr.spec.ts` waypoints test asserts a waypoint code
    in the raw HTML).

17. **`isPending` does NOT set `data-disabled`: style `data-pending`
    separately.** RAC reports `isDisabled: props.isDisabled || isPending` to
    the *render props* but writes the DOM attribute from `props.isDisabled`
    alone, so the kit's `data-disabled:opacity-50` never fires on a pending
    button. `rac/button.tsx` carries its own `data-pending:opacity-70` for
    that reason. Don't "fix" it by passing `isDisabled` as well: that takes
    the button out of the tab order, which is what `isPending` exists to
    avoid. RAC already neutralises press and hover, so only the visuals are
    yours. `isPending` renders `aria-disabled="true"` with **no** `disabled`
    attribute, so a test that reads the `disabled` property sees an enabled
    button. Assert `aria-disabled` and that the press handler never fired (as
    `rac/progress.test.ts` does).

18. **A server-rejected value must be cleared on change, or the form can
    never be submitted again.** This applies to a field outside the kit
    `Form`, which sets `validationBehavior="aria"` for every field in it.
    Elsewhere RAC's default `validationBehavior` is `"native"`, so `isInvalid` on a TextField is not merely an ARIA state:
    RAC calls `setCustomValidity()` on the real input. The browser then blocks
    `submit` outright, and the `onSubmit` handler, where you would normally
    clear the error, never runs. Onboarding hit this: enter a taken username,
    get "Username is already taken", type a free one, and Continue silently
    does nothing, forever. Clear the server error in the field's `onChange`:

    ```tsx
    onChange={(value) => { setUsernameValue(value); setUsernameError(null); }}
    isInvalid={usernameError !== null}
    errorMessage={usernameError ?? undefined}
    ```

    Typecheck, unit tests and a first click-through cannot see it: drive the
    retry path. (`validationBehavior="aria"` avoids the trap but also drops
    native `required` enforcement, so only use it on a field with no native
    constraints.)

19. **RAC's `Button` has no `title` prop.** That is the library refusing the
    attribute: a `title` hint is invisible to keyboard users, unreliable for
    screen readers and unreachable on touch. TypeScript catches every one.
    Wrap the button in a `TooltipTrigger` from `rac/tooltip.tsx`:

    ```tsx
    <TooltipTrigger>
      <Button variant="outline" size="sm" onPress={…}>Download</Button>
      <Tooltip>Download IGC</Tooltip>
    </TooltipTrigger>
    ```

    Only for a *supplementary* hint on a control that already has a visible
    label. If the hint is the control's only name, it belongs in the
    accessible name (`aria-label`); if it is prose, use `rac/popover`.

20. **An external URL in a RAC `href` is mangled by the router bridge.**
    `RacRouterProvider` hands RAC react-router's `useHref`, and RAC writes
    whatever comes back into the anchor, so `useHref("https://sheets.new")`
    resolved against the current path and rendered
    `/comp/<comp>/scores/https:/sheets.new`: a 404 nobody sees until they
    click. `rac/router.tsx` now passes anything with a scheme (`https:`,
    `mailto:`, `tel:`) or a protocol-relative `//` straight through, on both
    the `useHref` and `navigate` sides, so a RAC `Link` / `LinkButton` /
    `MenuItem` may hold an external href. If a route has swallowed a URL, this
    is why. Plain `<a>` elements were never affected.

21. **An ASYNC ComboBox inverts gotcha #12's advice, because RAC decides
    everything from the collection it can see *at that instant*, and for a
    remote list that is empty.** Found building `comp/PlaceSearchField.tsx`
    (Mapbox place search). The three rules that change:
    - **`allowsEmptyCollection` cannot be gated on having a query.**
      `useComboBoxState.open()` refuses to open a menu whose collection is
      empty unless the flag is set, and it runs *inside the keystroke*, when
      the request has not returned and the gate still reads the PREVIOUS
      query. The open is swallowed and the results land with nowhere to go.
      Leave it on, and let `renderEmptyState` carry the states a local list
      never has: below the minimum query length, in flight, and **failed** (a
      search that 500s must not read as "no matches").
    - **Pinning `selectedKey={null}` leaves the popover open over a map that
      has already moved.** It closes on selection only when the display value
      changes, so with nothing committed there is nothing to close on. Control
      `selectedKey` for real, and drop it back to null when the user next
      edits the field, which also lets the same item be re-picked.
    - **Even then it stays open when the picked label equals what was typed**
      (search "Corryong", pick "Corryong": the display value never changed).
      Emptying the collection on the settled render is the deterministic
      close: RAC shuts a menu whose collection went empty *and* whose
      `allowsEmptyCollection` is off, so turn both off together for that one
      render. Writing the fuller label back (`"Corryong, Victoria,
      Australia"`) is worth doing anyway: six places are called Manilla.

    Debounce (300 ms) plus an `AbortController` per keystroke; ignore
    `AbortError` in the catch, or your own cancellation renders as an error.
    Do not retry a failed search: the next keystroke is already a fresh
    request, and each one is billed.

22. **RAC popover positioning is only correct against a `position: static`
    body: never reposition the popover, and never position the body.** RAC
    portals popovers to `<body>` with an inline `position: absolute` whose
    numbers assume the initial containing block: `top` is in document
    coordinates, and a popover that flips UPWARDS (trigger low on screen)
    gets a `bottom` computed against the *viewport-sized* ICB. Any other
    containing block breaks one case or the other, and both failures shipped:
    - `body { position: relative }` (a Base UI requirement that outlived the
      Base UI kit) displaced every upward-flipped popover by
      `scrollHeight - innerHeight`. Found by the CIVL ranking picker, low in a
      tall dialog on the 64-pilot roster page.
    - The `fixed!` class that patched over it anchored popovers to the
      viewport, which broke `top`: every downward popover opened `scrollY` px
      below the viewport once the page was scrolled. Found by the
      manual-flight dialog's turnpoint select, ~2,500 px down the task page.

    Both look the same: the control "does nothing", yet
    `aria-expanded="true"` and every option is in the DOM. **Diagnose by
    rect, not by eye**: the popover is open, off-screen. The fix is to leave
    both ends alone: body stays static (globals.css says why), and
    `popoverClass` (`rac/select.tsx`, reused by ComboBox/Menu/Popover), the
    date picker's calendar and the Tooltip carry no `position` class.

    Neither control that found this exists any more (the CIVL picker became a
    sentence and a button; the manual-flight form is a routed page with a
    `ChoiceList` since #637/#638). The rule is not about dialogs. It is about
    where RAC puts a body-portalled popover on a scrolled document, and every
    surviving popover is subject to it.

    Coverage: `e2e/popover-position.spec.ts` drives the manage table's
    per-row pilot-status select, at the same page and scroll depth as the
    manual-flight case, and asserts the open listbox lands inside the
    viewport. Asserting visibility would pass either bug: Playwright's
    visibility check does not require the element to be on-screen.

23. **A Menu is named by its TRIGGER, and a MenuItem cannot carry
    `aria-current`.** Both found building the priority+overflow nav (issue
    #639, deleted with #863); the page bar's menus obey the same two limits.
    - `MenuTrigger` wires `aria-labelledby` from the button onto the menu, and
      `aria-labelledby` beats `aria-label`, so an `aria-label` on the Menu is
      inert. The comp page's two "More" menus were both named "More". Name
      the **trigger** instead (`aria-label="More sections"`), keeping the
      visible word inside it (WCAG 2.5.3, label in name); the menu inherits
      it.
    - RAC runs an item's props through `filterDOMProps`, which passes
      `data-*` and the four labelling `aria-*` and drops everything else,
      `aria-current` included. Marking the current page in a menu takes
      `data-current` for the ink plus a visually hidden phrase for AT. A
      hand-written `role="menuitem"` anchor (SiteHeader.astro) keeps the real
      attribute, so the two implementations differ here on purpose.

24. **Retired with #817:** a dialog opened from inside a full-screen sheet
    opened behind it (the sheet's overlay was `z-[100]`, `Modal`'s `z-50`).
    There are no sheets now, and `Modal`'s `elevated` knob went with them.

25. **Retired with #817:** a safe-area utility inside a full-screen sheet
    counted the inset twice. On a page, the edge-to-edge convention above is
    the whole story.

26. **`variant="rows"` already lays a GridList row out.** `navRowClass` is
    `flex min-h-11 w-full items-center gap-3 px-4 py-2.5 …`, so a row
    restating `className="flex items-center gap-3"` adds nothing, and two
    lists doing so made three different row bodies look like one shape. Put
    `RowContent` inside the item instead; it owns the `min-w-0 flex-1` middle
    block, the truncating detail line and the chevron.

27. **Nothing pushes a history entry to catch Back: Back is the browser's**
    (interaction guide 2.2). Until #817 `lib/use-back-dismiss.ts` pushed an
    entry for every open sheet, dialog and dirty form; keeping those entries
    straight took a stack, a queue and dead-entry handling, and its e2e were
    the flaky ones in CI. A dialog holds no entry: Back navigates, and the
    dialog closes with the page it was over (`rac/dialog.tsx`'s
    `CloseOnNavigation`, which matters for the app-wide confirm). Navigate
    through the router, never with `history.pushState`/`back`/`go` by hand:
    `src/react/no-overlays.test.ts` fails if you do.

28. **A checkbox item in a Menu is a one-item `MenuSection`, not a `MenuItem`
    whose `onAction` toggles state.** `selectionMode` is a prop on
    `MenuSection` as well as on `Menu`, so a menu can hold a checkable option
    ABOVE plain action items without making the actions selectable. The
    waypoints page's "Swap code & name" (`comp/WaypointDeviceExport.tsx`) is
    one: the section gives it `role="menuitemcheckbox"` and `aria-checked`,
    which an `onAction` item cannot have. It needs two things from you:
    - **`shouldCloseOnSelect={false}`**, or picking the option dismisses the
      menu you were about to choose a format from. Kept open, the items below
      re-render, which matters: on a touch device each format item is a real
      `href` to the hosted file, and the swap state is in that URL.
    - **The tick is yours to draw.** The kit's `MenuItem` styles a row and
      nothing more, so render the item's children as a function and key an
      icon off `isSelected` (`opacity-0` when off, so the label does not shift
      as it toggles). Give the item a `textValue` too: the visible label can be
      the short one while AT hears the whole sentence, and WCAG 2.5.3 holds as
      long as the visible words are inside it.
29. **A DatePicker's calendar is given `autoFocus`, which a calendar in the
    page must turn off.** `useDatePicker` hands its `Calendar` `autoFocus:
    true` through `CalendarContext`, so the selected day takes focus as the
    dropdown opens. A calendar rendered straight into the page inherits it,
    and its selected day can then take focus while someone types in another
    field: on the task settings page, "1530" typed into the stop time lost the
    "0" to the calendar and saved 15:03. `CalendarBody inPage` in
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

- **`bun run test` runs none of this guide's own tests.** The root `test`
  script runs `bun test` over a fixed list of directories that does not
  include `web/frontend`, so `src/react/one-kit.test.ts`,
  `rac/progress.test.ts` and `rac/router.test.ts` are skipped. They run under
  the frontend's own `vitest run`, reached by `bun run test:all` (through
  `test:workspaces`) or `bun run test:frontend`. Run one of those for RAC
  work, or the kit guard passes by never executing.
- **`waitUntil: "networkidle"` never settles on a page with a freshness
  poller** (task analysis, and any scores surface showing a stale banner):
  `ScoreFreshness` keeps a conditional request in flight on purpose. Wait on
  the DOM (`waitUntil: "domcontentloaded"` + a role locator) instead.
- The SSR suite's `discover()` takes the **first non-test comp**, so a comp
  left by another e2e run (e.g. "API Doc Comp …") breaks it with "Sample comp
  has no scored pilots". Delete the row from the local D1 `comp` table, or
  reseed.
- **Driving admin UI headless:** start `bun run dev`, seed (`bun run seed`),
  then in Playwright go to an SPA page and dev-login as the super-admin
  **tushar.pokle@gmail.com** with
  `fetch('/api/auth/dev-login', {method:'POST', body: JSON.stringify({name, email}), credentials:'include'})`
  from `page.evaluate`, then navigate to the page under test. Drive by role,
  and scope selectors (`getByRole("dialog")`,
  `getByRole("grid", { name: "Turnpoints" })`): several listboxes or dialogs
  can coexist. FileTrigger renders a hidden `input[accept=…]`, still
  driveable with `setInputFiles`.
- `bun run kill-dev` clears stale servers (port-in-use crashes on dev start).

## Route editor: how it works now (2026-08, rev. #661)

The route editor is **`comp/RouteEditor.tsx`**, a routed page
(`/comp/:c/task/:t/route`). Since #661 a whole route can be set without typing
the quick-task syntax. Since #812 (2026-11) its sheets and dialogs are pages
(interaction guide 2.1): one turnpoint at `/route/:n`
(`pages/TaskRouteTurnpointPage.tsx`), Quick entry at `/route/quick`
(`pages/TaskRouteQuickPage.tsx`), and Load from XContest and Add waypoint at
`/route/xcontest` and `/route/add-waypoint`. All of them edit one stored draft
of the route (`comp/route-draft.ts`, `comp/use-route-editor.ts`,
[drafts.md](drafts.md)).

- **`comp/TurnpointList.tsx`, the editable turnpoint list.** A RAC `GridList`
  with **`variant="rows"`**, which paints it as `rac/nav-list.tsx` rows (the
  two share `navRowClass`), so it reads as the settings lists' family while
  being a real collection. It cannot be a NavList: its rows hold buttons in
  Reorder mode, and a `<button>` inside NavList's `<a>` row is not legal HTML.
  Rows render from **`rows`**, not from the derived `XCTask`: `buildRoute`
  drops a row whose coordinates don't parse, so a list built from the derived
  task would hide the very turnpoint you need to tap to fix.
  `route-editor.ts`'s `rowProblem()` prints what a row still needs, off the
  same bounds `buildRoute` uses. `dependencies={[geometry, reordering,
  lastRow]}` (gotcha #3: roles, legs and positions are computed from outside
  the item).
- **One turnpoint, on its own page.** It carries **Delete** and has **no
  Cancel**: nothing here is saved, so Done and Back both keep the edits, and
  the route page's "Discard changes" (in ⋯) is what throws the draft away.
  Each change goes straight into the route's draft.
- **Reorder is a MODE.** A `Reorder` ToggleButton beside "Add turnpoint";
  while it is on, rows stop opening the turnpoint and carry **Move up / Move
  down** (a `moveRow`-style swap, disabled at the ends), the role column
  becomes the position number, and the leg distance stands down to make room
  on a phone. No drag-and-drop (gotcha #4). The mode owes three things:
  per-row accessible names that say the subject ("Move ELL up", not "Up"), a
  `role="status"` announcement ("ELL moved to 2 of 7"), and focus that follows
  the moved turnpoint rather than the position it left (`TurnpointList` finds
  the button by `data-move-row`/`data-move-dir` after the swap).
- **Quick entry: the syntax, behind a button.** `QuickTaskField` is not a
  live mirror of the route. The line is a LOSSY view: it names waypoints,
  radii, types and the start, and cannot say a turnpoint's coordinates,
  altitude or long name, so a mirror that pushed every pause in typing back
  into the route discarded exactly those. Applying is one press (**Done**, in
  the bar and under the line), and Cancel with the text changed asks first.
- **`comp/route-reconcile.ts`: applying the line RECONCILES, never
  rebuilds.** Walk the picks in order, claim the first unclaimed row with the
  same name, reuse it (id, coordinates, altitude, description) and overwrite
  only what the line said. Two rules, both unit-tested:
  - **The exact-name guard.** A token spelling a turnpoint the route already
    has is taken at its word and never fuzzy-matched (`quickTaskApply`'s
    `knownNames`); otherwise an imported XContest route, whose names match no
    competition waypoint, comes back as the nearest guesses.
  - **A radius nobody typed is not a claim.** `parseQuickTask` fills an
    unstated radius from `defaultRadius`, so applying it would silently resize
    a hand-set cylinder. `QuickTaskPick.radiusStated` carries the difference
    (a leading distance, "2k ell mitta", counts as stated), and
    `quickTaskText` omits the token for a `null` radius, so **Enter-to-tidy
    cannot invent one either**. For the same reason the field does not tidy
    **on blur**: rewriting the text as the reader reaches for the button
    changes what they are about to apply.

`comp/TurnpointsTable.tsx` is the READ-ONLY listing on the task page:
server-rendered, with the day's leg wind, and a deliberate FORK of the
editable list rather than a shared component with an `editable` prop. They
show the same facts in the same order and diverge only where editing needs
them to. **Both render a grid labelled "Turnpoints"** (the editor's says
"Turnpoints, reordering" in the mode), so scope every e2e query. Coverage:
`e2e/task-settings-pages.spec.ts`.

**`comp/RouteMap.tsx` carries a ComboBox that obeys the opposite rules to the
turnpoint's waypoint search.** `comp/PlaceSearchField.tsx` (#540) sits above
the map so you can find the valley before there is a waypoint to fit to. It
is remote (Mapbox place search), so gotcha #12's advice inverts: read
**gotcha #21** before touching it. Two pickers in one editor following
contradictory rules is not an inconsistency to tidy: local and async
collections each require their own.

## Route editor list view (BUILT — 2026-07-18) — SUPERSEDED

The first GridList route editor was a dialog, superseded in 2026-08 (above).
What it settled still applies to any card-shaped editable collection:

- A `GridList` with `keyboardNavigationBehavior="tab"` and
  `selectionMode="none"`: arrows move between cards, Tab reaches the focusable
  children (contrast the Table, gotcha #2). The list won on desktop too: no
  table and list in parallel, and its narrow column frees width for the map.
- **Reorder by up/down buttons, not drag-and-drop** (2026-07-23, gotcha #4).
  `moveRow(id, ±1)` swaps with the neighbour behind two kit `Button`s,
  disabled at the ends, and works on mouse, touch and keyboard alike, as
  XCTrack does. The route is set on a phone on the hill, where a press-drag
  did nothing.
- A turnpoint was edited as a **local draft** committed on Save, so adding was
  draft-first (Cancel added nothing), editing was atomic, and the route's
  `derived` memo did not re-run per keystroke. That also made the
  commit-on-blur pattern of gotcha #9 unnecessary.
- The waypoint picker was the kit **`ComboBox`**, floating over the fields
  below so the dialog's scroll container could not clip or squash it, and
  flipping above the field when the phone keyboard left no room. Filter at the
  call site (`useFilter().contains` over `code + name`, also each item's
  `textValue`), because RAC does not filter a controlled `items`; an empty
  query yields an empty list, so the popover stays shut at rest and Esc can
  close it (gotcha #12).
- A tap on the map (`mapbox-provider.ts` `onMapClick` → `MapPickDetails`)
  seeds a new competition waypoint with coordinates, terrain elevation, the
  nearest place label and a peak snap. The label comes from
  `queryRenderedFeatures`, so a code and name are filled only where the style
  renders a label; a rural tap gets coordinates and elevation only.

## Adding or changing UI (recipe)

1. Nothing to wrap: `RacRouterProvider` is mounted globally in
   `components/Shell.tsx`, and the global `ConfirmProvider` (`rac/confirm.tsx`,
   mounted in routes.tsx) makes `useConfirm()` the RAC alertdialog anywhere.
   Both are SSR-safe.
2. Reach for the kit piece, not the DOM element: Button (`onPress`,
   `isDisabled`, `isPending`), Modal/Dialog, TextField (self-labelling, no
   `useId` plumbing), Select/SimpleSelect, CheckboxGroup, RadioGroup,
   FileTrigger for file inputs, and TooltipTrigger instead of `title=`
   (gotcha #19).
3. Tables: a read-only one is Table/TableHeader/Column/Row/Cell. Give the
   Table an `aria-label`, one column `isRowHeader`, rows an `id`, and a
   `scrollLabel` if it can overflow. Row-click navigation is `onRowAction`
   plus a real AriaLink in the name cell, which keeps a crawlable anchor.
4. **There is no editable grid.** An editable collection is a `GridList` of
   rows, each opening a PAGE. `comp/PilotList.tsx` and `comp/WaypointList.tsx`
   are the worked examples.
5. Measurement or completion: `rac/meter` for a reading within a range,
   `rac/progress` for a task running to completion. Both files document the
   split.
6. Verify per the playbook; SSR pages must also pass `test:e2e:ssr`.

## Where the UI lives (2026-07-27, post-migration)

| Directory | What's in it |
|---|---|
| `src/react/rac/` | **The kit.** One component family per file. Includes `date-picker` (RAC under the hood, lazy-loaded so it stays out of the SSR bundle) and two behaviour-free static pieces, `badge` and `alert`. |
| `src/react/vendor/` | Thin wrappers over third-party widgets RAC doesn't provide: `input-otp` (the sign-in code field) and `sonner` (the toaster). Not a kit — don't grow it without a reason of that kind. |
| `src/react/comp/`, `pages/`, `analysis/`, `weather/` | Feature code. Uses the kit; owns no primitives. Local one-page helpers are fine; a panel is the kit's `Card`, not a hand-rolled surface. |
| `src/analysis/`, `src/replay/` | Vanilla TS entries — own styling, no React, deliberately outside all of this. |
| `web/frontend/static/` | The prerendered Astro content pages. No framework by design. |

`src/react/one-kit.test.ts` enforces the first rule of this table: no
`src/react/ui/` directory, and nothing importing from one.

## Reference

- RAC version in web/frontend: `^1.23.0` (a caret range, resolving to 1.23.0
  in `bun.lock` on 2026-12-11, not a hard pin). After an upgrade, re-run the
  drives: `dependencies` behaviour is the fragile seam.
- RAC 1.22 added a `Sheet` (a swipeable overlay). We do not use it: a screen
  is a page (interaction guide 2.1), and `no-overlays.test.ts` holds that.
- Docs: react-aria.adobe.com (RAC), react-spectrum.adobe.com (Spectrum 2: the
  same behaviour engine, Adobe-styled; its TableView `EditableCell` popover is
  a good model for tables edited only occasionally).
- History: the original conversion was on `explore/rac-task-detail`, then
  `explore/rac-route-editor-list` (the GridList route editor and ARIA-native
  breadcrumbs); merged in PRs #373, #374, #378 and #401 (the comp list).
