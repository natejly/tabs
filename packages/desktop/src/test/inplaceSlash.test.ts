import assert from 'node:assert/strict'
import { test } from 'node:test'
import { imageAlt, imageSrc } from '../renderer/src/plugins/docs/inplace/imagePaths'
import { LANGUAGES, langLabel, normalizeLang } from '../renderer/src/plugins/docs/inplace/languages'
import { filterSlash, SLASH_ITEMS } from '../renderer/src/plugins/docs/inplace/slash'

const ids = (q: string) => filterSlash(q).map((i) => i.id)

test('slash: empty query lists every item in menu order', () => {
  assert.deepEqual(ids(''), SLASH_ITEMS.map((i) => i.id))
  assert.deepEqual(ids('  '), SLASH_ITEMS.map((i) => i.id))
})
test('slash: title prefix beats keyword and substring matches', () => {
  assert.equal(ids('head')[0], 'h1')
  assert.deepEqual(ids('head').slice(0, 3), ['h1', 'h2', 'h3'])
  assert.equal(ids('to')[0], 'todo') // "To-do list" title prefix before "Bulleted list"-style keyword hits
  assert.equal(ids('table')[0], 'table')
})
test('slash: keywords and word starts find items; case is ignored', () => {
  assert.ok(ids('CHECKBOX').includes('todo'))
  assert.ok(ids('hr').includes('divider'))
  assert.ok(ids('lib').includes('image-library')) // "Image from Library": word start
  assert.deepEqual(ids('img').sort(), ['image-library', 'image-upload'])
  assert.deepEqual(ids('zzzz'), [])
})
test('slash: every item has a unique id and some keywords', () => {
  assert.equal(new Set(SLASH_ITEMS.map((i) => i.id)).size, SLASH_ITEMS.length)
  for (const i of SLASH_ITEMS) assert.ok(i.title && i.hint && i.keywords.length, i.id)
})
test('languages: aliases normalise to a listed id; unknown ones stay as written', () => {
  for (const [a, id] of [['ts', 'typescript'], ['JS', 'javascript'], ['sh', 'bash'], ['html', 'xml'], ['yml', 'yaml'], ['c++', 'cpp']] as const) assert.equal(normalizeLang(a), id)
  assert.equal(normalizeLang(null), '')
  assert.equal(normalizeLang('mermaid'), 'mermaid')
  assert.equal(langLabel('ts'), 'TypeScript')
  assert.equal(langLabel('mermaid'), 'mermaid')
  assert.equal(new Set(LANGUAGES.map((l) => l.id)).size, LANGUAGES.length)
})
test('images: path relative to the doc folder, escaped for markdown', () => {
  assert.equal(imageSrc('notes/pic one.png', 'notes'), 'pic%20one.png')
  assert.equal(imageSrc('assets/a.png', 'notes'), 'assets/a.png')
  assert.equal(imageSrc('a (1).png', ''), 'a%20%281%29.png')
  assert.equal(imageAlt('My [photo].jpeg'), 'My  photo')
})
