import assert from 'node:assert/strict'
import test from 'node:test'
import { addProfile, cleanProfiles, EMPTY_PROFILES, liveProfile, MAX_PROFILES, partitionOfProfile, profileOfPartition, removeProfile, renameProfile, setDefaultProfile } from '../shared/webProfiles'
import { WEB_PARTITION } from '../shared/webUrl'

test('partitions round-trip and unknown shapes fall back to Default', () => {
  assert.equal(partitionOfProfile('default'), WEB_PARTITION)
  assert.equal(partitionOfProfile('private'), 'boathouse-web-private')
  assert.equal(partitionOfProfile('abc123xy'), 'persist:boathouse-web-p-abc123xy')
  assert.equal(partitionOfProfile('../evil'), WEB_PARTITION)
  for (const id of ['default', 'private', 'abc123xy']) assert.equal(profileOfPartition(partitionOfProfile(id)), id)
  assert.equal(profileOfPartition('persist:bot-x'), null)
  assert.equal(profileOfPartition('persist:boathouse-web-p-A/B'), null)
})
test('add, rename, default and remove keep the rules', () => {
  const a = addProfile(EMPTY_PROFILES, '  Work  ', 'work0001')
  assert.ok(a.ok)
  assert.equal(addProfile(a.ok ? a.profiles : EMPTY_PROFILES, 'work', 'work0002').ok, false) // duplicate, any case
  assert.equal(addProfile(EMPTY_PROFILES, 'Private', 'zzzzzz01').ok, false) // reserved
  const p = a.ok ? a.profiles : EMPTY_PROFILES
  const d = setDefaultProfile(p, 'work0001')
  assert.ok(d.ok && d.profiles.def === 'work0001')
  const r = renameProfile(d.ok ? d.profiles : p, 'work0001', 'Client')
  assert.ok(r.ok && r.profiles.list[0]!.name === 'Client')
  const gone = removeProfile(d.ok ? d.profiles : p, 'work0001')
  assert.ok(gone.ok && gone.profiles.def === 'default' && gone.profiles.list.length === 0)
  assert.equal(liveProfile(gone.ok ? gone.profiles : p, 'work0001'), 'default')
})
test('limit and stored data are cleaned', () => {
  let s = EMPTY_PROFILES
  for (let i = 0; i < MAX_PROFILES; i++) { const r = addProfile(s, `P${i}`, `prof${String(i).padStart(4, '0')}`); assert.ok(r.ok); s = r.ok ? r.profiles : s }
  assert.equal(addProfile(s, 'One more', 'extra0001').ok, false)
  const c = cleanProfiles({ list: [{ id: 'good1234', name: 'A' }, { id: 'BAD id', name: 'B' }, { id: 'good1234', name: 'C' }], def: 'nope' })
  assert.deepEqual(c, { list: [{ id: 'good1234', name: 'A' }], def: 'default' })
})
