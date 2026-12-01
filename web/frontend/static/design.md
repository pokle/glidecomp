# Design: GlideComp content pages

The locked system for the prerendered pages in `web/frontend/static/` (`/`,
`/about`, `/assistant`, `/legal`, `/scoring` and its guides, the 404). Every
page shares it. Change it on purpose; this file is the rule. How the pages
*behave* (the bar, Back, focus, targets) is in
[docs/interaction-guide.md](../../../docs/interaction-guide.md), not here.

## System
- Genre: modern-minimal
- Shapes: Workbench (`/`), Long Document (the guides, `/legal`,
  `/assistant`), Index-First (`/scoring`, the 404), Letter (`/about`)
- Theme: brand, the app's own (`src/react/globals.css`), kept
- Axes: grey ground / grotesk / blue · posture: Restrained (the blue is the
  primary control, links and the focus ring, nothing else)

## Tokens
`src/styles/tokens.css` maps Hallmark's roles onto the app's tokens, so
dark mode follows the app's `.dark` block. Tailwind owns `--color-muted`,
`--color-accent`, `--text-*`, `--ease-*` and `--container-*`, so the roles
use names it does not:

```css
:root {
  --color-paper: var(--background);   --color-paper-2: var(--card);  --color-paper-3: var(--secondary);
  --color-ink: var(--foreground);     --color-ink-2: var(--muted-foreground);  --color-rule: var(--border);
  --color-signal: var(--primary);     --color-accent-ink: var(--primary-foreground);
  --color-signal-text: var(--link);   --color-focus: var(--ring);
  --color-plate: #ffffff;             /* the charts were captured on white */
  --font-display: var(--font-app);    --font-body: var(--font-app);  /* Atkinson Hyperlegible Next */
  --radius-card: 20px;  --radius-well: 14px;  --radius-pill: 999px;  --rule-hair: 1px;
}
```

Type is `--fs-display` (84px at 1440), `--fs-display-s`, `--fs-section`,
`--fs-title`, `--fs-lead`, `--fs-prose` (17px), `--fs-small`; space is the 4px
scale `--space-3xs` to `--space-4xl`; the column is `--site-max` 1152px, the
width of the app's wide page bar, inside `.site-wrap`.

## Surfaces
- Whitespace first, then a hairline (`--color-rule`), then a tinted well
  (`--color-paper-3`, no border), then a white card only for the homepage's
  captures. Never a card inside a card, never a border and a shadow together.
- No eyebrows, no tracked capitals, no middle-dot meta strings, no arrows
  glued to a link, no em or en dashes in copy.

## Controls
- Primary: `.btn .btn-primary`, the blue fill, white label, pill, 48px.
- Secondary: `.btn .btn-secondary`, outlined in ink at 28%, same pill and height.
- A link in text: `--color-signal-text`, always underlined.

## Documents
- `layouts/Doc.astro`: a title block, then one 720px reading column under the
  page bar. The contents sit in the left margin, held in view, from 88rem,
  and above the article below it.
- The article is `.prose-doc`: plain semantic HTML, no utility classes on
  prose. 17px ink at 1.7, a measure of 58ch (about 75 characters), `h2` sections 96px apart, a
  `.well` for a formula or a worked example, `.note` for a small aside,
  tables with horizontal rules only.

## Motion
- Character: still. The homepage's hero settles once (an 8 to 24px rise,
  under `html.js` only); everything else is simply there. Under reduced
  motion everything ends at once.

## Exports
`src/styles/tokens.css` in this project.
