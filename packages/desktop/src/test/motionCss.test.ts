import assert from 'node:assert/strict'
import test from 'node:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ENTERS } from '../renderer/src/components/KeepAlive'

const ROOT = fileURLToPath(new URL('../renderer/src', import.meta.url))
const files = (readdirSync(ROOT, { recursive: true }) as string[]).filter((f) => f.endsWith('.css')).map((f) => join(ROOT, f))
interface Rule { sel: string; body: string; at: string; file: string }

/** Every rule of a stylesheet with the at-rules around it (nested style rules are not used in this app). */
function rulesOf(css: string, file: string): Rule[] {
  const out: Rule[] = [], src = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const walk = (from: number, to: number, at: string) => {
    for (let i = from; i < to;) {
      const open = src.indexOf('{', i), semi = src.indexOf(';', i)
      if (open < 0 || open >= to) return
      if (semi >= 0 && semi < open) { i = semi + 1; continue } // @import, @charset
      let depth = 1, end = open + 1
      while (end < to && depth) { const c = src[end++]; if (c === '{') depth++; else if (c === '}') depth-- }
      const sel = src.slice(i, open).trim().replace(/\s+/g, ' ')
      if (/^@(media|supports|layer|container|starting-style)/.test(sel)) walk(open + 1, end - 1, `${at} ${sel}`)
      else out.push({ sel, body: src.slice(open + 1, end - 1), at, file })
      i = end
    }
  }
  walk(0, src.length, '')
  return out
}

/** Split on `sep` outside parentheses and brackets. */
function split(s: string, sep: RegExp): string[] {
  const out: string[] = []; let depth = 0, cur = ''
  for (const c of s) {
    if (c === '(' || c === '[') depth++
    if (c === ')' || c === ']') depth--
    if (!depth && sep.test(c)) { out.push(cur); cur = '' } else cur += c
  }
  return [...out, cur].map((x) => x.trim()).filter(Boolean)
}
/** `:is(a, b) c` -> `a c`, `b c`. */
function expand(sel: string): string[] {
  const i = sel.search(/:(is|where)\(/)
  if (i < 0) return [sel]
  let depth = 0, end = sel.indexOf('(', i)
  const open = end
  do { if (sel[end] === '(') depth++; if (sel[end] === ')') depth--; end++ } while (depth)
  return split(sel.slice(open + 1, end - 1), /,/).flatMap((a) => {
    const [head, tail] = [sel.slice(0, i), sel.slice(end)]
    return expand(/[\w-]$/.test(head) && /^[a-z*]/i.test(a) ? `${a}${head}${tail}` : `${head}${a}${tail}`)
  })
}
const selectors = (s: string) => split(s, /,/).flatMap(expand)
/** A selector as compounds, each a set of its simple parts; `*` adds nothing. */
const compounds = (s: string) => split(s.replace(/\s*[>+~]\s*/g, ' '), /\s/).map((c) => (c.match(/::?[\w-]+(\([^)]*(\([^)]*\)[^)]*)*\))?|\.[\w-]+|#[\w-]+|\[[^\]]*\]|^[\w-]+/g) ?? []))
/** Does `list` (a selector of the exception list) also match everything `sel` matches? Its last compound must be part of sel's last, the rest must appear in order before it. */
function covers(list: string, sel: string): boolean {
  const a = compounds(list), b = compounds(sel)
  const within = (x: string[], y: string[]) => x.every((p) => {
    const not = /^:not\((.*)\)$/.exec(p)
    return y.includes(p) || (!!not && split(not[1]!, /,/).every((n) => y.some((q) => split(/^:not\((.*)\)$/.exec(q)?.[1] ?? '', /,/).includes(n))))
  })
  if (!within(a.at(-1)!, b.at(-1)!)) return false
  let j = b.length - 2
  for (let i = a.length - 2; i >= 0; i--) { while (j >= 0 && !within(a[i]!, b[j]!)) j--; if (j-- < 0) return false }
  return true
}

const all = [
  ...files.flatMap((f) => rulesOf(readFileSync(f, 'utf8'), relative(ROOT, f))),
  ...rulesOf(readFileSync(fileURLToPath(import.meta.resolve('sileo/styles.css')), 'utf8'), 'sileo/styles.css'), // the toasts: a library's entrance waits for focus like any other
]
/** What html.blurred lets run: every entrance that starts invisible (the test below keeps it whole). */
const running = all.filter((r) => r.sel.includes('html.blurred') && /animation-play-state:\s*running/.test(r.body)).flatMap((r) => selectors(r.sel)).map((s) => s.replace(/^html\.blurred\s+/, ''))
/** Keyframes that begin with the element invisible and end with it showing: paused on their first frame, the element is simply missing. */
function hidesAtStart(body: string): boolean {
  const steps = [...body.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ keys: m[1]!.split(',').map((k) => k.trim().replace('from', '0%').replace('to', '100%')), opacity: /(?:^|;)\s*opacity:\s*([^;]+)/.exec(m[2]!)?.[1]?.trim() }))
  const at = (k: string) => steps.find((s) => s.keys.includes(k) && s.opacity !== undefined)?.opacity
  const zero = (o?: string) => !!o && (parseFloat(o) === 0 || /^var\(--view-from/.test(o))
  return zero(at('0%')) && !zero(at('100%'))
}

test('covers: the matcher sees the list the way a browser does', () => {
  assert.deepEqual(selectors('html.x :is(.a, .b:not(.c, .d)) > *, .e'), ['html.x .a > *', 'html.x .b:not(.c, .d) > *', '.e'])
  assert.ok(covers('.chat', '.view > .chat[data-on]'))
  assert.ok(covers('.a .b', '.a.x > .y .b.z'))
  assert.ok(!covers('.a .b', '.b'))
  assert.ok(!covers('.chat', '.chat .row'))
  assert.ok(covers('.item:not(.kept)', '.item:not(.kept, .empty)'))
  assert.ok(!covers('.item:not(.kept)', '.item'), 'the list leaves out what the rule still animates')
})

test('a window without focus: nothing that fades in stays invisible (html.blurred pauses every animation but these)', () => {
  const frames = new Map(all.filter((r) => /^@keyframes /.test(r.sel)).map((r) => [r.sel.split(' ')[1]!, r.body]))
  assert.ok(running.length > 40, 'the exception list was found')
  const missing = new Set<string>(), checked = new Set<string>()
  for (const r of all) {
    if (r.sel.startsWith('@') || /prefers-reduced-motion:\s*reduce/.test(r.at) || /data-motion-off/.test(r.sel)) continue
    for (const [, value] of r.body.matchAll(/(?:^|;)\s*animation(?:-name)?:\s*([^;]+)/g)) {
      const names = split(value!, /,/).filter((a) => !/\binfinite\b/.test(a)).flatMap((a) => a.split(/\s+/)).filter((n) => frames.has(n) && hidesAtStart(frames.get(n)!))
      if (!names.length) continue
      for (const s of selectors(r.sel)) { checked.add(s); if (!running.some((l) => covers(l, s))) missing.add(`${r.file}: ${s} (${names.join(', ')})`) }
    }
  }
  assert.ok(checked.size > 40, `found the entrances (${checked.size})`)
  assert.deepEqual([...missing], [], 'add these selectors to the html.blurred list in motion.css')
})

/** Entrances that `ENTERS` may leave out: what a hidden view cannot replay. */
const NOT_IN_A_KEPT_VIEW: Record<string, string> = {
  '.settings-modal, .modal-backdrop, .palette, .ui-scrim, .ui-tip, .sel-bar, .selection-quote': 'over the app, not in a view',
  '.splash-over, .fullview, .dock-btn, .rail-tile.enter, .bw-ring, [data-sileo-header-inner]': 'beside the views: the shell, a window of its own, the sidebar, the layer of the Bot pages, the toasts',
  '.bs-tab, .bs-ico :is(.favicon, .favicon-tile), .bs-aud, .bs-rec': 'the tab strip sits in the window row, which stays up',
  '.ui-pop, .ui-dialog, .thread-menu, .ctx-pop, .bar-pop, .dock-pop': 'popovers and dialogs unmount when they close',
  '.transcript-col > .enter > *': 'the class comes off as the chat hides (noteArrive)',
  '.entry-leave': 'on its way out, dropped by a timer',
  '.greet-ava, .greet-body > .assistant, .greet-role, .greet-opt, .thread-peek': 'nothing draws these now',
}
test('a view that comes back: everything in it with an entrance is marked as shown (display:none restarts them all)', () => {
  const marked = selectors(ENTERS), exempt = Object.keys(NOT_IN_A_KEPT_VIEW).flatMap(selectors)
  const missing = running.filter((s) => !/::(before|after)$/.test(s) && ![...marked, ...exempt].some((l) => covers(l, s)))
  assert.deepEqual(missing, [], 'add these selectors to ENTERS in KeepAlive.tsx')
  const starting = all.filter((r) => r.at.includes('@starting-style') && !r.at.includes('prefers-reduced-motion')).flatMap((r) => selectors(r.sel).map((s) => s.replace(/^html\S*\s+/, '')))
  assert.ok(starting.length > 5, 'found the @starting-style rules')
  assert.deepEqual(starting.filter((s) => !exempt.some((l) => covers(l, s)) && !(s.endsWith(':not([data-shown])') && marked.some((l) => covers(l, s)))), [], 'add these to ENTERS, and :not([data-shown]) to the rule')
})
