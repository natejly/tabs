import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clearSession, getSessions, registerSession, subscribe, updateSession, type DockSession } from '../renderer/src/lib/dock'

const s = (id: string, label = id): DockSession => ({ id, plugin: 'p', icon: 'mic', label, status: 'live', controls: [] })
const ids = () => getSessions().map((x) => x.id)

test('register, replace by id, keep insertion order', () => {
  registerSession(s('a')); registerSession(s('b'))
  registerSession(s('a', 'A2'))
  assert.deepEqual(ids(), ['a', 'b'])
  assert.equal(getSessions()[0].label, 'A2')
})

test('update merges; a missing id is a no-op', () => {
  const before = getSessions()
  updateSession('nope', { label: 'x' })
  assert.equal(getSessions(), before)
  updateSession('b', { label: 'B2', tone: 'rec' })
  assert.equal(getSessions()[1].label, 'B2')
  assert.equal(getSessions()[1].id, 'b')
})

test('clear removes; subscribers fire once per change; snapshot only changes on change', () => {
  let n = 0
  const off = subscribe(() => n++)
  const snap = getSessions()
  assert.equal(getSessions(), snap)
  clearSession('missing')
  assert.equal(n, 0)
  assert.equal(getSessions(), snap)
  clearSession('a')
  assert.equal(n, 1)
  assert.notEqual(getSessions(), snap)
  assert.deepEqual(ids(), ['b'])
  off()
  clearSession('b')
  assert.equal(n, 1)
  assert.deepEqual(ids(), [])
})
