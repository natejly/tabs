import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import type { Ctx } from '../../ctx.js'
import { killAllShells, saveShell, shellList, type OwnerShell } from './shell.js'

test('terminal scrollback survives a server restart as history', () => {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'shp-'))
  const mk = () => ({ cfg: { dataRoot } }) as unknown as Ctx // a fresh ctx = a fresh server process
  const sh: OwnerShell = { id: 'sh1abc', sessionId: 's1', kind: 'shell', title: 'Shell 1', startedAt: 1, text: 'hello\r\n', base: 0, subs: new Set() }
  saveShell(mk(), sh)
  killAllShells() // the exit hook flushes the debounce
  const back = shellList(mk(), 's1', () => true)
  assert.equal(back.length, 1)
  assert.equal(back[0]!.text, 'hello\r\n')
  assert.ok(back[0]!.restored && back[0]!.endedAt && !back[0]!.pty)
  assert.equal(shellList(mk(), 's2', () => true).length, 0)
  assert.equal(shellList(mk(), 's1', () => false).length, 0) // deleted session: gone, file too
  assert.deepEqual(fs.readdirSync(path.join(dataRoot, 'shells')), [])
})
