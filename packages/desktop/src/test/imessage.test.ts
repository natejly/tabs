import assert from 'node:assert/strict'
import test from 'node:test'
import type { ImsgStatus } from '@boathouse/protocol'
import { fixIt, permissionRows, personOptions } from '../renderer/src/lib/imessage'

const st = (o: Partial<ImsgStatus> = {}): ImsgStatus => ({ fullDiskAccess: true, automation: true, contacts: true, hostApp: 'Terminal', ...o })
const get = (s: ImsgStatus | undefined, avail: boolean, key: string) => permissionRows(s, avail).find((r) => r.key === key)!

test('permissionRows: three rows, states from status', () => {
  assert.deepEqual(permissionRows(st(), true).map((r) => r.state), ['ok', 'ok', 'ok'])
  assert.deepEqual(permissionRows(st({ fullDiskAccess: false, automation: 'unknown', contacts: false }), true).map((r) => r.state), ['missing', 'unknown', 'missing'])
  assert.deepEqual(permissionRows(undefined, true).map((r) => r.state), ['unknown', 'unknown', 'unknown'])
  assert.deepEqual(permissionRows(st({ fullDiskAccess: false }), false).map((r) => r.state), ['unavailable', 'unavailable', 'unavailable'])
})

test('fixIt: right pane and button per missing permission, names the host app', () => {
  const f = fixIt(get(st({ fullDiskAccess: false }), true, 'files'), 'Terminal')!
  assert.deepEqual([f.pane, f.button], ['files', 'Open Full Disk Access settings'])
  assert.match(f.steps, /add Terminal to the list, then press Check again/); assert.match(f.steps, /reopen the app/)
  assert.deepEqual([fixIt(get(st({ automation: false }), true, 'automation'), 'X')!.pane, fixIt(get(st({ automation: false }), true, 'automation'), 'X')!.button], ['automation', 'Open Automation settings'])
  assert.deepEqual([fixIt(get(st({ contacts: false }), true, 'contacts'), 'X')!.pane, fixIt(get(st({ contacts: false }), true, 'contacts'), 'X')!.button], ['contacts', 'Open Contacts settings'])
})

test('fixIt: nothing for ok, unknown or unavailable (no button on a non-Mac)', () => {
  assert.equal(fixIt(get(st(), true, 'files'), 'T'), null)
  assert.equal(fixIt(get(st({ automation: 'unknown' }), true, 'automation'), 'T'), null)
  assert.equal(fixIt(get(st({ fullDiskAccess: false }), false, 'files'), 'T'), null)
})

test('personOptions: unique labels', () => {
  const o = personOptions([{ name: 'Sam', handles: ['1'] }, { name: 'Sam', handles: ['2'] }, { name: 'Ann', handles: [] }])
  assert.deepEqual(o.map((x) => x.label), ['Sam (1)', 'Sam (2)', 'Ann'])
})
