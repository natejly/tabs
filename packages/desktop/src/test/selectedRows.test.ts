import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { inactiveLook } from '../renderer/src/lib/windowState'

const css = (f: string) => readFileSync(new URL(`../renderer/src/${f}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const rules = (f: string) => [...css(f).matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1]!.trim().replace(/\s+/g, ' '), body: m[2]! }))

test('inactiveLook: force-key pins the state, otherwise the window decides', () => {
  assert.equal(inactiveLook(true, 'true'), false)
  assert.equal(inactiveLook(false, 'false'), true)
  assert.equal(inactiveLook(true), true)
  assert.equal(inactiveLook(false, undefined), false)
  assert.equal(inactiveLook(false, undefined, true), false, 'main says key: a focused <webview> does not make the window inactive')
  assert.equal(inactiveLook(false, undefined, false), true)
  assert.equal(inactiveLook(true, undefined, true), true, 'minimized or covered')
})

// NM-005: every selected-row class paints with --sel-bg (grey --sel-bg-inactive in a window that is not key); none may read --accent.
const SELECTED = ['.rail-row.active', ".set-nav [role='tab'][aria-selected='true']", '.palette-list li.sel', '.doc-list > li.on', '.ftree-row.on', '.lib-row[aria-current]']
test('selected rows read --sel-bg and --sel-fg, never --accent', () => {
  const all = ['styles.css', 'structure.css', 'liquid-sidebar.css', 'liquid-overlay.css'].flatMap(rules)
  for (const s of SELECTED) {
    const mine = all.filter((r) => r.sel.split(',').some((x) => x.trim().endsWith(s)) && /(^|;)\s*background(-color)?:/.test(r.body))
    assert.ok(mine.some((r) => /background:\s*var\(--sel-bg\)/.test(r.body)), `${s} has no --sel-bg rule`)
    for (const r of mine) assert.ok(!/background(-color)?:[^;]*--accent(?!-soft)/.test(r.body) || /--sel-bg/.test(r.body), `${s} paints with --accent: ${r.sel}`)
  }
})

test('html.inactive: --sel-bg-inactive, --ctl-accent-off and the ring are defined; the glass sidebar row reads --sel-*', () => {
  const st = css('styles.css')
  assert.match(st, /html\.inactive \{[^}]*--accent: var\(--ctl-accent-off\) !important/)
  assert.match(st, /html\.inactive \{ --sel-bg: var\(--sel-bg-inactive\); --sel-fg: var\(--sel-fg-inactive\)/)
  assert.match(st, /--sel-bg-inactive: var\(--sys-unemphasized-selected-content-background\)/)
  assert.match(st, /html\.inactive :is\(:focus-visible[^{]*\{ outline-color: transparent/)
  // The glass rail draws tiles, not rows, since LG-RAIL (b600eefb7): the selected one keeps its Bot tint while the window is key and goes grey when it is not.
  const grey = rules('liquid-sidebar.css').find((r) => r.sel.startsWith('html.glass.inactive') && /^\s*background: var\(--sel-bg-inactive\);?\s*$/.test(r.body))
  assert.deepEqual(grey?.sel.split(', '), ['bot', 'folder', 'site'].map((k) => `html.glass.inactive .rail-tile.rail-${k}.active:not([data-drop])`))
})
