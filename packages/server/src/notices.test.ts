import assert from 'node:assert/strict'
import test from 'node:test'
import { msgOf } from '@boathouse/protocol'
import { emitNotice } from './notices.js'

test('a notice built from a message id keeps the English text and carries the id for translating clients', () => {
  const seen: Array<{ ch: string; p: { text: string; key: string; msg?: unknown } }> = []
  const hub = { publish: (ch: string, p: never) => { seen.push({ ch, p }) } } as never
  emitNotice({ hub }, 'a', 's', msgOf('{wanted} is offline. Running on {machine} instead.', { wanted: 'Mini', machine: 'Studio' }))
  emitNotice({ hub }, 'a', 's', 'Plain text still works.')
  assert.equal(seen[0]!.p.text, 'Mini is offline. Running on Studio instead.')
  assert.deepEqual(seen[0]!.p.msg, { id: '{wanted} is offline. Running on {machine} instead.', args: { wanted: 'Mini', machine: 'Studio' } })
  assert.equal(seen[1]!.p.msg, undefined)
})
