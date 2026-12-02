import assert from 'node:assert/strict'
import { test } from 'node:test'
import computer from './index.js'

test('halt exists and stops nothing (setup timer is not agent work)', async () => {
  assert.equal(typeof computer.halt, 'function')
  assert.equal(await computer.halt!({} as never), 0)
})

test('iOS keeps its bespoke handoff card: no generic CardSpec for computer', () => {
  assert.equal(computer.client?.ios, 'bespoke')
  assert.equal(computer.cards, undefined)
})

test('widgets still include handoff, newfiles and delivered', () => {
  for (const k of ['computer.handoff', 'computer.newfiles', 'computer.delivered']) assert.ok(computer.widgets?.[k], k)
})

test('one delivered card: files declares files.delivered; a stored computer.delivered entry still parses and acts the same', async () => {
  const files = (await import('../files/index.js')).default
  const old = { files: [{ id: 'f1', name: 'a‮txt.pdf', size: 3, kind: 'pdf', version: 2 }], note: 'n' }
  assert.ok(files.widgets?.['files.delivered'])
  assert.equal(computer.widgets!['computer.delivered'], files.widgets!['files.delivered'])
  assert.deepEqual(computer.widgets!['computer.delivered']!.parse(old), files.widgets!['files.delivered']!.parse(old))
  assert.equal((computer.widgets!['computer.delivered']!.parse(old) as { files: { name: string }[] }).files[0]!.name, 'a txt.pdf') // bidi stripped: names are data
})
