import type { CodeSession } from '@boathouse/protocol'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getSessions } from '../renderer/src/lib/dock'
import { syncCodeDock } from '../renderer/src/lib/code/dock'
import { startConfirmed } from '../renderer/src/lib/code/confirm'

const rec = (id: string, over: Partial<CodeSession> = {}): CodeSession => ({ id, agentId: 'a', repoId: 'r', cwd: '/x', title: `T${id}`, prompt: 'p', source: 'user', state: 'running', live: true, files: [], costUsd: 0, turns: 0, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: 1000, startedAt: 1000, ...over }) as CodeSession
const calls: string[] = []
const deps = { open: (s: CodeSession) => void calls.push(`open:${s.id}`), stop: (id: string) => void calls.push(`stop:${id}`), Detail: () => (() => null), Settings: () => null }
const mine = () => getSessions().filter((s) => s.plugin === 'claude-code')

test('dock: one icon per live Claude Code session, controls stop and open, hidden when none live', () => {
  syncCodeDock([], deps)
  assert.equal(mine().length, 0)
  syncCodeDock([rec('1'), rec('2', { live: false, state: 'stopped' }), rec('3', { state: 'waiting' }), rec('4', { state: 'queued' })], deps)
  assert.deepEqual(mine().map((s) => s.id), ['claude-code:1', 'claude-code:3'])
  const one = mine()[0]!
  assert.equal(one.tone, 'live')
  assert.equal(mine()[1]!.tone, 'busy')
  assert.deepEqual(one.controls.map((c) => c.id), ['open', 'stop'])
  assert.ok(one.Detail && one.Settings)
  assert.match(String((one.status as (n: number) => string)(61_000 + 1000)), /^Running · 01:01/)
  one.controls[1]!.run()
  assert.deepEqual(calls, ['stop:1'])
  syncCodeDock([rec('1', { step: 'Editing a.ts' })], deps)
  assert.deepEqual(mine().map((s) => s.id), ['claude-code:1'])
  assert.match(String((mine()[0]!.status as (n: number) => string)(2000)), /Editing a\.ts/)
  syncCodeDock([], deps)
  assert.equal(mine().length, 0)
})

test('low memory: ask once, resend with confirm only on yes; no prompt otherwise', async () => {
  const sent: boolean[] = []
  const low = async (c: boolean) => (sent.push(c), c ? 'started' : { needsConfirmation: true as const, freeMemoryPct: 12 })
  let asked = 0
  assert.equal(await startConfirmed(low, async (p) => (asked++, assert.equal(p, 12), false)), undefined)
  assert.deepEqual(sent, [false])
  sent.length = 0
  assert.equal(await startConfirmed(low, async () => true), 'started')
  assert.deepEqual(sent, [false, true])
  assert.equal(asked, 1)
  assert.equal(await startConfirmed(async () => 'ok', async () => { throw new Error('no prompt expected') }), 'ok')
})
