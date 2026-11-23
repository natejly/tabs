import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Routine } from '@boathouse/protocol'
import { botDeleteCopy, crewDeleteCopy, deleteWithUndo, providerRemoveCopy, routinePayload, UNDO_MS } from '../renderer/src/lib/undoDelete'

const base = { id: 'r1', agentId: 'a1', name: 'Digest', prompt: 'Summarise', trigger: { kind: 'cron', cron: '0 9 * * *' }, until: false } as unknown as Routine

test('routine payload re-creates a prompt routine or a plain reminder', () => {
  assert.deepEqual(routinePayload(base), { agentId: 'a1', name: 'Digest', trigger: base.trigger, until: false, prompt: 'Summarise' })
  const rem = routinePayload({ ...base, reminder: 'Stretch' })
  assert.equal((rem as { reminder?: string }).reminder, 'Stretch')
  assert.equal('prompt' in rem, false)
})

test('deleteWithUndo deletes first, toasts for the undo window, and Undo restores', async () => {
  const calls: string[] = []
  let ms = 0
  let run: () => void = () => {}
  await deleteWithUndo({
    remove: async () => { calls.push('remove') },
    restore: async () => { calls.push('restore') },
    title: 'Routine deleted', description: 'Undo to bring it back.',
    toast: (_m, o) => { ms = o.ms; run = o.undo.run }, onChange: () => calls.push('change'), onError: () => calls.push('error'),
  })
  assert.deepEqual(calls, ['remove', 'change'])
  assert.equal(ms, UNDO_MS)
  run()
  await new Promise((r) => setTimeout(r, 0))
  assert.deepEqual(calls, ['remove', 'change', 'restore', 'change'])
})

test('a failed delete shows no toast; a failed undo reports the error', async () => {
  let toasted = false
  await assert.rejects(deleteWithUndo({ remove: async () => { throw new Error('no') }, restore: async () => 1, title: 't', description: 'd', toast: () => { toasted = true }, onError: () => {} }))
  assert.equal(toasted, false)
  let err: unknown
  let run: () => void = () => {}
  await deleteWithUndo({ remove: async () => {}, restore: async () => { throw new Error('gone') }, title: 't', description: 'd', toast: (_m, o) => { run = o.undo.run }, onError: (e) => { err = e } })
  run()
  await new Promise((r) => setTimeout(r, 0))
  assert.equal((err as Error).message, 'gone')
})

test('confirm copy names what is lost', () => {
  const b = botDeleteCopy('Bot 08')
  for (const w of ['chats', 'routines', 'files', 'memories', 'archive']) assert.match(b.body, new RegExp(w))
  assert.match(crewDeleteCopy('Crew', 3, true).body, /3 shared files/)
  assert.match(crewDeleteCopy('Crew', 1, false).body, /move to the main Bot/)
  assert.match(providerRemoveCopy('Groq', []).body, /saved key/)
  assert.match(providerRemoveCopy('Groq', ['Bot 1']).body, /Bot 1 uses it/)
})
