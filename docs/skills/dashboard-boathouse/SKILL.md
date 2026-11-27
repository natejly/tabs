---
name: dashboard-boathouse
description: Match Boathouse canvas style: reuse the desktop app's own fonts, dark/light colors, radii, and 4px spacing so a canvas feels native. Use when the owner wants it to look like the app.
---

# Dashboard style: Match Boathouse

Use when the canvas should look like part of the app: same neutrals, same restrained accent, same radii and spacing. The app is flat, dense but calm, and dark-first; follow its own UI rules: no gradients or glow, no emoji ornament, no filler copy, no generated icons, one plain version per surface.

## Runtime facts
- Canvas is a sandboxed iframe. The app's CSS variables (`--surface`, `--text-2`, ...) do NOT exist inside it. Copy their values into your own `<style>` block (below). Only these exist natively: `--bh-bg --bh-fg --bh-mute --bh-line --bh-accent --bh-soft`, plus `prefers-color-scheme` following the app theme.
- Kit components (Section, Table, charts) are already roughly app-like (1px line, 8px radius, system font). Use them freely; their accent is `--bh-accent`.

## Tokens (values from the desktop styles.css)
Fonts: `-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', system-ui, sans-serif`; mono `ui-monospace, 'SF Mono', SFMono-Regular, Menlo, Consolas, monospace` for ids, paths, code.
Type scale (px/line): 13/18 small (secondary, table cells), 14/20 base, 15/22 emphasized, 18/26 heading, 22/30 page title. Weights 400, 500, 600. Figures `tabular-nums`.
Spacing: 4, 8, 12, 16, 20, 24, 32, 44. Page padding 16-24, gap between blocks 16-24, inside a panel 12-16.
Radii: 6 (controls), 8 (panels, tables), 12 (large panels), 999 only for tiny status dots/chips. Panels use a surface fill step, not a border plus shadow; no shadows.
Colors (dark, the app default / light):
- bg `#0e0f11` / `#ffffff`
- surface `#15171a` / `#f6f7f8`; surface-2 `#1c1e22` / `#eff0f2`; hover `#23262b` / `#e6e8eb`
- border `#25282d` / `#e3e5e8`; border-strong `#363a41` / `#c9cdd3`
- text `#ececee` / `#17181a`; text-2 `#b4b8bf` / `#45494f`; text-3 `#8d929b` / `#636873`
- accent `#8b9cff` / `#4a56d6`; accent-soft `rgba(139,156,255,.14)` / `rgba(74,86,214,.1)`
- ok `#4cc38a` / `#17794a`; warn `#e5a93d` / `#8f5f00`; bad `#f2706b` / `#c62a30`; info `#62a8ff` / `#0b62c4` (each with a 14%/10% alpha `-soft` fill for badges)
Use accent for selection, links, and the primary series. Status colors only for status. The app is blue-violet accented by design; do not add any further hues.

```tsx
const css = `:root{--bg:#0e0f11;--surface:#15171a;--s2:#1c1e22;--bd:#25282d;--tx:#ececee;--tx2:#b4b8bf;--tx3:#8d929b;--acc:#8b9cff;--ok:#4cc38a;--warn:#e5a93d;--bad:#f2706b}
@media (prefers-color-scheme:light){:root{--bg:#fff;--surface:#f6f7f8;--s2:#eff0f2;--bd:#e3e5e8;--tx:#17181a;--tx2:#45494f;--tx3:#636873;--acc:#4a56d6;--ok:#17794a;--warn:#8f5f00;--bad:#c62a30}}`
const t = {
  page: { background: 'var(--bg)', color: 'var(--tx)', padding: 20, font: '14px/20px -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif' },
  title: { fontSize: 22, lineHeight: '30px', fontWeight: 600, margin: '0 0 16px' },
  panel: { background: 'var(--surface)', borderRadius: 12, padding: 16 },
  label: { fontSize: 13, color: 'var(--tx3)' },
  num: { fontVariantNumeric: 'tabular-nums', textAlign: 'right' as const },
}
```

## Layout
- Column width like the app chat column (~760px) for reading canvases; full width for tables. Left-aligned. Page title, then the one key fact, then panels in a single column or an auto-fit grid (`repeat(auto-fit,minmax(240px,1fr))`, gap 12-16).
- Panels: one level only (surface on bg). Inside a panel use rows separated by 1px `--bd`, not nested boxes. Collapsible detail uses the kit Section.
- Status: small dot (8px) plus the word, in ok/warn/bad. Chips: height 26, radius 999, 1px border, 13px text, only for filters or tags that exist in the data.
- Table for records, BarChart for category comparison, LineChart for time series, one accent series with the rest in `--tx3`. Axis labels with units, direct labels, no 3D, no pie over 4 slices.
- Match app tone: terse, plain sentences, no ceremony; use the app's rowing vocabulary only where the app already uses it for that concept.

## Content
- Real data only. Never invent metrics, trends, percentages, or sample rows. Missing data: a plain "No data yet" in `--tx3` at the spot where it would appear.
- Titles say what is shown. No taglines, no intros, no empty-state essays.
- One number format, units everywhere, absolute dates when older than a week.

## Anti-slop checklist
- [ ] No gradients, glow, or colored shadows
- [ ] No emoji in headers, labels, or status
- [ ] No glassmorphism or frosted panels; no card-in-card (panels are one level)
- [ ] No fake metrics or "+12%" deltas without a real source and base value
- [ ] Not everything centered; left-aligned reading order
- [ ] No new hues beyond the app palette; no default indigo-violet gradient look (the single accent is flat)
- [ ] No filler copy ("Welcome to your dashboard", "Here's an overview", "Insights at a glance")
- [ ] No decorative or generated icons on rows
- [ ] No rainbow categorical colors where accent plus grey works
- [ ] No drop shadows; surface steps only
- [ ] No oversized rounded-2xl or pill shapes (radii 6-12)
- [ ] No lorem ipsum or placeholder numbers
- [ ] Consistent number formatting and units
- [ ] Both themes work; text contrast >= 4.5:1 (use `--tx3` only for 13px+ secondary text on `--bg`/`--surface`)

## Self-review before finishing
1. Re-read the TSX against every checklist line.
2. Fix each violation with canvas_edit str_replace; do not recreate.
3. Check contrast for each text/background pair in both themes (tx3 on surface-2 is the usual failure); fix below 4.5:1.
4. Check dark and light: no hard-coded colors outside the token block.
5. Confirm every number traces to real data you hold.
6. Only then tell the owner it is done, one sentence, no recap of the design.
