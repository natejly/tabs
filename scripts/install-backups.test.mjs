import test from 'node:test'
import assert from 'node:assert/strict'
import { appPids, backupsToPrune, cleanupAfterInstall, isLegacyBackupApp, linuxRestorePlan, macRestorePlan, smokeHealthMismatch, waitEnd } from './install-backups.mjs'

test('backups are pruned only after the new app is healthy', () => {
  const names = ['Tabs-backup-20261118-0900.zip', 'Tabs-backup-20261120-1000.zip', 'Tabs-backup-20261119-0800.app']
  assert.deepEqual(cleanupAfterInstall(names, false), { legacy: [], prune: [] })
  assert.deepEqual(cleanupAfterInstall(names, true), { legacy: ['Tabs-backup-20261119-0800.app'], prune: ['Tabs-backup-20261118-0900.zip'] })
})

test('mac restore: removes the half-installed app, moves the Trash copy back, else unzips the backup', () => {
  const lives = [{ app: '/Applications/Tabs.app', trash: '/t/Tabs.app', zip: '/p/Tabs.zip', moved: true }, { app: '/Applications/Boathouse.app', trash: '/t/B.app', zip: '/p/B.zip', moved: true }, { app: '/Applications/X.app', trash: '/t/X', zip: '/p/X.zip', moved: false }]
  assert.deepEqual(macRestorePlan(lives, '/Applications/Tabs.app', (p) => p === '/t/Tabs.app'), [
    { op: 'remove', path: '/Applications/Tabs.app' },
    { op: 'move', from: '/t/Tabs.app', to: '/Applications/Tabs.app' },
    { op: 'unzip', zip: '/p/B.zip', into: '/Applications' },
  ])
  assert.deepEqual(macRestorePlan([{ ...lives[0], moved: false }], '/Applications/Tabs.app', () => true), []) // nothing was moved aside: the old app is still there
})

test('linux restore: previous copy goes back over the new one; a first install just removes the copy', () => {
  const p = { dest: '/h/Tabs', prev: '/h/Tabs.prev' }
  assert.deepEqual(linuxRestorePlan(p, true), [{ op: 'remove', path: '/h/Tabs' }, { op: 'move', from: '/h/Tabs.prev', to: '/h/Tabs' }])
  assert.deepEqual(linuxRestorePlan(p, false), [{ op: 'remove', path: '/h/Tabs' }])
})

test('a server that is copying or upgrading the data gets more than 30 s, but not for ever', () => {
  const s = 1000, at = (now, end, upgrading) => waitEnd({ start: 0, end, now, ms: 30 * s, upgrading })
  assert.equal(at(5 * s, 30 * s, false), 30 * s)
  assert.equal(at(29 * s, 30 * s, true), 59 * s)
  assert.equal(at(40 * s, 59 * s, false), 59 * s, 'the last 30 s are for the rest of the start')
  let end = 30 * s, now = 0
  for (; now < end; now += 500) end = at(now, end, true)
  assert.equal(now, 600 * s, 'a file left by a killed server does not hold up the way back')
})

test('smoke /health must show the built version and a commit', () => {
  assert.equal(smokeHealthMismatch({ ok: true, version: '1.2.3', commit: 'abc' }, '1.2.3'), null)
  assert.match(smokeHealthMismatch({ ok: true }, '1.2.3'), /did not report a version/)
  assert.match(smokeHealthMismatch(null, '1.2.3'), /did not report a version/)
  assert.match(smokeHealthMismatch({ ok: true, version: 'dev', commit: 'unknown' }, '1.2.3'), /dev, the built package is 1\.2\.3/)
  assert.match(smokeHealthMismatch({ ok: true, version: '1.2.3' }, '1.2.3'), /commit/)
})

test('keeps the newest zip per source name, ignores everything else', () => {
  const names = ['Tabs-backup-20261118-0900.zip', 'Boathouse-backup-20261101-1200.zip', 'Tabs-backup-20261120-1000.zip', 'Tabs-backup-20261119-0800.app', 'notes.txt']
  assert.deepEqual(backupsToPrune(names), ['Tabs-backup-20261118-0900.zip'])
  assert.deepEqual(backupsToPrune(['Tabs-backup-20261120-1000.zip']), [])
})

test('legacy .app backups are detected, zips are not', () => {
  assert.equal(isLegacyBackupApp('Tabs-backup-20261119-0800.app'), true)
  assert.equal(isLegacyBackupApp('Boathouse-backup-20261101-1200.app'), true)
  assert.equal(isLegacyBackupApp('Tabs-backup-20261119-0800.zip'), false)
})

test('first post-rename install: both zips with the same stamp survive', () => {
  assert.deepEqual(backupsToPrune(['Boathouse-backup-20261120-1000.zip', 'Tabs-backup-20261120-1000.zip']), [])
  assert.deepEqual(backupsToPrune(['Boathouse-backup-20261120-1000.zip', 'Tabs-backup-20261120-1000.zip', 'Tabs-backup-20261119-1000.zip', 'Boathouse-backup-20261101-1000.zip']), ['Tabs-backup-20261119-1000.zip', 'Boathouse-backup-20261101-1000.zip'])
})

test('appPids: whole copies of the app only, not its helper processes, another copy, or a command that names it', () => {
  const app = '/w/release/Tabs.app/Contents', bin = `${app}/MacOS/Tabs`, helper = `${app}/Frameworks/Tabs Helper.app/Contents/MacOS/Tabs Helper`
  const ps = [`  11 ${bin} --user-data-dir=/tmp/x`, `12 ${helper} --type=renderer --lang=en`, `  13 ${bin} -e const fs = require('fs')`, `14 ${bin}`, `15 ${bin}2`, '16 /Applications/Tabs.app/Contents/MacOS/Tabs', `17 grep ${bin}`,
    `18 ${helper} -e const fs = require('fs')`, `19 ${helper} (Renderer) --type=renderer`, `20 ${app}/Frameworks/Electron Framework.framework/Helpers/chrome_crashpad_handler --monitor-self`, ''].join('\n')
  assert.deepEqual(appPids(ps, [bin, helper]), [11, 13, 14, 18])
})
