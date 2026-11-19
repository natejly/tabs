---
name: dashboard-apple-hig
description: Default canvas style. Apple HIG-inspired dashboards: content first, system fonts, hairline separators, one accent, tabular figures, light and dark. Use when building a canvas.
---

# Dashboard style: Apple HIG (default)

Use for any canvas unless the owner asked for another style. Principles: clarity (every element earns its place), deference (content leads, chrome recedes), depth only where it carries meaning (a sheet over a page, never decoration).

## Runtime facts
- A canvas is a sandboxed iframe: it cannot see the app's CSS. The only vars provided are `--bh-bg --bh-fg --bh-mute --bh-line --bh-accent --bh-soft`, and `prefers-color-scheme` follows the app theme. Base font is 14px system sans, body padding 16px.
- Inline style objects cannot do media queries. For your own tokens, render a `<style>` element with `:root{...}` plus a dark `@media` block, and reference `var(--x)` in inline styles.

## Tokens
Type (system stack `-apple-system, "SF Pro Text", system-ui, sans-serif`; use `"SF Pro Display"` first for sizes >= 20):
- Large title 28/34 weight 700, letter-spacing -0.01em. Once per canvas.
- Title 20/26 weight 600. Section headings.
- Headline 15/20 weight 600. Row titles, table headers.
- Body 14/20 weight 400. Default.
- Caption 12/16 weight 400, color muted. Units, sources, timestamps.
- Figures: `fontVariantNumeric: 'tabular-nums'`, right-aligned in columns. Key number 34/40 weight 600.

Spacing (4pt base, 8pt rhythm): 4, 8, 12, 16, 24, 32, 48. Page padding 16 (24 on wide). Between sections 32. Between a heading and its content 8-12. Row height 44 minimum when interactive, 32-36 for read-only rows.

Color roles (light / dark):
- background `#ffffff` / `#000000` or `#1c1c1e`; grouped surface `#f2f2f7` / `#2c2c2e`
- text `#1c1c1e` / `#f2f2f7`; muted `#6c6c70` / `#98989f` (>= 4.5:1 on its background)
- separator `rgba(60,60,67,.29)` / `rgba(84,84,88,.6)`, 1px (0.5px is fine on retina)
- one accent: `#0a60d6` light / `#4c9aff` dark. Links, selected state, the single primary series.
- status only: red `#c4271c`/`#ff6961`, green `#1f7a3d`/`#4cd27a`, orange `#a85d00`/`#ffb340`. Never decorative.
Radii: 10 for grouped containers, 6 for inputs/buttons, none on table rows. Shadows: none; depth comes from a surface-color step.

```tsx
const css = `:root{--bg:#fff;--grp:#f2f2f7;--fg:#1c1c1e;--mute:#6c6c70;--sep:rgba(60,60,67,.29);--acc:#0a60d6}
@media (prefers-color-scheme:dark){:root{--bg:#1c1c1e;--grp:#2c2c2e;--fg:#f2f2f7;--mute:#98989f;--sep:rgba(84,84,88,.6);--acc:#4c9aff}}`
const t = {
  page: { maxWidth: 880, margin: '0 auto', padding: 24, background: 'var(--bg)', color: 'var(--fg)' },
  large: { font: '700 28px/34px -apple-system, "SF Pro Display", system-ui', margin: 0 },
  head: { font: '600 15px/20px -apple-system, system-ui', margin: 0 },
  cap: { font: '400 12px/16px -apple-system, system-ui', color: 'var(--mute)' },
  num: { fontVariantNumeric: 'tabular-nums', textAlign: 'right' as const },
  row: { display: 'flex', justifyContent: 'space-between', padding: '10px 0', borderBottom: '1px solid var(--sep)' },
}
// render <style>{css}</style> first inside the root element
```

## Layout
- Left-aligned, single column up to ~880px; a 2-column grid only when both columns are comparable. Reading order: large title, the one answer (key number + caption with source and date), then supporting sections, then details.
- Grouped lists: label left, value right, hairline between rows, one grouped surface (`--grp`, radius 10) per group. Do not box every section; whitespace and separators do the grouping.
- Many records or comparisons: Table (right-align numbers). A trend over time: LineChart. A comparison of <= 12 categories: BarChart, sorted by value unless order is meaningful. Pie only for <= 4 parts of a whole; otherwise a bar.
- Charts: axis labels with units, start bars at zero, no 3D, single accent hue (grey the rest), label the last point or top bar directly instead of a legend. Kit charts use a fixed multi-color palette for multi-series; keep to one series or draw your own SVG with `var(--acc)`.
- Controls: >= 44px hit target, visible focus ring (2px accent), state not conveyed by color alone.

## Content
- Use only data you actually have from tools, files, or the owner. Never invent metrics, trends, deltas, or placeholder numbers. Missing data: show "No data for X yet" in caption style, in place.
- Titles state what is shown and its scope: "Open invoices, as of 24 Oct", not "Financial Insights".
- Every figure has a unit and, when derived, a source or date in caption text. One number format throughout (thousands separators, fixed decimals, same date format).
- No filler copy, no introductions, no explaining the dashboard to itself.

## Anti-slop checklist
- [ ] No gratuitous gradients, glows, or blurred blobs
- [ ] No emoji in headers, labels, or buttons
- [ ] No glassmorphism or frosted cards; no card inside a card
- [ ] No made-up metrics, no "+12%" deltas without a real source and baseline
- [ ] Not everything centered; text and numbers are left/right aligned deliberately
- [ ] No default indigo/violet/purple-blue palette; one accent from the tokens above
- [ ] No filler copy ("Welcome to your dashboard", "Here's an overview", "Insights at a glance")
- [ ] No decorative icon on every row
- [ ] No rainbow categorical colors where one hue plus grey works
- [ ] No drop shadows on everything (none by default)
- [ ] No oversized rounded-2xl / pill shapes on everything; radii 6-10
- [ ] No lorem ipsum or placeholder text or numbers
- [ ] Consistent number formatting and units everywhere
- [ ] Body text >= 4.5:1, large text and UI borders >= 3:1, in both themes

## Self-review before finishing
1. Re-read the whole TSX against the checklist above, line by line.
2. Fix every violation with canvas_edit (str_replace); do not recreate the canvas.
3. For each text/background pair compute the contrast ratio; raise any below 4.5:1 (3:1 for large text/UI).
4. Walk the dark-mode tokens: no hard-coded `#fff`/`#000` text or fills outside the token block.
5. Trace every number on screen to real data you hold; remove or label as missing anything you cannot trace.
6. Only then tell the owner it is done, in one sentence, with no recap of the design.
