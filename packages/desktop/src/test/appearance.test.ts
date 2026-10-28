import assert from 'node:assert/strict'
import { test } from 'node:test'
import { appearanceVars, fontStack, themeAttrs } from '../renderer/src/lib/appearance'

test('defaults override nothing', () => {
  assert.deepEqual(appearanceVars({ fontFamily: 'system', density: 'default', accent: 'default', radius: 'default', chatWidth: 'default' }, true), {})
})

test('look settings map to css vars', () => {
  const v = appearanceVars({ density: 'compact', accent: 'blue', radius: 'sharp', chatWidth: 'wide', fontFamily: 'serif' }, false)
  assert.equal(v['--fs-2'], '13px')
  assert.equal(v['--lh-2'], '18px')
  assert.equal(v['--accent'], '#0a63d6')
  assert.equal(v['--radius-md'], '4px')
  assert.equal(v['--col-w'], '960px')
  assert.match(v['--font'], /New York/)
  assert.equal(appearanceVars({ accent: 'blue' }, true)['--accent'], '#62a8ff')
})

test('cream is a light variant; system follows the OS', () => {
  assert.deepEqual(themeAttrs('cream', true), { theme: 'light', tone: 'cream' })
  assert.deepEqual(themeAttrs('system', true), { theme: 'dark' })
  assert.deepEqual(themeAttrs('light', true), { theme: 'light' })
})

test('font stacks: curated, local, mono, fallbacks', () => {
  assert.match(fontStack('rounded', 'ui'), /^ui-rounded/)
  assert.match(fontStack('inter', 'ui'), /Inter Variable/)
  assert.match(fontStack('quattro', 'ui'), /iA Writer Quattro S.*IBM Plex Sans/)
  assert.match(fontStack('local:Helvetica Neue', 'ui'), /^'Helvetica Neue', -apple-system/)
  assert.match(fontStack('local:Menlo', 'mono'), /^'Menlo', ui-monospace/)
  assert.match(fontStack('berkeley', 'mono'), /^'Berkeley Mono', Menlo, ui-monospace/)
  assert.match(fontStack('jetbrains', 'mono'), /JetBrains Mono Variable/)
  assert.match(fontStack('nope', 'ui'), /^-apple-system/)
  assert.doesNotMatch(fontStack("local:x';}body{", 'ui'), /[;{}]/)
})

test('fonts and text size map to vars; textSize beats density; defaults stay empty', () => {
  const v = appearanceVars({ fontFamily: 'plex', monoFont: 'fira', textSize: 3, density: 'compact' }, false)
  assert.match(v['--font'], /IBM Plex Sans/)
  assert.match(v['--mono'], /Fira Code Variable/)
  assert.equal(v['--fs-2'], '17px')
  assert.equal(v['--lh-2'], '26px')
  assert.equal(appearanceVars({ density: 'comfortable' }, false)['--fs-2'], '15px')
  assert.equal(appearanceVars({ density: 'comfortable', textSize: 0 }, false)['--fs-2'], undefined)
  assert.deepEqual(appearanceVars({ fontFamily: 'system', monoFont: 'system', textSize: 0 }, true), {})
})
