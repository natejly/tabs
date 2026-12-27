import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { deps, install, plist, specOf, status, uninstall } from './service.js'

test('service plist, install and uninstall with a fake launchctl', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'svc-'))
  const dataRoot = path.join(home, 'data')
  const calls: string[] = []
  Object.assign(deps, { platform: 'darwin', home, electron: false, uid: 501, run: (c: string, a: string[]) => (calls.push([c, ...a].join(' ')), a[0] === 'print' ? 'pid = 42' : '') })
  assert.match(plist(specOf(dataRoot, 4000)), /<key>SuccessfulExit<\/key><false\/>/)
  assert.equal(status(dataRoot).installed, false)
  const s = install(dataRoot, 4000)
  assert.ok(s.installed && s.running)
  assert.ok(calls.some((c) => c.startsWith('launchctl bootstrap gui/501')))
  assert.equal(uninstall(dataRoot).installed, false)
  deps.electron = true
  assert.throws(() => install(dataRoot, 4000), /standalone server/)
})

test('a test server never installs a service in the real account', () => {
  const had = process.env.BOATHOUSE_FAKE_PROVIDER, calls: string[] = []
  Object.assign(deps, { platform: process.platform, home: os.homedir(), electron: false, run: (c: string) => (calls.push(c), '') })
  process.env.BOATHOUSE_FAKE_PROVIDER = '1'
  try { assert.throws(() => install(path.join(os.tmpdir(), 'svc-none'), 4000), /test server/) } finally { if (had === undefined) delete process.env.BOATHOUSE_FAKE_PROVIDER; else process.env.BOATHOUSE_FAKE_PROVIDER = had }
  assert.deepEqual(calls, [])
})
