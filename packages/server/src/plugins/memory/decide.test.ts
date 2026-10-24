import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { MemoryStore } from '../../slots.js'
import { applyDecision, decide, setDecider } from './decide.js'

describe('decide', { concurrency: 1 }, () => {

test('stub adds a new fact and noops an identical line', async () => {
  assert.deepEqual(await decide([], 'Sister is Ada'), { action: 'ADD', text: 'Sister is Ada' })
  assert.deepEqual(
    await decide([{ id: 'owner:0', text: 'Sister is Ada', scope: 'owner' }], 'sister   is ada'),
    { action: 'NOOP', text: 'sister   is ada', id: 'owner:0' },
  )
  assert.equal((await decide([{ id: 'owner:0', text: 'Lives in Austin', scope: 'owner' }], 'Lives in Brooklyn')).action, 'ADD')
})

test('setDecider replaces the stub', async () => {
  setDecider(() => ({ action: 'SUPERSEDE', text: 'Lives in Brooklyn', id: 'owner:0' }))
  try {
    assert.deepEqual(await decide([{ id: 'owner:0', text: 'Lives in Austin', scope: 'owner' }], 'Lives in Brooklyn'), {
      action: 'SUPERSEDE', text: 'Lives in Brooklyn', id: 'owner:0',
    })
  } finally {
    setDecider(undefined)
  }
})

function fakeStore() {
  const notes: { text: string; scope?: string; source?: string }[] = []
  const edits: { id: string; text: string }[] = []
  const removed: string[] = []
  const store = {
    async note(_agentId: string, text: string, o?: { scope?: string; source?: string }) {
      notes.push({ text, scope: o?.scope, source: o?.source })
      return 'saved'
    },
    async edit(id: string, text: string) {
      edits.push({ id, text })
      return true
    },
    async remove(id: string) {
      removed.push(id)
      return true
    },
  }
  return { notes, edits, removed, store: store as unknown as MemoryStore }
}

test('apply writes ADD, edits UPDATE, appends SUPERSEDE, skips NOOP', async () => {
  const m = fakeStore()
  const noted = () => m.notes.map((n) => `${n.scope}:${n.source}:${n.text}`)
  assert.equal(await applyDecision(m.store, 'bot', { action: 'NOOP', text: 'x' }), false)
  assert.deepEqual(noted(), [])
  assert.equal(await applyDecision(m.store, 'bot', { action: 'ADD', text: 'Sister is Ada' }), true)
  assert.deepEqual(noted(), ['owner:owner:Sister is Ada'])
  assert.equal(await applyDecision(m.store, 'bot', { action: 'UPDATE', text: 'Sister is Ada Lovelace', id: 'owner:0' }), true)
  assert.deepEqual(m.edits.map((e) => `${e.id}:${e.text}`), ['owner:0:Sister is Ada Lovelace'])
  assert.deepEqual(noted(), ['owner:owner:Sister is Ada'])
  assert.equal(await applyDecision(m.store, 'bot', { action: 'SUPERSEDE', text: 'Lives in Brooklyn', id: 'owner:0' }), true)
  assert.deepEqual(noted(), ['owner:owner:Sister is Ada', 'owner:owner:Lives in Brooklyn'])
  assert.deepEqual(m.removed.map((id) => id), [])
})

})
