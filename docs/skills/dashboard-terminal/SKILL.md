---
name: dashboard-terminal
description: Data-dense terminal canvas style: monospace, compact aligned rows, color only as signal, no decoration. For logs, ops status, tickets, finances, anything scanned fast.
---

# Dashboard style: Data-dense / Terminal

Use when the owner will scan many rows quickly: job and server status, ticket queues, ledgers, logs, comparisons. Density and alignment beat breathing room. If a thing has no signal value it is deleted, not styled.

## Runtime facts
- Canvas is a sandboxed iframe; app CSS is invisible. Provided vars: `--bh-bg --bh-fg --bh-mute --bh-line --bh-accent --bh-soft`; `prefers-color-scheme` follows the app. Kit Table is acceptable here (sortable, tabular numbers) but override nothing inline; for full control write a plain `<table>`.
- Inline styles cannot do media queries; inject a `<style>` with `:root` vars and a dark `@media` block. Put `font-family` on the root once.

## Tokens
- Font: `ui-monospace, "SF Mono", Menlo, Consolas, monospace` everywhere, including headings. Size 12.5px/18px body (13px max), weight 400; emphasis = weight 600 or full-contrast color, never size jumps beyond: title 15/20 weight 600, key figure 24/28 weight 600.
- Columns: left-align text, right-align numbers, fixed width via `ch` (`width: '12ch'`). Pad with real spacing, not spaces. `fontVariantNumeric: 'tabular-nums'`, `whiteSpace: 'nowrap'` on data cells, `textOverflow: 'ellipsis'` with a `title` attribute on long text.
- Spacing (4pt): cell padding 2px 8px (row ~22px), section gap 16, page padding 12. No hit-target inflation: this is a dense reader; if rows are clickable, hover = `--soft` background.
- Color is signal, not decoration. Neutrals: bg `#ffffff` / `#0c0c0c`, fg `#1a1a1a` / `#d8d8d8`, muted `#5f6368` / `#8a8f98`, line `#d4d4d4` / `#2a2a2a`, hover `#f0f0f0` / `#1a1a1a`. Signal: error `#b3261e` / `#ff7b72`, ok `#1b7a3a` / `#56d364`, warn `#8a5a00` / `#e3b341`, focus/selected `#0a5fd6` / `#58a6ff`. Everything else is neutral. Status is also a text token (`ERR`, `OK`, `WARN`) so it survives without color.
- Radii 0 (2 max for inputs). No shadows. Borders: 1px bottom line per row or none (use zebra `--soft` OR lines, not both). Header row: muted, uppercase optional, sticky top.

```tsx
const css = `:root{--bg:#fff;--fg:#1a1a1a;--mute:#5f6368;--line:#d4d4d4;--hov:#f0f0f0;--err:#b3261e;--ok:#1b7a3a;--warn:#8a5a00}
@media (prefers-color-scheme:dark){:root{--bg:#0c0c0c;--fg:#d8d8d8;--mute:#8a8f98;--line:#2a2a2a;--hov:#1a1a1a;--err:#ff7b72;--ok:#56d364;--warn:#e3b341}}`
const t = {
  page: { background: 'var(--bg)', color: 'var(--fg)', padding: 12, font: '12.5px/18px ui-monospace, "SF Mono", Menlo, Consolas, monospace' },
  th: { textAlign: 'left' as const, color: 'var(--mute)', fontWeight: 400, padding: '2px 8px', borderBottom: '1px solid var(--line)', position: 'sticky' as const, top: 0, background: 'var(--bg)' },
  td: { padding: '2px 8px', whiteSpace: 'nowrap' as const, borderBottom: '1px solid var(--line)' },
  num: { textAlign: 'right' as const, fontVariantNumeric: 'tabular-nums' },
}
```

## Layout
- Top line: a single status strip of facts in one row: `title  |  n rows  |  as of 2026-10-24 14:02  |  3 ERR 1 WARN`. The headline answer lives there, not in a hero.
- Then a summary row of 3-6 key figures as `label  value` pairs (label muted, value fg), then the main table. Full-width, no max-width container, no cards, no section boxes; sections are a muted label line plus a rule.
- Table is the default for everything. Make columns purposeful: id/name, status, key numeric columns, time. Sort by what the owner acts on (errors first, newest first). Units in header. Timestamps in one fixed format (ISO local, `YYYY-MM-DD HH:mm`).
- Charts: only for shape over time. Compact (height ~80-120), one hue (`var(--bh-accent)`), axis labels with units, label min/max/last directly, no legend for one series, no pie, no 3D. A text sparkline row beside a number often beats a chart.
- Keyboard feel: show hints only if they work; do not draw fake shortcut bars. Use `<kbd>`-less plain text.

## Content
- Only real rows and values you hold. Never invent entries, counts, rates, or trends; compute totals from the rows shown. If a column is unknown for a row print `-` and say in the status strip what is missing; if a source is empty print `0 rows` plainly.
- Titles are nouns: `Open PRs, repo/name`. No marketing, no friendly copy, no explanations of the table.
- Truncate with ellipsis, never wrap into ragged multi-line rows.

## Anti-slop checklist
- [ ] No gradients, glows, scanline or "hacker green on black" effects
- [ ] No emoji in headers, labels, or status cells (use ERR / OK / WARN text)
- [ ] No glassmorphism, no cards, no card-in-card
- [ ] No fake metrics or "+12%" deltas without both values and a source
- [ ] Not everything centered; text left, numbers right
- [ ] No default purple/indigo-blue palette; neutrals plus signal colors only
- [ ] No filler copy ("Welcome...", "Here's an overview", "Insights at a glance")
- [ ] No decorative icons on rows
- [ ] No rainbow categorical colors; color only when it means error/ok/warn/selected
- [ ] No drop shadows; radii 0-2
- [ ] No pill badges everywhere; status is plain text
- [ ] No lorem ipsum or placeholder rows/numbers
- [ ] Numbers aligned on the decimal, tabular, one format and unit per column
- [ ] Contrast >= 4.5:1 for all text in light and dark, muted text included

## Self-review before finishing
1. Re-read the TSX against every checklist line.
2. Fix each violation with canvas_edit str_replace; do not recreate.
3. Check contrast for each text/background pair, especially muted and signal colors on both backgrounds.
4. Check dark mode: no hard-coded colors outside the token block; zebra/hover still visible.
5. Confirm each number and row traces to real data; totals match the visible rows.
6. Only then tell the owner it is done, one sentence, no recap of the design.
