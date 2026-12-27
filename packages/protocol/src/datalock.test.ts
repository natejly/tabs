import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { LOCK_NOTE, lockHolder } from './datalock.js'

test('lockHolder reads the note, and a missing, torn or odd one names nobody', () => {
  const root = mkdtempSync(join(tmpdir(), 'lock-note-'))
  try {
    const says = (text: string) => { writeFileSync(join(root, LOCK_NOTE), text); return lockHolder(root) }
    assert.equal(lockHolder(root), undefined)
    assert.deepEqual(says('{"pid":12,"port":4000}'), { pid: 12, port: 4000 })
    assert.deepEqual(says('{"pid":12}'), { pid: 12, port: 0 })
    for (const bad of ['', '{"pid":12', 'null', '{}', '{"pid":0,"port":1}', '{"pid":-5,"port":1}', '{"pid":"12","port":1}']) assert.equal(says(bad), undefined, bad)
  } finally { rmSync(root, { recursive: true, force: true }) }
})
