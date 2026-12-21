#!/usr/bin/env node
// NM-S2 CSS behaviour sweep (NATIVE-MAC.md NM-010, NM-012, NM-013). Reproducible and idempotent: after any merge from build or another branch that brings
// new CSS, run `node scripts/nm-s2-sweep.mjs` instead of hand-merging. `--check` only reports (exit 1 when a file would change).
//
// What it applies:
//   NM-010  `cursor: pointer` is deleted from every rule whose selectors are not all link selectors; `cursor: not-allowed` is deleted (a disabled control keeps the arrow).
//           The one hand rule `a[href], .link, .link-btn, .md a { cursor: pointer }` lives in ui/primitives.css and `html { cursor: default }` in styles.css (both are kept by hand).
//   NM-012  rules whose selectors are all `::-webkit-scrollbar...` are deleted (a mixed list loses only those selectors); `scrollbar-width: none` is deleted unless every selector is on the
//           horizontal-strip allowlist (.bs-list, .bs-bot-list, .top-rail .bs-scroll, .rail-sites-dock, .lib-pane-actions .lib-chips)
//   NM-013  `transform`, `scale`, `translate` inside an `:active` rule are deleted (the press fill is hand-written in motion.css); the `background` of a `:hover` rule on a row, item, card or tile
//           is deleted (the same selector test as guard G-18) unless the selector is a menu-like list (menu items, listbox options, palette and slash rows, where hover is the highlight)
// Custom-property definitions (`--x: ...`) are never touched. @keyframes bodies are skipped.
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

// ---------------------------------------------------------------------------------------------------------------- shared predicates (the guards use the same tests)
/** Selectors that may keep `cursor: pointer`: anchors and the link classes (G-01). */
export const LINK = /(^|[\s,>+~(])a(\[|:|\.|,|\s|$)|\.link\b|link-btn|ext-link|\.md a/
/** The horizontal strips that Chrome also hides the scroller on (G-02 allowlist). */
export const STRIP_SEL = /\.bs-list|\.bs-bot-list|\.top-rail \.bs-scroll|\.rail-sites-dock|\.lib-pane-actions \.lib-chips/
/** Rows, items, cards and tiles (G-18). */
export const ROWISH = /row|item|\bli\b|card|tile/
/** Menu-like lists and toolbar icon buttons keep their hover: AppKit menu items fill with the selection colour under the pointer, and the hover is the keyboard-highlight sync of a listbox. */
export const MENU_LIKE = /ui-menu|\[role\^?=['"]?(option|menuitem)|\.(btn|ui-btn)\.icon|\.g-round|palette-list|slash-opts|bot-picker|cmp-suggest|thread-opt|ip-slash-row|\.menu\b|-menu\b|-menu-|ctx-menu|dropdown|-pop\b|-pop-|popover|\.mp-|combo|\.lm-sug|\.omni-|mention|suggest|autocomplete/i

/** The selectors of a list, split at the commas outside parentheses and brackets (`:is(.a, .b)` is one selector). */
export function splitSel(sel) {
  const out = []
  let depth = 0, cur = ''
  for (const c of sel) {
    if (c === '(' || c === '[') depth++
    else if (c === ')' || c === ']') depth--
    if (c === ',' && depth === 0) { out.push(cur); cur = '' } else cur += c
  }
  out.push(cur)
  return out.map((x) => x.trim()).filter(Boolean)
}
export const isLinkRule = (sel) => splitSel(sel).every((s) => LINK.test(s))
const isStripRule = (sel) => splitSel(sel).every((s) => STRIP_SEL.test(s))

// ---------------------------------------------------------------------------------------------------------------- CSS reading
const mask = (s) => s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')/g, (m) => m.replace(/[{};:()]/g, '_'))

function keyframeRanges(m) {
  const out = []
  const re = /@(?:-webkit-)?keyframes[^{]*\{/g
  let x
  while ((x = re.exec(m))) { let d = 1, i = re.lastIndex; while (i < m.length && d) { if (m[i] === '{') d++; else if (m[i] === '}') d--; i++ } out.push([x.index, i]) }
  return out
}

/** Declarations of a block body: [{ start, end, prop, value }], with end excluding the semicolon. */
function declsOf(body, masked) {
  const out = []
  let depth = 0, start = 0
  const push = (end) => {
    const lead = masked.slice(start, end).match(/^\s*/)[0].length
    const s = start + lead
    const k = masked.slice(s, end).indexOf(':')
    if (k > 0) out.push({ start: s, end, prop: body.slice(s, s + k).trim().toLowerCase(), value: body.slice(s + k + 1, end).trim().replace(/\s*!\s*important\s*$/i, '') })
  }
  for (let i = 0; i < masked.length; i++) {
    const c = masked[i]
    if (c === '(') depth++
    else if (c === ')') depth--
    else if (c === ';' && depth === 0) { push(i); start = i + 1 }
  }
  push(masked.length)
  return out
}

/** Body text with the given declarations removed (with their semicolon and the spaces after it). */
function without(body, ds) {
  let out = body
  for (const d of [...ds].sort((a, b) => b.start - a.start)) {
    let end = d.end
    if (out[end] === ';') end++
    while (out[end] === ' ') end++
    out = out.slice(0, d.start) + out.slice(end)
  }
  return out
}
const isEmpty = (body) => !body.replace(/\/\*[\s\S]*?\*\//g, '').replace(/[;\s]/g, '')

/** Rewrites one leaf rule. Returns the new `prelude{body}` text without the leading whitespace, or null when the rule goes away. */
function sweepRule(sel, body, masked) {
  const ds = declsOf(body, masked)
  const sels = splitSel(sel)
  // NM-012: scrollbar pseudo-elements
  if (sels.some((s) => s.includes('::-webkit-scrollbar')) && sel.trim() !== '::-webkit-scrollbar') { // the bare global rule in styles.css stays (owner: no scrollbars)
    const keep = sels.filter((s) => !s.includes('::-webkit-scrollbar'))
    if (!keep.length) return null
    sel = keep.join(', ')
  }
  const drop = []
  for (const d of ds) {
    if (d.prop.startsWith('--')) continue
    if (d.prop === 'cursor' && /^pointer\b/.test(d.value) && !isLinkRule(sel)) drop.push(d)
    else if (d.prop === 'cursor' && /^not-allowed\b/.test(d.value)) drop.push(d)
    else if (d.prop === 'scrollbar-width' && d.value === 'none' && !isStripRule(sel) && sel.trim() !== '*') drop.push(d)
    else if ((d.prop === 'transform' || d.prop === 'scale' || d.prop === 'translate') && sels.every((s) => /:active/.test(s))) drop.push(d) // a mixed list (`.a, .a:active`) carries a position: by hand
  }
  let nb = without(body, drop)
  // NM-013: hover backgrounds on rows, items, cards, tiles
  // a `transparent` or `none` hover background is a reset of a fill another rule sets, so it stays
  const bg = declsOf(nb, mask(nb)).filter((d) => (d.prop === 'background' || d.prop === 'background-color') && !/^(transparent|none|inherit|unset|initial)$/i.test(d.value))
  if (bg.length && sels.some((s) => s.includes(':hover') && ROWISH.test(s) && !MENU_LIKE.test(s))) {
    const hov = sels.filter((s) => s.includes(':hover') && ROWISH.test(s) && !MENU_LIKE.test(s))
    const rest = sels.filter((s) => !hov.includes(s))
    const stripped = without(nb, bg)
    const parts = []
    if (rest.length) parts.push(`${rest.join(', ')} {${nb}}`) // the selected and base selectors keep their background
    if (!isEmpty(stripped)) parts.push(`${hov.join(', ')} {${stripped}}`) // the hover selectors keep whatever else they set (colour, a revealed tray)
    return parts.length ? parts.join('\n') : null
  }
  if (isEmpty(nb) && !isEmpty(body)) return null
  return `${sel} {${nb}}`
}

export function sweepCss(src) {
  const m = mask(src)
  const kf = keyframeRanges(m)
  let out = '', last = 0
  const re = /([^{}]*)\{([^{}]*)\}/g
  let x
  while ((x = re.exec(m))) {
    const preludeAll = src.slice(x.index, x.index + x[1].length)
    const sel = preludeAll.replace(/\/\*[\s\S]*?\*\//g, '').split(';').pop().trim()
    if (!sel || sel.startsWith('@') || kf.some(([a, b]) => x.index >= a && x.index < b)) continue
    const bodyStart = x.index + x[1].length + 1
    const body = src.slice(bodyStart, bodyStart + x[2].length)
    const next = sweepRule(sel, body, x[2])
    const same = next === `${sel} {${body}}` || (next !== null && next.replace(/\s+/g, '') === `${sel}{${body}}`.replace(/\s+/g, '') )
    if (same) continue
    // `lead` is everything in front of the selector: whitespace, whole comments and `;` of earlier statements. It is copied whole, never cut inside a comment.
    // The masked prelude has its comments blanked, so the selector starts after the last `;` and the blanks that follow it.
    const maskedPre = m.slice(x.index, x.index + x[1].length)
    const afterSemi = maskedPre.lastIndexOf(';') + 1
    const selStart = afterSemi + maskedPre.slice(afterSemi).match(/^\s*/)[0].length
    const lead = preludeAll.slice(0, selStart)
    if (next === null) {
      // the rule goes away; a comment that stood in front of it stays whole, on its own line, and the next rule keeps its own newline
      const kept = lead.replace(/\s+$/, '')
      out += src.slice(last, x.index) + (/\/\*|;/.test(kept) ? kept + '\n' : '')
      last = x.index + x[0].length
      continue
    }
    out += src.slice(last, x.index) + lead + next
    last = x.index + x[0].length
  }
  const res = out + src.slice(last)
  return /^\s/.test(src) ? res : res.replace(/^\s+/, '') // a deleted first rule leaves no blank line at the top
}

// ---------------------------------------------------------------------------------------------------------------- driver
export function cssFiles(dir) {
  const out = []
  const go = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) { if (n !== 'node_modules') go(p) } else if (n.endsWith('.css')) out.push(p) } }
  go(dir)
  return out
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const here = dirname(fileURLToPath(import.meta.url))
  const root = join(here, '..', 'packages', 'desktop', 'src', 'renderer', 'src')
  const check = process.argv.includes('--check')
  let changed = 0
  for (const f of cssFiles(root)) {
    const rel = relative(root, f).split(sep).join('/')
    const src = readFileSync(f, 'utf8')
    const next = sweepCss(src)
    if (next !== src) { changed++; console.log(`${check ? 'would change' : 'changed'} ${rel}`); if (!check) writeFileSync(f, next) }
  }
  console.log(`${changed} file(s) ${check ? 'would change' : 'changed'}`)
  if (check && changed) process.exit(1)
}
