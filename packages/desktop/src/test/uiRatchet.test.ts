// Ratchet: no new one-offs where a primitive exists. Per-file ceilings for raw <button> and hand-rolled outside-press listeners in components, and a frozen list of -pop / -menu CSS classes.
// Counts may only go down. When you migrate a file, run `UPDATE_UI_RATCHET=1 pnpm --filter @boathouse/desktop test` (or this one file) to lower the baseline in uiRatchet.baseline.json.
// Use Button, Menu, Popover, Dialog, Tooltip from `ui` instead (docs/ui/REFERENCE.md).
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { test } from 'node:test'

const SRC = new URL('../renderer/src/', import.meta.url).pathname
const BASELINE = new URL('./uiRatchet.baseline.json', import.meta.url).pathname
const files = (ext: string): string[] => {
  const out: string[] = []
  const walk = (d: string) => { for (const n of readdirSync(d)) { const p = join(d, n); statSync(p).isDirectory() ? walk(p) : p.endsWith(ext) && out.push(p) } }
  walk(SRC)
  return out.map((p) => relative(SRC, p).split(sep).join('/')).filter((r) => !r.startsWith('ui/') && r !== 'ui.tsx' && !r.includes('PrimitivesGallery')).sort()
}
const read = (r: string) => readFileSync(join(SRC, r), 'utf8')
const count = (s: string, re: RegExp) => (s.match(re) ?? []).length

function measure() {
  const buttons: Record<string, number> = {}, outside: Record<string, number> = {}
  for (const f of files('.tsx')) {
    const s = read(f)
    const b = count(s, /<button[\s>]/g)
    if (b) buttons[f] = b
    const o = count(s, /(?:document|window)\.addEventListener\(\s*['"](?:mousedown|pointerdown)['"]/g)
    if (o) outside[f] = o
  }
  const popClasses = new Set<string>()
  for (const f of files('.css')) for (const m of read(f).replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/\.([a-z][a-z0-9]*(?:-[a-z0-9]+)*-(?:pop|menu))(?![\w-])/g)) if (!m[1]!.startsWith('ui-')) popClasses.add(m[1]!) // `ui-pop` is the Popover primitive's own class (motion.css animates it)
  return { buttons, outside, popClasses: [...popClasses].sort() }
}

const now = measure()
if (process.env.UPDATE_UI_RATCHET) writeFileSync(BASELINE, JSON.stringify(now, null, 2) + '\n')
const base = JSON.parse(readFileSync(BASELINE, 'utf8')) as ReturnType<typeof measure>

const ceiling = (what: string, cur: Record<string, number>, was: Record<string, number>, hint: string) => {
  for (const [f, n] of Object.entries(cur)) assert.ok(n <= (was[f] ?? 0), `${f}: ${n} ${what} (limit ${was[f] ?? 0}). ${hint}`)
  const lower = Object.entries(was).filter(([f, n]) => (cur[f] ?? 0) < n).map(([f, n]) => `${f} ${n} -> ${cur[f] ?? 0}`)
  if (lower.length) console.log(`ui ratchet: ${what} can be tightened (UPDATE_UI_RATCHET=1): ${lower.join(', ')}`)
}

test('no new raw <button> outside ui/: use Button (or MenuTrigger / PopoverTrigger for a popup trigger)', () => {
  ceiling('raw <button>', now.buttons, base.buttons, 'Use <Button> from ui; icon-only buttons need aria-label.')
})
test('no new hand-rolled outside-press listeners: Popover, Menu and Dialog handle outside press, Escape and focus return', () => {
  ceiling('document/window mousedown|pointerdown listeners', now.outside, base.outside, 'Use Popover, Menu or Dialog (useDismiss).')
})
test('no new -pop or -menu popover classes: use Popover / Menu (class names ending in -pop or -menu)', () => {
  const added = now.popClasses.filter((c) => !base.popClasses.includes(c))
  assert.deepEqual(added, [], `new popover-like CSS classes ${added.join(', ')}: build it with Popover or Menu instead (docs/ui/REFERENCE.md)`)
  const gone = base.popClasses.filter((c) => !now.popClasses.includes(c))
  if (gone.length) console.log(`ui ratchet: -pop/-menu classes gone, tighten with UPDATE_UI_RATCHET=1: ${gone.join(', ')}`)
})

test('icon-only <Button ... /> (no children) carries an aria-label or a tip', () => {
  const bad: string[] = []
  for (const f of files('.tsx')) for (const m of read(f).matchAll(/<Button\b((?:[^<>]|=>)*?)\/>/g)) if (!/aria-label|tip=/.test(m[1]!)) bad.push(`${f}: ${m[1]!.trim().slice(0, 60)}`)
  assert.deepEqual(bad, [], 'icon-only buttons need an accessible name')
})
