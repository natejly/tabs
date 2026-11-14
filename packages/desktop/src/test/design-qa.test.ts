import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { isModeCycleKey, isPlanKey } from '../renderer/src/lib/commands'

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8')
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '')
const css = strip(read('../renderer/src/styles.css'))
const wg = strip(read('../renderer/src/widgets/widgets.css'))
const rules = (c: string) => [...c.matchAll(/([^{}]+)\{([^}]*)\}/g)].map((m) => ({ sel: m[1]!.trim(), body: m[2]! }))

test('composer border is neutral in every state', () => {
  for (const r of rules(css).filter((r) => /\.composer(?![\w-])/.test(r.sel) && /(^|;)\s*border-color:/.test(r.body) && !/dragging/.test(r.sel)))
    assert.match(r.body, /border-color:\s*var\(--(border(-strong)?|control-border)\)/, r.sel)
  assert.doesNotMatch(css, /\.composer[^{]*:focus-within/)
  assert.doesNotMatch(css, /\.composer\.mode-(plan|skip)[^{]*\{[^}]*border-color/)
})

test('input focus has no accent halo; global focus ring is neutral', () => {
  for (const r of rules(css).filter((r) => /^(input|select|textarea)[^,]*:focus/.test(r.sel))) assert.doesNotMatch(r.body, /box-shadow:[^;]*accent/, r.sel)
  assert.match(css, /^:focus-visible \{ outline: 2px solid var\(--text-2\)/m)
})

test('mode labels use theme tokens, no raw orange', () => {
  assert.doesNotMatch(css + wg, /#f08a24/i)
  assert.match(css, /\.composer-meta\.mode-plan \.mode-plan-btn \{ color: var\(--warn\)/)
  assert.match(css, /\.composer-meta\.mode-skip \.mode-step \{ color: var\(--bad\)/)
})

test('done widgets and kbd keep full opacity', () => {
  assert.doesNotMatch(rules(wg).filter((r) => /\.wg\.done/.test(r.sel)).map((r) => r.body).join(), /opacity/)
  for (const r of rules(css).filter((r) => /\.kbd(?![\w-])|\.quick-keys/.test(r.sel))) assert.doesNotMatch(r.body, /opacity/, r.sel)
  assert.match(css, /\.badge\.pending \{[^}]*color: var\(--text-2\)/)
})

test('chat head is opaque', () => {
  assert.match(css, /\.chat-head \{ border-bottom: 0; position: relative; z-index: 3; background: var\(--bg\)/)
})

const key = (o: Partial<{ key: string; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean }>) => ({ key: 'x', shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, ...o })

test('plain Shift+Tab and Mod+Shift+M are the mode chords', () => {
  assert.equal(isModeCycleKey(key({ key: 'Tab', shiftKey: true }), true), true)
  assert.equal(isModeCycleKey(key({ key: 'Tab', shiftKey: true }), false), true)
  assert.equal(isModeCycleKey(key({ key: 'Tab' }), true), false)
  for (const m of ['ctrlKey', 'metaKey', 'altKey']) assert.equal(isModeCycleKey(key({ key: 'Tab', shiftKey: true, [m]: true }), true), false, m)
  assert.equal(isModeCycleKey(key({ key: 'M', shiftKey: true, metaKey: true }), true), true)
  assert.equal(isModeCycleKey(key({ key: 'm', shiftKey: true, ctrlKey: true }), false), true)
  assert.equal(isModeCycleKey(key({ key: 'm', shiftKey: true, ctrlKey: true }), true), false)
})

test('Mod+Shift+P is the Plan chord', () => {
  assert.equal(isPlanKey(key({ key: 'P', shiftKey: true, metaKey: true }), true), true)
  assert.equal(isPlanKey(key({ key: 'p', shiftKey: true, ctrlKey: true }), false), true)
  assert.equal(isPlanKey(key({ key: 'p', shiftKey: true, ctrlKey: true }), true), false)
  assert.equal(isPlanKey(key({ key: 'p', metaKey: true }), true), false)
})

test('mode label is plain text, no pill, no glow', () => {
  const r = rules(css).find((r) => r.sel === '.mode-label')!
  assert.doesNotMatch(r.body, /border-radius|border:\s*1px|box-shadow|accent/)
  assert.doesNotMatch(r.body, /background:(?!\s*none)/)
  assert.match(r.body, /font-weight:\s*600/)
})

test('bot reactions carry no robot mark', () => {
  assert.doesNotMatch(read('../renderer/src/components/entries/reactions.tsx'), /🤖/)
})

test('no focus rule in renderer CSS uses accent, warn or bad', () => {
  for (const f of ['../renderer/src/styles.css', '../renderer/src/widgets/widgets.css', '../renderer/src/motion.css'])
    for (const r of rules(strip(read(f))).filter((r) => /:focus/.test(r.sel))) assert.doesNotMatch(r.body, /var\(--(accent|warn|bad)/, `${f} ${r.sel}`)
  assert.doesNotMatch(css, /\.composer\.dragging[^{]*\{[^}]*accent/)
})
