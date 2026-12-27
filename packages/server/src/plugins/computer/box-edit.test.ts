import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeBox, FakeClaude, makeCtx } from '../../testutil.js'
import { targetOf } from '../../toolpipeline.js'
import type { ToolCtx } from '../../tools/types.js'
import { boxTools } from './tools.js'

const tool = (name: string) => boxTools.find((t) => t.name === name)!

function setup(initial: string) {
  const box = new FakeBox()
  const files = new Map([['/home/box/a.txt', initial]])
  Object.assign(box, {
    readFile: async (_a: string, p: string) => files.get(p) ?? '',
    writeFile: async (_a: string, p: string, content: string) => void files.set(p, content),
  })
  const m = makeCtx(new FakeClaude([]), box)
  const main = m.ctx.agents.ensureMain()
  const c = { ctx: m.ctx, t: targetOf(m.ctx, { agentId: main.id, sessionId: main.currentSessionId }), signal: new AbortController().signal } as unknown as ToolCtx
  return { ...m, files, c, edit: (i: Record<string, unknown>) => tool('box_edit_file').run({ path: '/home/box/a.txt', ...i }, c) }
}

test('box_edit_file: one replacement, refuses ambiguous, identical and missing old, replace_all counts', async () => {
  const s = setup('one two\ntwo three\n')
  assert.deepEqual([tool('box_edit_file').surface, tool('box_edit_file').surface === tool('box_write_file').surface], ['box_shell', true])
  assert.equal(await s.edit({ old: 'three', new: '3' }), 'Edited /home/box/a.txt: 1 replacement')
  assert.equal(s.files.get('/home/box/a.txt'), 'one two\ntwo 3\n')
  await assert.rejects(s.edit({ old: 'two', new: '2' }), /matches 2 times.*surrounding context/)
  assert.equal(s.files.get('/home/box/a.txt'), 'one two\ntwo 3\n')
  assert.equal(await s.edit({ old: 'two', new: '2', replace_all: true }), 'Edited /home/box/a.txt: 2 replacements')
  await assert.rejects(s.edit({ old: '2', new: '2' }), /identical/)
  await assert.rejects(s.edit({ old: 'zzz', new: 'y' }), /not found/)
  s.cleanup()
})

test('box_edit_file: refuses a file the read cut off', async () => {
  const s = setup('x'.repeat(10) + '\n[truncated: only the first 5 MB of this file is shown]')
  await assert.rejects(s.edit({ old: 'x', new: 'y' }), /too large to edit/)
  s.cleanup()
})

test('box_read_file: from/to return a lines header and the slice; a cut read says the line count and how to read a part', async () => {
  const lines = Array.from({ length: 5 }, (_, n) => `l${n + 1}`).join('\n')
  const s = setup(lines)
  const read = (i: Record<string, unknown>) => tool('box_read_file').run({ path: '/home/box/a.txt', ...i }, s.c)
  assert.equal(await read({}), lines)
  assert.equal(await read({ from: 2, to: 3 }), 'lines 2-3 of 5\nl2\nl3')
  assert.equal(await read({ from: 4 }), 'lines 4-5 of 5\nl4\nl5')
  s.files.set('/home/box/a.txt', 'x\n'.repeat(60_000))
  assert.match(await read({}), /^\[cut: the file has 60001 lines; read a part with from and to\]\n/)
  await assert.rejects(read({ from: 1, to: 60_000 }), /lines 1-60000 of 60001 are 119999 characters.*from 1 to 49989 fits/)
  assert.equal(String(await read({ from: 1, to: 49_989 })).length, 100_000, 'the header is counted in the limit')
  await assert.rejects(read({ from: 1, to: 49_990 }), /are 99979 characters.*from 1 to 49989 fits/)
  s.cleanup()
})

test('box_edit_file: refuses a file with invalid UTF-8 or NUL bytes (never writes back)', async () => {
  const s = setup('caf\uFFFD x') // what a Latin-1 byte decodes to
  await assert.rejects(s.edit({ old: 'x', new: 'y' }), /not UTF-8 text; use the shell/)
  s.files.set('/home/box/a.txt', 'a\0b')
  await assert.rejects(s.edit({ old: 'a', new: 'y' }), /not UTF-8 text/)
  assert.equal(s.files.get('/home/box/a.txt'), 'a\0b')
  s.cleanup()
})

test('box_read_file: numeric strings work; bad from/to are refused with the file length', async () => {
  const s = setup('a\nb\nc')
  const read = (i: Record<string, unknown>) => tool('box_read_file').run({ path: '/home/box/a.txt', ...i }, s.c)
  assert.equal(await read({ from: '2', to: '3' }), 'lines 2-3 of 3\nb\nc')
  await assert.rejects(read({ from: 0 }), /from must be 1 or more/)
  await assert.rejects(read({ from: 3, to: 2 }), /to \(2\) is before from \(3\)/)
  await assert.rejects(read({ from: 9 }), /past the end: the file has 3 lines/)
  await assert.rejects(read({ from: 'two' }), /whole line number/)
  s.cleanup()
})
