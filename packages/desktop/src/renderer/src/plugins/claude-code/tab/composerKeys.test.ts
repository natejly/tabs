import assert from 'node:assert/strict'
import { test } from 'node:test'
import { enterAction, followUp } from './enterAction'
import { splitDrop } from './folders'
import { pastedTextFile } from './largePaste'
import { fenced, textOf } from './previewText'
import { NOT_RECALLING, recallKey, sentPrompts } from './recall'

const k = (o: Partial<{ metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }> = {}) => ({ metaKey: false, ctrlKey: false, shiftKey: false, ...o })

test('Enter follows the send shortcut, and Mod on top does the opposite follow-up', () => {
  assert.equal(enterAction(k(), 'enter', 'a'), 'send')
  assert.equal(enterAction(k({ ctrlKey: true }), 'enter', 'a'), 'opposite')
  assert.equal(enterAction(k({ shiftKey: true }), 'enter', 'a'), 'newline')
  assert.equal(enterAction(k(), 'mod', 'a'), 'newline')
  assert.equal(enterAction(k({ metaKey: true }), 'mod', 'a'), 'send')
  assert.equal(enterAction(k({ metaKey: true, shiftKey: true }), 'mod', 'a'), 'opposite')
  assert.equal(enterAction(k(), 'modMultiline', 'a\nb'), 'newline')
  assert.equal(enterAction(k(), 'modMultiline', 'a'), 'send')
  assert.equal(followUp(undefined, false), 'steer')
  assert.equal(followUp(undefined, true), 'queue')
  assert.equal(followUp('queue', true), 'steer')
})

test('sent prompts come newest first, without repeats, Ultrathink or undelivered ones', () => {
  const rows = [{ kind: 'owner', text: 'one' }, { kind: 'text', text: 'reply' }, { kind: 'owner', text: 'Ultrathink: two' }, { kind: 'owner', text: 'two' }, { kind: 'owner', text: 'lost', undelivered: true }]
  assert.deepEqual(sentPrompts(rows), ['two', 'one'])
})

test('arrows walk the history from an empty box only, until the recall is edited', () => {
  const h = ['new', 'old\nlines']
  const a = recallKey('ArrowUp', '', 0, h, NOT_RECALLING)!
  assert.deepEqual(a, { at: 0, text: 'new' })
  const b = recallKey('ArrowUp', 'new', 3, h, a)!
  assert.equal(b.text, 'old\nlines')
  assert.equal(recallKey('ArrowUp', b.text, b.text.length, h, b), null) // the caret goes up a line first
  assert.equal(recallKey('ArrowDown', b.text, b.text.length, h, b)!.text, 'new')
  assert.equal(recallKey('ArrowDown', 'new', 3, h, a)!.text, '')
  assert.equal(recallKey('ArrowUp', 'new edited', 0, h, a), null)
  assert.equal(recallKey('ArrowUp', 'typing', 0, h, NOT_RECALLING), null)
})

test('a long paste becomes a text file; a short or inline one stays in the box', () => {
  const big = 'x'.repeat(32 * 1024)
  assert.match(pastedTextFile(big, '', false, true)!.name, /^pasted-text-\d{6}\.txt$/)
  assert.equal(pastedTextFile(big, '', true, true), null)
  assert.equal(pastedTextFile(big, '', false, false), null)
  assert.equal(pastedTextFile('short', '', false, true), null)
  assert.ok(pastedTextFile('x'.repeat(120_001), '', false, false), 'over the message limit it cannot go in whatever the switch says')
})

test('a dropped folder gives its path and is never uploaded', () => {
  const item = (name: string, dir: boolean) => ({ getAsFile: () => new File([], name), webkitGetAsEntry: () => ({ isDirectory: dir }) }) as unknown as DataTransferItem
  const out = splitDrop([item('src', true), item('a.txt', false)], (f) => `/work/${f.name}`)
  assert.deepEqual(out.dirs, ['/work/src'])
  assert.deepEqual(out.files.map((f) => f.name), ['a.txt'])
})

test('a file preview reads text only, and no fence inside it can end the block', async () => {
  assert.equal(await textOf(new Blob(['a\nb'])), 'a\nb')
  assert.equal(await textOf(new Blob([new Uint8Array([0x50, 0x4b, 3, 4])])), null)
  assert.equal(await textOf(new Blob(['x'.repeat(1024 * 1024 + 1)])), null)
  assert.equal(fenced('a.ts', '```\n<b>\n```'), '````ts\n```\n<b>\n```\n````')
})
