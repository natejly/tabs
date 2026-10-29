import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { THEMES } from '@boathouse/protocol'
import { themeVars } from '../renderer/src/lib/appearance'
import { canvasTheme } from '../renderer/src/lib/canvasTheme'
import { CSS } from '../canvas-kit/kit'
import { HEIGHT_SCRIPT } from '../main/canvas'

const lum = (hex: string) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255); return 0.2126 * r + 0.7152 * g + 0.0722 * b }

test('every theme maps to canvas vars; dark themes get a dark bg', () => {
  for (const def of THEMES) {
    const v = themeVars(def)
    const c = canvasTheme((n) => v[n] ?? '', def.base === 'dark')
    for (const k of ['--bh-bg', '--bh-fg', '--bh-mute', '--bh-line', '--bh-accent', '--bh-soft']) assert.ok(c.vars[k], `${def.id} ${k}`)
    assert.equal(c.scheme, def.base)
    assert.ok(def.base === 'dark' ? lum(c.vars['--bh-bg']) < 0.35 : lum(c.vars['--bh-bg']) > 0.5, def.id)
  }
})

test('accent override reaches the canvas accent', () => {
  const v = themeVars(THEMES[0]!, 'green')
  assert.equal(canvasTheme((n) => v[n] ?? '', true).vars['--bh-accent'], v['--accent'])
})

test('kit css reads --bh vars with a prefers-color-scheme fallback; page script applies them', () => {
  assert.match(CSS, /background:var\(--bh-bg\)/)
  assert.match(CSS, /prefers-color-scheme:dark/)
  assert.match(HEIGHT_SCRIPT, /canvas-theme/)
})

test('canvas iframe css no longer hardcodes white', () => {
  const css = readFileSync(new URL('../renderer/src/styles.css', import.meta.url), 'utf8')
  for (const sel of ['.viewer-frame', '.doc-frame', '.resizable-embed-body iframe', '.md-embed > iframe']) {
    const line = css.split('\n').find((l) => l.startsWith(sel + ' {'))!
    assert.ok(line && !/#fff/.test(line) && /var\(--surface\)/.test(line), sel)
  }
})
