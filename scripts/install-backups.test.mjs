import test from 'node:test'
import assert from 'node:assert/strict'
import { backupsToPrune, isLegacyBackupApp } from './install-backups.mjs'

test('keeps only the newest zip backup, ignores everything else', () => {
  const names = ['Tabs-backup-20261118-0900.zip', 'Boathouse-backup-20261101-1200.zip', 'Tabs-backup-20261120-1000.zip', 'Tabs-backup-20261119-0800.app', 'notes.txt']
  assert.deepEqual(backupsToPrune(names), ['Boathouse-backup-20261101-1200.zip', 'Tabs-backup-20261118-0900.zip'])
  assert.deepEqual(backupsToPrune(['Tabs-backup-20261120-1000.zip']), [])
})

test('legacy .app backups are detected, zips are not', () => {
  assert.equal(isLegacyBackupApp('Tabs-backup-20261119-0800.app'), true)
  assert.equal(isLegacyBackupApp('Boathouse-backup-20261101-1200.app'), true)
  assert.equal(isLegacyBackupApp('Tabs-backup-20261119-0800.zip'), false)
})
