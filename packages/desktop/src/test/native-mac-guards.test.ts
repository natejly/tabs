// Native-Mac guards G-01..G-25 (NATIVE-MAC.md section 3), created by NM-066. Every guard is a ratchet at the counts measured on origin/build when NM-0 landed:
// a count may go down, never up. The package that fixes a guard's violations lowers its baseline in the same PR and says so; "hard" guards end at zero.
// Counts are per file in native-mac-guards.baseline.json. `UPDATE_NM_GUARDS=1` lowers baselines to the current counts (never raises one);
// `UPDATE_NM_GUARDS=init` re-measures everything (only NM-0 and a deliberate decision use it).
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { test } from 'node:test'
import { DECORATIVE_OPACITY_RE, keepsOutlineNone, TITLE_RE } from '../../../../scripts/nm-s1-sweep.mjs'

const SRC = new URL('../renderer/src/', import.meta.url).pathname
const MAIN = new URL('../main/', import.meta.url).pathname
const BASELINE = new URL('./native-mac-guards.baseline.json', import.meta.url).pathname

// ---------- files ----------
function walk(dir: string, exts: string[], pre: string): string[] {
  const out: string[] = []
  const go = (d: string) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) { if (n !== 'node_modules') go(p) } else if (exts.some((e) => n.endsWith(e)) && !/\.test\.tsx?$/.test(n)) out.push(pre + relative(dir, p).split(sep).join('/')) } }
  go(dir)
  return out.sort()
}
const read = (f: string) => readFileSync(f.startsWith('main/') ? join(MAIN, f.slice(5)) : join(SRC, f), 'utf8')
const CSS = walk(SRC, ['.css'], '')
const TS = walk(SRC, ['.ts', '.tsx'], '')
const MAIN_TS = walk(MAIN, ['.ts'], 'main/')
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))

// ---------- CSS parser: flat rules with the at-rules that enclose them; custom-property declarations are token definitions and are skipped ----------
export interface Rule { f: string; line: number; sel: string; decls: { p: string; v: string }[]; at: string[] }
export function parseCss(f: string, css: string): Rule[] {
  const s = strip(css), out: Rule[] = []
  interface Node { prelude: string; line: number; text: string; kids: number }
  const stack: Node[] = [{ prelude: '', line: 1, text: '', kids: 0 }]
  let line = 1, start = 1
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!
    if (c === '\n') line++
    if (c === '{') {
      const top = stack[stack.length - 1]!
      const m = top.text.match(/[^;]*$/)![0]
      top.text = top.text.slice(0, top.text.length - m.length); top.kids++
      stack.push({ prelude: m.trim(), line: start, text: '', kids: 0 }); start = line
    } else if (c === '}') {
      if (stack.length < 2) continue
      const n = stack.pop()!
      if (n.kids === 0 && !n.prelude.startsWith('@')) {
        const decls = n.text.split(';').map((d) => d.trim()).filter(Boolean).flatMap((d) => { const k = d.indexOf(':'); return k > 0 ? [{ p: d.slice(0, k).trim().toLowerCase(), v: d.slice(k + 1).trim() }] : [] })
        out.push({ f, line: n.line, sel: n.prelude, decls: decls.filter((d) => !d.p.startsWith('--')), at: stack.map((x) => x.prelude).filter((x) => x.startsWith('@')) })
      } else if (n.kids === 0 && n.prelude.startsWith('@font-face')) out.push({ f, line: n.line, sel: '@font-face', decls: [], at: [] })
      start = line
    } else { stack[stack.length - 1]!.text += c; if (c === ';') start = line }
  }
  return out
}
const RULES: Rule[] = CSS.flatMap((f) => parseCss(f, read(f)))
type Counts = Record<string, number>
const add = (c: Counts, k: string, n = 1) => { if (n) c[k] = (c[k] ?? 0) + n }
const decls = (test: (p: string, v: string, r: Rule) => boolean, skip?: (r: Rule) => boolean) =>
  RULES.flatMap((r) => (skip?.(r) ? [] : r.decls.filter((d) => test(d.p, d.v, r)).map((d) => ({ r, d }))))
const countBy = (items: { r: Rule }[], key?: (x: any) => string): Counts => { const c: Counts = {}; for (const x of items) add(c, key ? key(x) : x.r.f); return c }
const sels = (r: Rule) => r.sel.split(',').map((x) => x.trim())
const inKeyframes = (r: Rule) => r.at.some((a) => a.startsWith('@keyframes') || a.startsWith('@-webkit-keyframes'))
const merge = (...cs: Counts[]): Counts => { const c: Counts = {}; for (const x of cs) for (const [k, v] of Object.entries(x)) add(c, k, v); return c }
const tsCount = (files: string[], re: RegExp, suffix = ''): Counts => { const c: Counts = {}; for (const f of files) add(c, f + suffix, (read(f).match(re) ?? []).length); return c }

// ---------- G-07 and G-18: what a press and a hover may do (docs/motion.md) ----------
/** A selector list cut at its top-level commas: the commas inside :is() and :not() stay. */
const topSels = (sel: string) => { const out = ['']; let depth = 0; for (const c of sel) { depth += c === '(' ? 1 : c === ')' ? -1 : 0; if (c === ',' && !depth) out.push(''); else out[out.length - 1] += c } return out.map((x) => x.trim()) }
/** What the selector's subject names, without its :not() and attribute filters. */
const subject = (s: string) => s.replace(/:not\([^()]*\)|\[[^\]]*\]/g, '').split(/[\s>+~]+/).pop()!
const ICON_ONLY = /(\.(ui-btn|btn)\.icon|\.send|\.cshell-icon)(?![\w-])/
/** NM-013, changed on purpose: a press is a fill. The one movement allowed is scale: var(--press-scale) on icon-only buttons and Send, so a small target visibly takes the click; wider controls, rows and cards stay put. */
const badPress = (r: Rule) => r.sel.includes(':active') && r.decls.some((d) => d.p === 'transform' || (d.p === 'scale' && !(d.v === 'var(--press-scale)' && topSels(r.sel).every((s) => ICON_ONLY.test(subject(s))))))
/** NM-030, changed on purpose: rows and cards now light up under the pointer, but only with the two shared hover tokens, so every surface answers by the same amount. */
const HOVER_TOKEN = /^var\(--hv-(fill|card)\)$/
const badRowHover = (r: Rule) => r.sel.includes(':hover') && r.decls.some((d) => (d.p === 'background' || d.p === 'background-color') && !HOVER_TOKEN.test(d.v)) && /row|item|\bli\b|card|tile/.test(r.sel)

// ---------- the guards ----------
const ART = /(^|\/)(tokens-art\.css|artColors\.ts|AvatarParts\.tsx|Pebble\.tsx|TermView\.tsx|CalendarGallery\.tsx)$/
const LINK = /(^|[\s,>+~(])a(\[|:|\.|,|\s|$)|\.link\b|link-btn|ext-link|\.md a/
const GUARDS: { id: string; what: string; hint: string; measure: () => Counts }[] = [
  { id: 'G-01', what: 'cursor: pointer outside links', hint: 'NM-010: arrow everywhere except links', measure: () => merge(
    countBy(decls((p, v) => p === 'cursor' && /^pointer/.test(v), (r) => sels(r).every((s) => LINK.test(s)))),
    tsCount(TS.filter((f) => f.endsWith('.tsx')), /cursor:\s*['"]pointer['"]/g)) },
  { id: 'G-02', what: '::-webkit-scrollbar rules and scrollbar-width: none outside the one global rule in styles.css and the strip allowlist', hint: 'scrollbars are hidden app-wide by the two rules after hr in styles.css; add no others', measure: () => merge(
    countBy(RULES.filter((r) => sels(r).some((s) => s.includes('::-webkit-scrollbar')) && !(r.f === 'styles.css' && r.sel.trim() === '::-webkit-scrollbar')).map((r) => ({ r }))),
    countBy(decls((p, v) => p === 'scrollbar-width' && v === 'none', (r) => (r.f === 'styles.css' && r.sel.trim() === '*') || sels(r).every((s) => /\.bs-list|\.bs-bot-list|\.top-rail \.bs-scroll|\.rail-sites-dock|\.lib-pane-actions \.lib-chips/.test(s))), (x) => x.r.f + '#none'),
    tsCount([...TS, ...MAIN_TS], /::-webkit-scrollbar/g, '#ts')) },
  { id: 'G-03', what: 'font-family not from --font/--mono; bundled fonts; Inter, Space Grotesk, Segoe UI', hint: 'NM-001: system-ui only', measure: () => merge(
    countBy(decls((p, v) => p === 'font-family' && !/^(var\(--font(-user)?\)|var\(--mono\)|inherit)$/.test(v)), (x) => x.r.f + '#css'),
    tsCount(CSS, /@font-face/g, '#font-face'),
    tsCount(TS, /fontFamily\s*[:=]|font-family\s*:/g, '#ts'),
    tsCount(MAIN_TS, /font(-family)?\s*:\s*[^;'"]*(;|'|")/g, '#html'),
    tsCount([...CSS, ...TS, ...MAIN_TS], /Segoe UI|Space Grotesk|\bInter\b['"]?\s*,/g, '#names'),
    (() => { const c: Counts = {}; if (existsSync(join(SRC, 'assets/fonts'))) for (const f of walk(join(SRC, 'assets/fonts'), ['.woff2', '.woff', '.ttf'], 'assets/fonts/')) add(c, f); return c })()) },
  { id: 'G-04', what: 'hard-coded colours outside custom-property definitions (art files allowed)', hint: 'NM-007: use a token', measure: () => merge(
    countBy(decls((p, v) => /#[0-9a-f]{3,8}\b/i.test(v), (r) => ART.test(r.f)), (x) => x.r.f + '#hex'),
    countBy(decls((p, v) => /\b(rgba?|hsla?)\(/i.test(v), (r) => ART.test(r.f)), (x) => x.r.f + '#rgb'),
    (() => { const c: Counts = {}; for (const f of TS.filter((x) => x.endsWith('.tsx') || x.endsWith('.ts')).filter((x) => !ART.test(x))) add(c, f + '#ts', (read(f).match(/['"`]#[0-9a-f]{3,8}['"`]/gi) ?? []).length); return c })()) },
  { id: 'G-05', what: 'font-size that is not a --t-* token', hint: 'NM-002: var(--t-N)', measure: () => {
    const bad = decls((p, v) => p === 'font-size' && !/^(var\(--t-\d+\)|var\(--prompt-fs, var\(--t-\d+\)\)|inherit|initial|unset|0)$/.test(v) && !/^(xx?-)?(small|medium|large)|smaller|larger$/.test(v))
    const kind = (v: string) => (/var\(--fs-/.test(v) ? 'fs' : /^[\d.]+px$/.test(v) && !v.includes('.') ? 'px' : 'other')
    return countBy(bad, (x) => `${x.r.f}#${kind(x.d.v)}`) } },
  { id: 'G-06', what: 'outline: 2px, outline: none|0, --info rings', hint: 'NM-006: one global focus ring', measure: () => merge(
    countBy(decls((p, v) => p === 'outline' && /^2px\b/.test(v)), (x) => x.r.f + '#2px'),
    // outline none|0 stays on a :focus replacement rule, a text field in a bordered container and a container that takes programmatic focus (keepsOutlineNone, scripts/nm-s1-sweep.mjs)
    countBy(decls((p, v) => p === 'outline' && /^(none|0)\b/.test(v), (r) => keepsOutlineNone(r.sel)), (x) => x.r.f + '#none'),
    countBy(decls((p, v) => p === 'outline' && /--info/.test(v)), (x) => x.r.f + '#info')) },
  { id: 'G-07', what: 'transform in :active, or scale in :active other than var(--press-scale) on icon-only buttons and Send', hint: 'NM-013: press is a fill; see badPress', measure: () =>
    countBy(RULES.filter(badPress).map((r) => ({ r }))) },
  { id: 'G-08', what: 'opacity dimming outside keyframes and image fades', hint: 'NM-062: --label-3/4 or --fill-disabled', measure: () =>
    countBy(decls((p, v) => p === 'opacity' && /^0?\.\d+$/.test(v), (r) => inKeyframes(r) || DECORATIVE_OPACITY_RE.test(r.sel))) },
  { id: 'G-09', what: 'font weight 700+ and 600', hint: 'NM-002: 400, and 600 only on titles', measure: () => merge(
    countBy(decls((p, v) => p === 'font-weight' && /^(7|8|9)00$|^bold(er)?$/.test(v)), (x) => x.r.f + '#700'),
    countBy(decls((p, v) => p === 'font-weight' && v === '600', (r) => TITLE_RE.test(r.sel)), (x) => x.r.f + '#600')) }, // 600 stays on titles, section headers, strong/b and the selected row
  { id: 'G-10', what: 'letter-spacing and uppercase text in chrome', hint: 'NM-002', measure: () => merge(
    countBy(decls((p, v) => p === 'letter-spacing' && !/^(0|0px|normal|inherit)$/.test(v)), (x) => x.r.f + '#spacing'),
    countBy(decls((p, v) => p === 'text-transform' && v === 'uppercase'), (x) => x.r.f + '#uppercase')) },
  { id: 'G-11', what: '--spring-bouncy outside the avatar stylesheet', hint: 'NM-014', measure: () =>
    countBy(decls((p, v) => /--spring-bouncy/.test(v), (r) => r.f === 'plugins/avatar/avatar.css')) },
  { id: 'G-12', what: 'infinite animations', hint: 'NM-014: spinner, running dot, or behind html[data-ambient]', measure: () =>
    countBy(decls((p, v) => (p === 'animation' || p === 'animation-iteration-count') && /\binfinite\b/.test(v))) },
  { id: 'G-13', what: 'border-radius literals off the scale 0, 4, 6, 8, 12, 16, 999px, 50%', hint: 'NM-008', measure: () => {
    const c: Counts = {}
    for (const { r, d } of decls((p) => p === 'border-radius')) for (const t of d.v.replace(/!important/, '').split(/[\s/]+/)) { const m = t.match(/^(\d*\.?\d+)px$/); if (m && ![0, 4, 6, 8, 12, 16, 999, 9999].includes(Number(m[1]))) add(c, r.f) }
    return c } },
  { id: 'G-15', what: 'white backgroundColor in main-process windows', hint: 'NM-021: windowBg()', measure: () => tsCount(MAIN_TS, /backgroundColor:\s*['"]#(fff|ffffff)['"]/gi) },
  { id: 'G-16', what: 'native title= on DOM elements', hint: 'NM-027/063: Tip', measure: () =>
    tsCount(TS.filter((f) => f.endsWith('.tsx') && !f.startsWith('ui/') && f !== 'ui.tsx'), /<(?:button|div|span|a|img|svg|li|label|summary)\b(?:[^<>]|=>)*?\stitle=/g) },
  { id: 'G-17', what: 'raw <select> outside ui/', hint: 'NM-031/064: ui/Select', measure: () =>
    tsCount(TS.filter((f) => f.endsWith('.tsx') && !f.startsWith('ui/') && f !== 'ui.tsx'), /<select[\s>]/g) },
  { id: 'G-18', what: ':hover backgrounds on rows, items, cards, tiles other than the shared hover tokens; :hover borders on inputs', hint: 'NM-013/030: use var(--hv-card) or var(--hv-fill)', measure: () => merge(
    countBy(RULES.filter(badRowHover).map((r) => ({ r })), (x) => x.r.f + '#bg'),
    countBy(RULES.filter((r) => r.sel.includes(':hover') && /(^|[\s.,>])(input|select|textarea)\b/.test(r.sel) && r.decls.some((d) => d.p.startsWith('border'))).map((r) => ({ r })), (x) => x.r.f + '#input')) },
  { id: 'G-19', what: 'box-shadow outside overlays', hint: 'NM-008: shadows on floating surfaces only (a floating elevation token, --overlay-shadow or --shadow-*, says "this floats")', measure: () =>
    countBy(decls((p, v) => p === 'box-shadow' && v !== 'none' && !/^var\(--(overlay-shadow|shadow-[\w-]+|glass-shadow[\w-]*)\b/.test(v), (r) => /overlay|menu|pop|dialog|toast|modal|palette|quick|tooltip|\.g-/.test(r.sel))) },
  { id: 'G-20', what: 'control heights that are not --ctl-h-* / --row-h-* tokens', hint: 'NM-009', measure: () =>
    countBy(RULES.filter((r) => sels(r).some((s) => /^(\.btn|\.ui-btn|\.ui-field|\.ui-seg|\.ui-menu-item|\.input|\.select)(\.[\w-]+)*$/.test(s))).flatMap((r) => r.decls.filter((d) => d.p === 'height' && !/var\(--(ctl|row)-h/.test(d.v)).map(() => ({ r })))) },
  { id: 'G-21', what: 'missing root rules: html { user-select: none; cursor: default }, img { -webkit-user-drag: none }, an opt-in for selectable content', hint: 'NM-011', measure: () => {
    const has = (selRe: RegExp, ...need: RegExp[]) => RULES.some((r) => sels(r).some((s) => selRe.test(s)) && need.every((n) => r.decls.some((d) => n.test(d.p + ':' + d.v))))
    const c: Counts = {}
    add(c, 'html-user-select-none', has(/^(html|:root)$/, /^user-select:none$/) ? 0 : 1)
    add(c, 'html-cursor-default', has(/^(html|:root)$/, /^cursor:default$/) ? 0 : 1)
    add(c, 'img-no-drag', has(/(^|[\s,])img$/, /^-webkit-user-drag:none$/) ? 0 : 1)
    add(c, 'selectable-opt-in', RULES.some((r) => r.decls.some((d) => /^(-webkit-)?user-select$/.test(d.p) && d.v === 'text' && /\.md|selectable|transcript/.test(r.sel))) ? 0 : 1)
    return c } },
  { id: 'G-22', what: 'application menu: dev roles, Help menu, appMenu.ts', hint: 'NM-016', measure: () => {
    const c: Counts = {}
    add(c, 'main/appMenu.ts-missing', existsSync(join(MAIN, 'appMenu.ts')) ? 0 : 1)
    const m = MAIN_TS.map(read).join('\n')
    add(c, 'dev-roles', (m.match(/role:\s*['"](reload|forceReload|toggleDevTools)['"]/g) ?? []).length)
    add(c, 'help-role-missing', /role:\s*['"]help['"]/.test(m) ? 0 : 1)
    return c } },
  { id: 'G-23', what: 'raw toLocaleTimeString, toLocaleDateString, DateTimeFormat outside the helpers', hint: 'NM-059: lib/timeFormat.ts (clock, dayText, localZone) reads the system hour12; a line that is a parser or a lookup says nm-time-ok', measure: () => {
    const c: Counts = {}
    for (const f of TS.filter((x) => x !== 'lib/msgTime.ts' && x !== 'lib/format.ts' && x !== 'lib/timeFormat.ts')) add(c, f, read(f).split('\n').filter((l) => /toLocaleTimeString|toLocaleDateString|DateTimeFormat/.test(l) && !l.includes('nm-time-ok')).length)
    return c } },
  { id: 'G-24', what: 'backdrop-filter declarations whose selector the one prefers-reduced-transparency block in ui/glass.css does not list', hint: 'NM-060: add the selector to that block (and to its html.glass-solid mirror)', measure: () => {
    const inRT = (r: Rule) => r.at.some((a) => a.includes('prefers-reduced-transparency'))
    const norm = (x: string) => x.replace(/\s+/g, ' ').trim()
    const covered = new Set(RULES.filter((r) => r.f === 'ui/glass.css' && inRT(r) && r.decls.some((d) => d.p === 'backdrop-filter' && d.v === 'none')).flatMap((r) => sels(r).map(norm)))
    const bad = decls((p, v) => p === 'backdrop-filter' && v !== 'none', (r) => inRT(r) || sels(r).every((x) => covered.has(norm(x))))
    if (process.env.NM_DEBUG) for (const { r } of bad) console.log('G-24 uncovered', r.f, r.line, r.sel)
    return countBy(bad) } },
  { id: 'G-25', what: 'kbd selectors with a border or background', hint: 'NM-055: Shortcut text', measure: () =>
    countBy(RULES.filter((r) => /\bkbd\b/.test(r.sel) && r.decls.some((d) => /^(border|background)/.test(d.p))).map((r) => ({ r }))) },
]

// ---------- ratchet ----------
type Baseline = Record<string, Counts>
const measured = Object.fromEntries(GUARDS.map((g) => [g.id, g.measure()])) as Baseline
const sorted = (b: Baseline): Baseline => Object.fromEntries(Object.entries(b).map(([g, c]) => [g, Object.fromEntries(Object.entries(c).sort(([a], [b]) => (a < b ? -1 : 1)))]))
const mode = process.env.UPDATE_NM_GUARDS
if (mode === 'init' || !existsSync(BASELINE)) writeFileSync(BASELINE, JSON.stringify(sorted(measured), null, 1) + '\n')
const base = JSON.parse(readFileSync(BASELINE, 'utf8')) as Baseline
if (mode === '1') { // only ever lowers
  const next: Baseline = {}
  for (const g of GUARDS) { next[g.id] = {}; for (const k of new Set([...Object.keys(base[g.id] ?? {}), ...Object.keys(measured[g.id]!)])) { const was = base[g.id]?.[k] ?? 0, now = measured[g.id]![k] ?? 0; const v = Math.min(was, now); if (v) next[g.id]![k] = v } }
  writeFileSync(BASELINE, JSON.stringify(sorted(next), null, 1) + '\n')
}

/** Violations (file, count, limit) of a measurement against its baseline; and the entries that can be tightened. */
export function overBaseline(cur: Counts, was: Counts): { over: string[]; lower: string[] } {
  const over = Object.entries(cur).filter(([k, n]) => n > (was[k] ?? 0)).map(([k, n]) => `${k}: ${n} (limit ${was[k] ?? 0})`)
  const lower = Object.entries(was).filter(([k, n]) => (cur[k] ?? 0) < n).map(([k, n]) => `${k} ${n} -> ${cur[k] ?? 0}`)
  return { over, lower }
}

for (const g of GUARDS) {
  test(`${g.id}: ${g.what}`, () => {
    const { over, lower } = overBaseline(measured[g.id]!, base[g.id] ?? {})
    assert.deepEqual(over, [], `${g.id} went up. ${g.hint}. Baselines only go down (D/test/native-mac-guards.baseline.json)`)
    if (lower.length) console.log(`native-mac ${g.id} can be tightened (UPDATE_NM_GUARDS=1): ${lower.slice(0, 8).join(', ')}${lower.length > 8 ? ` and ${lower.length - 8} more` : ''}`)
  })
}

test('the ratchet fails when a count rises, passes when it falls', () => {
  assert.deepEqual(overBaseline({ a: 3, b: 1 }, { a: 3, b: 2 }).over, [])
  assert.deepEqual(overBaseline({ a: 4 }, { a: 3 }).over, ['a: 4 (limit 3)'])
  assert.deepEqual(overBaseline({ c: 1 }, {}).over, ['c: 1 (limit 0)'], 'a new file or key starts at zero')
  assert.deepEqual(overBaseline({ b: 1 }, { a: 3, b: 2 }).lower, ['a 3 -> 0', 'b 2 -> 1'])
})

test('G-07 allows the press scale only as the token on icon-only buttons and Send', () => {
  const bad = (css: string) => parseCss('x.css', css).filter(badPress).length
  assert.equal(bad('.ui-btn.icon:active:hover:not(:disabled, [aria-haspopup]) { scale: var(--press-scale) }'), 0)
  assert.equal(bad('html:not([data-lowfx]) .send:active, .cshell-icon:active, .btn.icon:active { scale: var(--press-scale) }'), 0)
  assert.equal(bad('.ui-btn.icon:active { scale: 0.9 }'), 1, 'another amount')
  assert.equal(bad('.ui-btn.icon:active { transform: scale(var(--press-scale)) }'), 1, 'transform')
  assert.equal(bad('.ui-btn:active { scale: var(--press-scale) }'), 1, 'a wide button')
  assert.equal(bad('.pane-row:active { scale: var(--press-scale) }'), 1, 'a row')
  assert.equal(bad('.ui-btn.icon:active, .card:active { scale: var(--press-scale) }'), 1, 'every selector in the list')
  assert.equal(bad('.ui-btn.icon:active .card { scale: var(--press-scale) }'), 1, 'the subject, not an ancestor')
  assert.equal(bad('.send-menu:active { scale: var(--press-scale) }'), 1, 'a class that only starts the same')
})

test('G-18 allows the shared hover tokens on rows and cards, and counts any other colour', () => {
  const bad = (css: string) => parseCss('x.css', css).filter(badRowHover).length
  assert.equal(bad('.pane-row:hover { background: var(--hv-card) } .rail-tile:hover { background-color: var(--hv-fill) }'), 0)
  assert.equal(bad('.pane-row:hover { background: var(--surface-hover) }'), 1)
  assert.equal(bad('.session-card:hover { background-color: red }'), 1)
  assert.equal(bad('.item:hover { background: none }'), 1)
})

test('the CSS parser reads nested at-rules, skips custom properties and keyframes steps stay in keyframes', () => {
  const r = parseCss('x.css', '/* c */ :root { --a: 1px; color: red }\n@media (x) { .a, .b:hover { opacity: .5; --z: 2 } }\n@keyframes k { 0% { opacity: .1 } to { opacity: 1 } }\n@font-face { font-family: X }')
  assert.deepEqual(r.map((x) => x.sel), [':root', '.a, .b:hover', '0%', 'to', '@font-face'])
  assert.deepEqual(r[0]!.decls, [{ p: 'color', v: 'red' }])
  assert.deepEqual(r[1]!.at, ['@media (x)'])
  assert.ok(inKeyframes(r[2]!) && !inKeyframes(r[1]!))
  assert.equal(r[1]!.line, 2)
})

test('every guard measured something or is a documented zero', () => {
  const empty = GUARDS.filter((g) => !Object.keys(base[g.id] ?? {}).length).map((g) => g.id)
  assert.deepEqual(empty.filter((id) => !['G-15'].includes(id) || false), empty.filter((id) => id !== 'G-15'), 'only a guard that was clean on day one may have an empty baseline')
})
