import assert from 'node:assert/strict'
import { test } from 'node:test'
import { appearanceVars, themeAttrs } from '../renderer/src/lib/appearance'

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
