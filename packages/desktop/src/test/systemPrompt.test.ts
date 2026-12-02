import assert from 'node:assert/strict'
import { test } from 'node:test'
import { blockTitles, forRendering } from '../renderer/src/lib/systemPrompt'

test('rendering: plain lines stay separate paragraphs, lists stay one list', () => {
  assert.equal(forRendering('one\ntwo'), 'one\n\ntwo')
  assert.equal(forRendering('- a\n- b'), '- a\n- b')
  assert.equal(forRendering('1. a\n2. b\nafter'), '1. a\n2. b\n\nafter')
  assert.equal(forRendering('Rules:\n- a'), '**Rules:**\n\n- a')
  assert.equal(forRendering('a\n\nb'), 'a\n\nb')
})

test('block titles follow systemBlocks order', () => {
  const b = (text: string) => ({ text, cached: false })
  assert.deepEqual(blockTitles([b('p'), b('persona'), b('Not connected: x'), b('m1'), b('m2')]), ['Product prompt', "This Bot's persona and instructions", 'Connection state', 'Plugin context 1', 'Plugin context 2'])
})

test('rendering: tag-like text stays visible, code stays untouched', () => {
  const out = forRendering('Kit: <Section id>, <Checkbox>, <Table> and `<code>`')
  for (const n of ['Section', 'Checkbox', 'Table']) assert.ok(out.includes(`\\<${n}`))
  assert.ok(out.includes('`<code>`'))
})

test('rendering: fenced code is left exactly as written (``` and ~~~)', () => {
  const a = 'x\n```\nkey:\nnext <tag>\n```\ny'
  assert.equal(forRendering(a), 'x\n\n```\nkey:\nnext <tag>\n```\n\ny')
  const b = '~~~\nRules:\n<Box>\n~~~'
  assert.equal(forRendering(b), b)
})

test('rendering: table rows stay one block', () => {
  assert.equal(forRendering('| a | b |\n|---|---|\n| 1 | 2 |'), '| a | b |\n|---|---|\n| 1 | 2 |')
})

test('rendering: an indented child line is not turned into bold or a paragraph', () => {
  assert.equal(forRendering('- parent\n  - child:\n  - child two'), '- parent\n  - child:\n  - child two')
  assert.equal(forRendering('    code <x>\n    more:'), '    code <x>\n    more:')
})

test('rendering: list items that end in a colon stay list items', () => {
  assert.equal(forRendering('1. Steps:\n2. Next'), '1. Steps:\n2. Next')
  assert.equal(forRendering('- Options:\n- More'), '- Options:\n- More')
})

test('rendering: backslash-escaped tags are not added inside tilde fences or indented code', () => {
  assert.ok(!forRendering('~~~\n<a>\n~~~').includes('\\<'))
  assert.ok(!forRendering('    <a>').includes('\\<'))
})
