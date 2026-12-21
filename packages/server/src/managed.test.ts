import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { managedConflict, managedPaths, readManaged, readPlist } from './managed.js'

const tmp = (body: string): string => { const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'managed-')), 'x.plist'); fs.writeFileSync(f, body); return f }

test('managedPaths: env override wins, empty turns it off, other platforms have none', () => {
  assert.deepEqual(managedPaths({ BOATHOUSE_MANAGED_PLIST: '/tmp/a.plist' }, 'darwin', 'me'), ['/tmp/a.plist'])
  assert.deepEqual(managedPaths({ BOATHOUSE_MANAGED_PLIST: '' }, 'darwin', 'me'), [])
  assert.deepEqual(managedPaths({}, 'linux', 'me'), [])
  assert.deepEqual(managedPaths({}, 'darwin', 'me'), ['/Library/Managed Preferences/me/com.natejly.boathouse.plist', '/Library/Managed Preferences/com.natejly.boathouse.plist'])
})

test('readManaged keeps accepted keys, the organization name, and the per-user file wins', () => {
  const machine = tmp('{"theme":"dark","keepAwake":false,"junk":1,"ManagedByOrganization":"Acme"}')
  const user = tmp('{"theme":"light"}')
  const m = readManaged((k) => k !== 'junk', [user, machine]) // paths are most specific first
  assert.deepEqual(m.values, { theme: 'light', keepAwake: false })
  assert.equal(m.organization, 'Acme')
})

test('an unreadable or non-object file is nothing', () => {
  assert.equal(readPlist('/nonexistent/x.plist'), undefined)
  assert.equal(readPlist(tmp('[1,2]')), undefined)
  assert.deepEqual(readManaged(() => true, ['/nonexistent/x.plist']).values, {})
})

test('managedConflict: an echo of the managed value is fine, a change and a patched member are not', () => {
  const managed = { keepAwake: false, loop: { maxRounds: 10 } }
  assert.equal(managedConflict({ keepAwake: false, theme: 'dark' }, managed), undefined)
  assert.equal(managedConflict({ keepAwake: true }, managed), 'keepAwake')
  assert.equal(managedConflict({ loop: { subagentMaxRounds: 3 } }, managed), undefined) // a member nobody manages
  assert.equal(managedConflict({ loop: { maxRounds: 11 } }, managed), 'loop.maxRounds')
  assert.equal(managedConflict({}, managed), undefined)
})

test('SettingsStore: managed values override stored ones, put refuses to change them, other keys still save', async () => {
  const { SettingsStore } = await import('./settings.js')
  const { FakeClaude, makeCtx } = await import('./testutil.js')
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const prev = process.env.BOATHOUSE_MANAGED_PLIST
  process.env.BOATHOUSE_MANAGED_PLIST = tmp('{"keepAwake":false,"contrast":120,"notASetting":1,"contrast2":{"x":1},"ManagedByOrganization":"Acme"}')
  try {
    const s = new SettingsStore(ctx.db)
    assert.equal(s.get().keepAwake, false)
    assert.equal(s.get().contrast, 120)
    assert.deepEqual(Object.keys(s.managed.values).sort(), ['contrast', 'keepAwake'])
    assert.throws(() => s.put({ keepAwake: true }, 'owner'), /managed by your organization/)
    assert.doesNotThrow(() => s.put({ ...s.get(), confirmDelete: false }, 'owner')) // a whole-object PUT-back echoes the managed values
    assert.equal(s.get().confirmDelete, false)
  } finally {
    if (prev === undefined) delete process.env.BOATHOUSE_MANAGED_PLIST; else process.env.BOATHOUSE_MANAGED_PLIST = prev
    cleanup()
  }
})
