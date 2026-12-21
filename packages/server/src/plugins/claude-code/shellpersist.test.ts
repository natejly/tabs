import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import type { Ctx } from '../../ctx.js'
import { killAllShells, saveShell, shellList, shellRespawn, ShellRefused, type OwnerShell } from './shell.js'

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

test('a restored terminal starts a fresh shell only when asked, keeps its history, never re-runs a script', async () => {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'shr-'))
  const ctx = { cfg: { dataRoot }, settings: { get: () => ({}) } } as unknown as Ctx
  const mk = (id: string, kind: 'shell' | 'script'): OwnerShell => ({ id, sessionId: 's1', kind, title: id, cwd: dataRoot, startedAt: 1, text: 'old output\r\n', base: 0, subs: new Set() })
  saveShell(ctx, mk('sh1aa', 'shell')); saveShell(ctx, mk('sh2bb', 'script'))
  killAllShells()
  const fresh = { cfg: { dataRoot }, settings: { pluginSetting: () => false } } as unknown as Ctx // a restarted server: nothing is spawned by loading
  const [sh, script] = [shellList(fresh, 's1', () => true).find((x) => x.id === 'sh1aa')!, shellList(fresh, 's1', () => true).find((x) => x.id === 'sh2bb')!]
  assert.ok(sh.restored && !sh.pty, 'loading a terminal spawns nothing')
  const o = { cwd: dataRoot, exists: () => true }
  assert.throws(() => shellRespawn(fresh, script, o), (e) => e instanceof ShellRefused && /not restarted/.test(e.message))
  try {
    shellRespawn(fresh, sh, o)
    assert.ok(sh.pty && !sh.restored && !sh.endedAt)
    assert.ok(sh.text.startsWith('old output') && /Restarted/.test(sh.text))
    assert.throws(() => shellRespawn(fresh, sh, o), ShellRefused) // already running
  } catch (e) { if (!(e instanceof ShellRefused && e.status === 503)) throw e } // a machine without node-pty or tmux
  finally { (sh as OwnerShell).pty?.kill(); killAllShells() }
})
