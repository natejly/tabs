import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { QUICK_ALL_SPACES, quickWindowOptions } from '../main/quickWindow'

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

test('NM-022: on macOS the quick window is a vibrancy NSPanel with the OS corner and shadow', () => {
  const o = quickWindowOptions({ platform: 'darwin', vibrant: true, opaqueBg: '#fff' })
  assert.equal(o.type, 'panel')
  assert.equal('vibrancy' in o && o.vibrancy, 'popover')
  assert.equal(o.roundedCorners, true)
  assert.equal(o.hasShadow, true)
  assert.equal(o.transparent, false)
  assert.equal(o.frame, false)
})

test('NM-022: the quick panel material follows light or dark, live through followLook, and the page repaints when shown', () => {
  const d = quickWindowOptions({ platform: 'darwin', vibrant: true, opaqueBg: '#fff', dark: true })
  assert.equal('vibrancy' in d && d.vibrancy, 'sidebar')
  assert.match(src('main/quick-entry.ts'), /followLook\(w\)/)
  assert.match(src('renderer/src/components/QuickEntry.tsx'), /visibilitychange/)
})

test('NM-022: other platforms get no panel type; Reduce Transparency gets an opaque rounded window', () => {
  assert.equal('type' in quickWindowOptions({ platform: 'linux', vibrant: false, opaqueBg: '#fff' }), false)
  const o = quickWindowOptions({ platform: 'darwin', vibrant: false, opaqueBg: '#123456' })
  assert.equal(o.backgroundColor, '#123456')
  assert.equal('vibrancy' in o, false)
  assert.equal(o.roundedCorners, true)
})

test('NM-022: shows over a full-screen Space without changing the process type, and never steals activation', () => {
  assert.deepEqual({ ...QUICK_ALL_SPACES }, { visibleOnFullScreen: true, skipTransformProcessType: true })
  const s = src('main/quick-entry.ts')
  assert.doesNotMatch(s, /steal/)
  assert.doesNotMatch(s, /app\.focus/)
  assert.match(s, /setVisibleOnAllWorkspaces\(true, \{ \.\.\.QUICK_ALL_SPACES \}\)/)
  assert.match(s, /quickWindowOptions\(/)
})

test('NM-022: .quick-* styles live in quick.css only; the page paints no card, border, blur or ring', () => {
  for (const f of ['renderer/src/styles.css', 'renderer/src/glass.css', 'renderer/src/liquid-overlay.css']) assert.doesNotMatch(src(f), /\.quick(-[a-z]+)?[ ,{:.>]/, f)
  assert.match(src('renderer/src/main.tsx'), /import '\.\/quick\.css'/)
  const css = src('renderer/src/quick.css')
  const card = /\.quick-card \{([^}]*)\}/.exec(css)?.[1] ?? ''
  assert.match(card, /background: transparent/)
  assert.match(card, /border: 0/)
  assert.match(card, /box-shadow: none/)
  assert.doesNotMatch(css, /backdrop-filter|border: var\(--hairline\)/)
  assert.match(css, /font-size: var\(--t-22\); line-height: 26px/) // 22/26 (the NM-S1 sweep spells 22px as the token)
  assert.match(css, /::placeholder \{ color: var\(--label-2\)/)
  assert.match(css, /textarea:focus[^{]*\{ outline: 0; box-shadow: none; \}/)
})
