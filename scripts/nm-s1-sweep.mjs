#!/usr/bin/env node
// NM-S1 CSS value sweep (NATIVE-MAC.md NM-002, NM-007, NM-062). Reproducible and idempotent: after any merge from build or another
// branch that brings new CSS, run `node scripts/nm-s1-sweep.mjs` instead of hand-merging. `--check` only reports (exit 1 when a file would change).
//
// What it applies (the rows' value changes):
//   NM-002  font-size: var(--fs-N) and px/em literals -> var(--t-N); weight 700+ -> 600; weight 600 outside titles -> 400; .btn/.ui-btn 500 -> 400;
//           non-zero letter-spacing and text-transform: uppercase deleted
//   NM-007  hex, rgb() and rgba() literals in declarations -> named tokens (tokens-art.css) or color-mix() over them
//   NM-062  `1px` borders and `0 0 0 1px` rings -> var(--hairline); opacity dims -> label colours / fill-disabled; local focus outlines deleted
//           (focus is the one global rule of NM-006), state outlines widened to the 3px ring and recoloured off --info
// Custom-property definitions (`--x: ...`) are never touched. @keyframes bodies keep their opacity.
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

// ---------------------------------------------------------------------------------------------------------------- shared predicates (the guards import these)
/** Selectors whose `font-weight: 600` stays: window/sheet titles, section headers, bold text (strong, b) and the selected-row emphasis (HIG 1.1, section 12). */
export const TITLE_RE = /title|head|\bh[1-6]\b|strong|(^|[\s.>+~,])b\b|name|label|\bdt\b|-t\b|-dt\b|-hd\b|group|\.sec\b|-v\b|-val\b|toast-text|\.active|\.selected|cmp-tool\.b|cg-dom|\.grow|\.pin\b|ed-save/i
/** Decorative marks (dots, waves, grips, pseudo-element fills, hit areas) and image fades: an opacity there dims a shape, not text or a control (G-08 allowlist). */
export const DECORATIVE_OPACITY_RE = /::?(before|after)|\bdots?\b|-dot\b|\.dot\b|-dots\b|wave|grip|caret|\.cm-bar|-hit\b|selectedCell|stage-divider|web-load|env-|envBadge|thread-state|typing-bubble|talk-dots|img|image|fade|avatar|crewmate/i
const FIELD_RE = /\b(input|textarea|select)\b|\[contenteditable|ProseMirror|-input\b|\.input\b|\.fr-ta\b|-edit\b|\.cr-add|-fxin\b|-raw-src|term-prompt/i
const CONTAINER_RE = /^(\.lp|\.wf|\.stage-item|\.pick-layer|\.xl-view|\.xl-frame|\.xl-printed|\.office-docx|\.office-pptx|\.thread-list|\.ip-pm|\.bt-stage|\.ct-askroot|\.cc-lb|\.ui-dialog-bare|\.fv-md|\.fv-mdwrap > \.fv-md|\.ab\[data-open\]|\.ct-rail)(?![\w-])/
/** True when `outline: none|0` may stay on this selector list: the rule is itself a :focus replacement, a text field inside a bordered container, or a scroll/key container that takes programmatic focus and shows its state itself. */
export function keepsOutlineNone(sel) {
  return /:focus/.test(sel) || sel.split(',').map((s) => s.trim()).every((s) => FIELD_RE.test(s) || CONTAINER_RE.test(s))
}

// ---------------------------------------------------------------------------------------------------------------- value maps
const FS = { '0': 12, '00': 12, '1': 13, '2': 13, '3': 15, '4': 17, '5': 22 }
export function tokenForPx(px) {
  const t = px <= 10.5 ? 10 : px < 11.75 ? 11 : px < 12.75 ? 12 : px < 14.5 ? 13 : px < 16 ? 15 : px < 19.5 ? 17 : px < 23 ? 22 : 26
  return `var(--t-${t})`
}
const HEX = {
  ffffff: 'var(--white)', '000000': 'var(--black)', fbf9f4: 'var(--paper-warm)', '7a766b': 'var(--paper-muted)', '15121c': 'var(--paper-ink)', '0b0b10': 'var(--ink-0)', '1a1a22': 'var(--ink-1)',
  f4c64e: 'var(--amber-pin)', d97757: 'var(--brand-claude)', ff3b30: 'var(--annot-red)', '1a73e8': 'var(--sheet-accent)', d4d4d4: 'var(--sheet-grid)', cc0000: 'var(--sheet-neg)',
  '0d1117': 'var(--term-bg)', d0d7de: 'var(--term-fg)', '7ee787': 'var(--term-green)', '8b949e': 'var(--term-dim)', ff7b72: 'var(--term-red)', '79c0ff': 'var(--term-blue)', '30363d': 'var(--term-line)', '6e7681': 'var(--term-placeholder)',
  '3b45c9': 'var(--info)', dd2233: 'var(--bad)', b3261e: 'var(--bad)', d9534f: 'var(--bad)', '2fa36b': 'var(--ok)', '888888': 'var(--text-3)', '727272': 'var(--control-border-hc)',
}
const RGB = { '0,0,0': 'var(--black)', '255,255,255': 'var(--white)', '26,26,34': 'var(--ink-1)', '255,59,48': 'var(--annot-red)' }
const pct = (a) => `${Math.round(a * 1000) / 10}%`
const mix = (token, alpha) => (alpha >= 0.999 ? token : `color-mix(in srgb, ${token} ${pct(alpha)}, transparent)`)
const LITERAL = /#[0-9a-f]{3,8}\b|\b(rgba?|hsla?)\(/i
const ARG = '(?:[^()]|\\((?:[^()]|\\([^()]*\\))*\\))*?'

/** Literal colours in one declaration value -> tokens. `defined` lets `var(--x, #fff)` drop its literal fallback when --x exists. */
export function convertColors(v, defined = new Set()) {
  if (!LITERAL.test(v)) return v
  let out = v.replace(/var\(\s*(--[\w-]+)\s*,((?:[^()]|\([^()]*\))*)\)/g, (m, name, fb) => (defined.has(name) && LITERAL.test(fb) ? `var(${name})` : m))
  // rgb(var(--g-bg-rgb) / a): the paired colour token (--g-bg) at that alpha
  out = out.replace(new RegExp(`rgba?\\(\\s*var\\((--[\\w-]+)-rgb\\)\\s*[/,]\\s*(${ARG})\\s*\\)`, 'gi'), (m, base, a) => {
    const t = a.trim()
    const alpha = /^[\d.]+$/.test(t) ? pct(parseFloat(t)) : `calc(100% * (${t.replace(/^calc\((.*)\)$/, '$1')}))`
    return `color-mix(in srgb, var(${base}) ${alpha}, transparent)`
  })
  out = out.replace(/(rgba?)\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)\s*(?:[,/]\s*([\d.]+%?))?\s*\)/gi, (m, fn, r, g, b, a) => {
    const tok = RGB[`${+r},${+g},${+b}`]
    if (!tok) return m
    return mix(tok, a === undefined ? 1 : a.endsWith('%') ? parseFloat(a) / 100 : parseFloat(a))
  })
  out = out.replace(/#([0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{4}|[0-9a-f]{3})\b/gi, (m, h) => {
    let hex = h.toLowerCase(), alpha = 1
    if (hex.length <= 4) hex = [...hex].map((c) => c + c).join('')
    if (hex.length === 8) { alpha = parseInt(hex.slice(6), 16) / 255; hex = hex.slice(0, 6) }
    const tok = HEX[hex]
    return tok ? mix(tok, alpha) : m
  })
  return out
}

// ---------------------------------------------------------------------------------------------------------------- CSS reading
const mask = (s) => s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')/g, (m) => m.replace(/[{};:()]/g, '_'))

function keyframeRanges(m) {
  const out = []
  const re = /@(?:-webkit-)?keyframes[^{]*\{/g
  let x
  while ((x = re.exec(m))) { let d = 1, i = re.lastIndex; while (i < m.length && d) { if (m[i] === '{') d++; else if (m[i] === '}') d--; i++ } out.push([x.index, i]) }
  return out
}

/** Declarations of a block body: [{ start, end, prop, raw, value }], with end excluding the semicolon. */
function declsOf(body, masked) {
  const out = []
  let depth = 0, start = 0
  const push = (end) => {
    const lead = masked.slice(start, end).match(/^\s*/)[0].length // leading whitespace and comments stay out of the declaration
    const s = start + lead
    const k = masked.slice(s, end).indexOf(':')
    if (k > 0) {
      const full = body.slice(s + k + 1, end).trim()
      const imp = /\s*!\s*important\s*$/i.test(full) ? ' !important' : '' // the priority is set aside while a value is rewritten, then put back
      out.push({ start: s, end, raw: body.slice(s, s + k).trim(), prop: body.slice(s, s + k).trim().toLowerCase(), value: imp ? full.replace(/\s*!\s*important\s*$/i, '') : full, imp })
    }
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

const NEUTRAL_TEXT = /^(var\(--text(-[23])?\)|inherit|currentcolor|var\(--label(-[1-4])?\))$/i
const BUTTONISH = /\.btn|\.ui-btn|input|select|textarea|setup-primary|setup-quiet|setup-send|cshell-send|ed-save|mp-trigger|mp-route/
const BTN = /(^|[\s,])\.(btn|ui-btn)\b/
const DISABLED_SEL = /:disabled|\[aria-disabled|\[disabled|\[data-ready=['"]false/
const DIM_SEL = /\[data-managed|\.locked|\.held|\.queued|\.stale|\[data-ignored|\[data-dim|greyed|\.sending|\.calm|\.muted|\.reverted|\.hidden-bot|\.stopped|\.src-inherited|\.approx|\[data-dragging|\.ct-rewound/
const opacityLevel = (o) => (o >= 0.85 ? 0 : o >= 0.6 ? 2 : 3)

/** NM-002 weight rule for one weight value: 700+ to 600, 600 only on titles, .btn 500 to 400. */
function weightFor(w, sel) {
  let nv = w
  if (/^(7|8|9)00$|^bold(er)?$/.test(nv)) nv = '600'
  if (nv === '600' && !TITLE_RE.test(sel)) nv = '400'
  if (nv === '500' && BTN.test(sel) && !/\.(seg|tab)/.test(sel)) nv = '400'
  return nv
}
const sizeFor = (nv) => {
  nv = nv.replace(/var\(--fs-(\d+)(?:\s*,\s*[^()]*)?\)/g, (m, n) => (FS[n] ? `var(--t-${FS[n]})` : m))
  if (/^[\d.]+(px|em|rem)$/.test(nv)) nv = nv.endsWith('em') && !nv.endsWith('rem') ? 'var(--t-12)' : tokenForPx(nv.endsWith('rem') ? parseFloat(nv) * 16 : parseFloat(nv))
  return nv
}
/** The `font` shorthand: `[style] [weight] size[/line-height] family`. The weight and the size get the same rules as their own properties; the line height is left alone
 *  (no rule of this sweep rewrites `line-height` either), and a value that is not a plain shorthand (`inherit`, a system keyword, a `calc()` size) is returned as it is. */
export function sweepFontShorthand(v, sel) {
  const m = v.match(/^((?:(?:italic|oblique|normal|small-caps)\s+)*)((?:(?:[1-9]00|bold(?:er)?|lighter)\s+)?)(var\(--fs-\d+(?:\s*,\s*[^()]*)?\)|[\d.]+(?:px|rem|em))(\/[^\s]+)?(\s+[\s\S]*)$/i)
  if (!m) return v
  const [, pre, w, size, lh = '', rest] = m
  const weight = w.trim() ? weightFor(w.trim(), sel) : ''
  return `${pre}${weight ? weight + ' ' : ''}${sizeFor(size)}${lh}${rest}`
}

/** The new body text of one leaf rule. */
function sweepBody(sel, body, masked, ctx) {
  const ds = declsOf(body, masked)
  const act = new Map() // decl -> null (delete) or the full replacement text
  const has = (p) => ds.find((d) => d.prop === p)
  const del = (d) => act.set(d, null)
  const put = (d, v) => act.set(d, `${d.raw}: ${v}${d.imp}`)
  const add = []
  const focusSel = /:focus/.test(sel)
  const nvs = new Map()
  // pass 1: per-declaration value changes
  for (const d of ds) {
    if (d.prop.startsWith('--')) continue
    let nv = d.value
    const { prop } = d
    if (prop === 'font-size') {
      nv = nv.replace(/var\(--fs-(\d+)(?:\s*,\s*[^()]*)?\)/g, (m, n) => (FS[n] ? `var(--t-${FS[n]})` : m))
      nv = nv.replace(/^var\(--prompt-fs,\s*15px\)$/, 'var(--prompt-fs, var(--t-15))') // the user's composer size (Settings > Appearance) keeps its own variable over the 15 step
      if (/^[\d.]+(px|em|rem)$/.test(nv)) nv = nv.endsWith('em') && !nv.endsWith('rem') ? 'var(--t-12)' : tokenForPx(nv.endsWith('rem') ? parseFloat(nv) * 16 : parseFloat(nv))
    } else if (prop === 'font-weight') {
      nv = weightFor(nv, sel)
    } else if (prop === 'font') nv = sweepFontShorthand(nv, sel)
    else if (prop === 'letter-spacing' && !/^(0|0px|normal|inherit)$/.test(nv)) { del(d); continue }
    else if (prop === 'text-transform' && nv === 'uppercase') { del(d); continue }
    else if (prop === 'outline') {
      if (/^(none|0)\b/.test(nv)) { if (!keepsOutlineNone(sel)) { del(d); continue } }
      else if (focusSel && /^[12]px\b/.test(nv)) { del(d); const o = has('outline-offset'); if (o) del(o); continue } // an old local ring; a 3px --focus-ring-color rule is the system ring and stays
      else nv = nv.replace(/^2px\b/, '3px').replace(/var\(--info\)/g, 'var(--accent)')
    } else if (prop === 'outline-color' || prop === 'outline-style') nv = nv.replace(/var\(--info\)/g, 'var(--accent)')
    if (/^(border|border-(top|right|bottom|left|block|inline)(-start|-end)?)$/.test(prop)) nv = nv.replace(/^1px\b/, 'var(--hairline)')
    else if (/^border(-(top|right|bottom|left|block|inline)(-start|-end)?)?-width$/.test(prop)) nv = nv.replace(/^1px$/, 'var(--hairline)')
    else if (prop === 'box-shadow') nv = nv.replace(/(^|[\s,(])(inset\s+)?(-?0)\s+(-?0)\s+0\s+1px\b/g, (m, pre, ins, x, y) => `${pre}${ins ?? ''}${x} ${y} 0 var(--hairline)`)
    nv = convertColors(nv, ctx.defined)
    nvs.set(d, nv)
    if (nv !== d.value) put(d, nv)
  }
  // pass 2: opacity dims (they read the converted colour)
  for (const d of ds) {
    if (d.prop !== 'opacity' || !/^0?\.\d+$/.test(d.value) || ctx.inKeyframes || DECORATIVE_OPACITY_RE.test(sel)) continue
    const o = parseFloat(d.value)
    const color = has('color')
    const cv = color ? nvs.get(color) ?? color.value : ''
    const setColor = (v) => put(color, v)
    const addp = (s) => add.push(s + d.imp) // a dim that was !important is replaced by !important declarations
    if (/input\[type=['"](checkbox|radio)/.test(sel) && /:disabled/.test(sel)) addp('accent-color: var(--ctl-accent-off)')
    else if (/:hover:not\(:disabled\)/.test(sel) && /setup-primary/.test(sel)) addp('background: var(--accent-hover)')
    else if (DISABLED_SEL.test(sel)) {
      if (color) setColor('var(--label-3)'); else addp('color: var(--label-3)')
      if (BUTTONISH.test(sel) && !has('background') && !has('background-color')) addp('background-color: var(--fill-disabled)')
    } else if (opacityLevel(o) !== 0 && !(o >= 0.6 && /^var\(--text-3\)$/.test(cv))) {
      // readable secondary text is the secondary label; only a deep dim (< 0.5) reaches the tertiary label, which is placeholder and disabled level
      const label = o >= 0.5 ? 'var(--label-2)' : 'var(--label-3)'
      if (!color) addp(`color: ${label}`)
      else if (NEUTRAL_TEXT.test(cv)) setColor(label)
      else setColor(`color-mix(in srgb, ${cv} ${pct(o)}, transparent)`)
      const tr = has('transition')
      if (tr && /^opacity\b/.test(tr.value)) put(tr, tr.value.replace(/^opacity\b/, 'color'))
    }
    del(d)
  }
  let out = body
  for (const d of [...act.keys()].sort((a, b) => b.start - a.start)) {
    const t = act.get(d)
    if (t === null) {
      let end = d.end
      if (out[end] === ';') end++
      while (out[end] === ' ') end++
      out = out.slice(0, d.start) + out.slice(end)
    } else out = out.slice(0, d.start) + t + out.slice(d.end)
  }
  if (add.length) {
    const t = out.replace(/\s+$/, '')
    const tail = out.slice(t.length)
    out = `${t}${/;$/.test(t) || !t.trim() ? '' : ';'} ${add.join('; ')};${tail || ' '}`
  }
  return out
}

export function sweepCss(src, file = '', defined = new Set()) {
  const m = mask(src)
  const kf = keyframeRanges(m)
  let out = '', last = 0
  const re = /([^{}]*)\{([^{}]*)\}/g
  let x
  while ((x = re.exec(m))) {
    const preludeAll = src.slice(x.index, x.index + x[1].length)
    const sel = preludeAll.replace(/\/\*[\s\S]*?\*\//g, '').split(';').pop().trim()
    if (!sel || sel.startsWith('@')) continue
    const bodyStart = x.index + x[1].length + 1
    const body = src.slice(bodyStart, bodyStart + x[2].length)
    const nb = sweepBody(sel, body, x[2], { inKeyframes: kf.some(([a, b]) => x.index >= a && x.index < b), defined, file })
    if (nb === body) continue
    if (!nb.replace(/\/\*[\s\S]*?\*\//g, '').replace(/[;\s]/g, '') && !/\/\*/.test(preludeAll)) { // the rule emptied out: drop it with its line
      out += src.slice(last, x.index)
      last = x.index + x[0].length
      continue
    }
    out += src.slice(last, bodyStart) + nb
    last = bodyStart + body.length
  }
  return out + src.slice(last)
}

// ---------------------------------------------------------------------------------------------------------------- driver
export function cssFiles(dir) {
  const out = []
  const go = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) { if (n !== 'node_modules') go(p) } else if (n.endsWith('.css')) out.push(p) } }
  go(dir)
  return out
}
export function definedTokens(files) {
  const s = new Set()
  for (const f of files) for (const m of readFileSync(f, 'utf8').matchAll(/(--[\w-]+)\s*:/g)) s.add(m[1])
  return s
}
/** Literal colours left after the sweep, so a new unmapped colour is reported rather than silently kept. */
export function unmappedColors(src) {
  const out = []
  const m = mask(src)
  const re = /([^{}]*)\{([^{}]*)\}/g
  let x
  while ((x = re.exec(m))) {
    const bodyStart = x.index + x[1].length + 1
    for (const d of declsOf(src.slice(bodyStart, bodyStart + x[2].length), x[2])) if (!d.prop.startsWith('--') && LITERAL.test(d.value)) out.push(`${d.prop}: ${d.value}`)
  }
  return out
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const here = dirname(fileURLToPath(import.meta.url))
  const root = join(here, '..', 'packages', 'desktop', 'src', 'renderer', 'src')
  const check = process.argv.includes('--check')
  const files = cssFiles(root)
  const defined = definedTokens(files)
  let changed = 0
  for (const f of files) {
    const rel = relative(root, f).split(sep).join('/')
    if (rel === 'tokens-art.css') continue
    const src = readFileSync(f, 'utf8')
    const next = sweepCss(src, rel, defined)
    if (next !== src) { changed++; console.log(`${check ? 'would change' : 'changed'} ${rel}`); if (!check) writeFileSync(f, next) }
    for (const u of unmappedColors(next)) console.log(`unmapped colour in ${rel}: ${u.slice(0, 120)}`)
  }
  console.log(`${changed} file(s) ${check ? 'would change' : 'changed'}`)
  if (check && changed) process.exit(1)
}
