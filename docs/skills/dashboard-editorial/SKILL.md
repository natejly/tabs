---
name: dashboard-editorial
description: Minimal editorial canvas style: typography-led, generous whitespace, serif headlines, narrow prose measure, newspaper-style number tables. For reports and briefings.
---

# Dashboard style: Minimal / Editorial

Use when the canvas is read more than operated: briefings, reports, reviews, weekly summaries. The page should feel like a well-set newspaper page: type does the work, color is nearly absent, numbers sit in tables like a financial page.

## Runtime facts
- Canvas is a sandboxed iframe; app CSS is not visible. Provided vars: `--bh-bg --bh-fg --bh-mute --bh-line --bh-accent --bh-soft`; `prefers-color-scheme` follows the app. Kit Table/Section carry their own look (soft header fill, 8px-radius boxed Section); prefer plain `<table>` and headings for this style, and use the kit Table only when you need sort.
- Inline styles cannot do media queries: inject a `<style>` with `:root` vars and a dark `@media` block.

## Tokens
Fonts (no web fonts, no network): headline `Georgia, "Iowan Old Style", "Times New Roman", serif`; text either the same serif at 17px or system sans 15px, pick one family per canvas for prose; figures and labels in system sans with tabular numerals.
- Headline 36/42 serif weight 700, letter-spacing -0.015em, max 2 lines.
- Deck (standfirst) 19/28 serif italic or regular, muted. One sentence stating the finding.
- Section head 13/16 sans, weight 600, uppercase, letter-spacing .08em, muted, with a 1px top rule.
- Prose 17/27 serif (or 15/24 sans); measure `maxWidth: '65ch'`.
- Table text 14/20 sans; figures `tabular-nums`, right-aligned; header 12/16 uppercase muted.
- Byline/source 12/16 sans muted.
Spacing: 8-based, but generous: page padding 48 top / 24 sides, section gap 56, paragraph gap 16, table row padding 8 0.
Color: paper `#fbfaf7` / `#161614`; ink `#1a1a18` / `#ecebe6`; muted `#66645c` / `#a29f94` (4.5:1+ on paper); rule `#1a1a18` for the heavy top rule, `#d8d5cb` / `#3a3934` for hairlines. Single accent `#8c2f1b` / `#e0805f`, used for at most one thing (the key figure or a link). Status color only as text in a table cell.
Radii: 0. Shadows: none. Borders: horizontal rules only, never boxes.

```tsx
const css = `:root{--paper:#fbfaf7;--ink:#1a1a18;--mute:#66645c;--rule:#d8d5cb;--acc:#8c2f1b}
@media (prefers-color-scheme:dark){:root{--paper:#161614;--ink:#ecebe6;--mute:#a29f94;--rule:#3a3934;--acc:#e0805f}}`
const serif = 'Georgia, "Iowan Old Style", "Times New Roman", serif'
const sans = '-apple-system, system-ui, sans-serif'
const t = {
  page: { maxWidth: 760, margin: '0 auto', padding: '48px 24px', background: 'var(--paper)', color: 'var(--ink)', fontFamily: serif },
  h1: { font: `700 36px/42px ${serif}`, letterSpacing: '-0.015em', margin: '0 0 12px' },
  deck: { font: `400 19px/28px ${serif}`, color: 'var(--mute)', margin: '0 0 40px' },
  label: { font: `600 12px/16px ${sans}`, textTransform: 'uppercase' as const, letterSpacing: '.08em', color: 'var(--mute)', borderTop: '1px solid var(--ink)', paddingTop: 8 },
  prose: { font: `400 17px/27px ${serif}`, maxWidth: '65ch' },
  num: { fontFamily: sans, fontVariantNumeric: 'tabular-nums', textAlign: 'right' as const },
}
```

## Layout
- One column, left-aligned, max 760px. Order: headline stating the finding, deck sentence, key figure(s) in large serif (40/44), then sections each opened by a ruled label.
- Prose paragraphs <= 65ch. Pull-numbers: a big figure with a 12px sans caption beneath giving unit, period, source.
- Tables are the main data device: header row between two rules (1px ink above, hairline below), no zebra, no vertical lines, numbers right-aligned with consistent decimals, units in the header not each cell, totals row after a rule with bold weight. Group rows with a spanning italic subhead.
- Charts: sparing. Use one LineChart or BarChart when shape matters more than values; accompany with a table or direct labels. Grayscale series with the accent on the one that matters. Axis labels with units, zero baseline for bars, no 3D, no pies. Small multiples beat one chart with many lines.
- Footnotes at the bottom for sources and definitions, 12px.

## Content
- Only real data you hold. Never invent figures, quotes, trends, or deltas; a change needs both values and the period shown. Missing: write "Not available" in the cell or a plain sentence under the section.
- Headline is a statement of fact ("Spend rose in 3 of 5 categories in October"), only if the data supports it; otherwise a neutral label of the contents.
- Write like an editor: short, concrete, past/present tense facts. No hype, no throat-clearing intro.

## Anti-slop checklist
- [ ] No gratuitous gradients or decorative background shapes
- [ ] No emoji in headers or labels
- [ ] No glassmorphism, frosted panels, or card-in-card; no boxes at all, only rules
- [ ] No made-up metrics or "+12%" deltas without a source, base value, and period
- [ ] Not everything centered; headline, prose, and labels are left-aligned
- [ ] No default purple/indigo-blue palette; ink on paper with at most one warm accent
- [ ] No filler copy ("Welcome...", "Here's an overview", "Insights at a glance")
- [ ] No decorative icons beside rows or headings
- [ ] No rainbow categorical colors; grey plus one accent
- [ ] No drop shadows; radii 0
- [ ] No pill or rounded-2xl shapes
- [ ] No lorem ipsum or placeholder text or numbers
- [ ] Consistent number formats, decimals, units, and date style
- [ ] Prose never wider than 65ch; body contrast >= 4.5:1 in light and dark

## Self-review before finishing
1. Re-read the TSX against every checklist line.
2. Fix each violation with canvas_edit str_replace, not by recreating.
3. Check contrast of each text/background pair (especially muted text on paper and the accent in both themes); fix below 4.5:1.
4. Confirm dark mode reads correctly: no hard-coded light colors outside the token block, rules still visible.
5. Confirm every figure and claim in the headline traces to real data you have.
6. Only then tell the owner it is done, one sentence, no recap of the design.
