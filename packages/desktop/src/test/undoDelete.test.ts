import assert from 'node:assert/strict'
import { test } from 'node:test'
import { botDeleteCopy, crewDeleteCopy, deleteWithUndo, providerRemoveCopy, undoToken, UNDO_MS } from '../renderer/src/lib/undoDelete'

test('undo hands the server only the one-time token from the DELETE, never a payload to re-create from', async () => {
  assert.equal(undoToken({ ok: true, undo: 'tok' }), 'tok')
  assert.throws(() => undoToken({ ok: true }), /Nothing to restore/)
  assert.throws(() => undoToken(undefined))
  let got: unknown
  let run: () => void = () => {}
  await deleteWithUndo({ remove: async () => ({ ok: true, undo: 'tok-1' }), restore: async (d) => { got = undoToken(d) }, title: 't', description: 'd', toast: (_m, o) => { run = o.undo.run }, onError: () => {} })
  run()
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(got, 'tok-1')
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
