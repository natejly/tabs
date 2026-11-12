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
