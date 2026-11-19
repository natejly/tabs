import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Agent } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import './triggers.js' // load order: triggers first (existing import cycle with tools/routines)
import { routineTools } from '../../tools/routines.js'
import { scheduleWords } from './words.js'

const o = { agent: {} as Agent }
const ctx = { scheduler: { get: (id: string) => (id === 'r1' ? { id, name: 'Digest', trigger: { kind: 'cron', cron: '0 9 * * *' }, timezone: 'UTC' } : undefined) } } as unknown as Ctx
const tool = (n: string) => routineTools.find((t) => t.name === n)!

test('scheduleWords', () => {
  const w = (c: string) => scheduleWords({ kind: 'cron', cron: c })
  assert.equal(w('0 8 * * 1-5'), 'every weekday at 8:00')
  assert.equal(w('30 18 * * *'), 'every day at 18:30')
  assert.equal(w('0 9 * * 1,3'), 'every Monday and Wednesday at 9:00')
  assert.equal(w('0 10 * * 0,6'), 'every weekend at 10:00')
  assert.equal(w('*/15 * * * *'), 'every 15 minutes')
  assert.equal(w('5 * * * *'), 'every hour at :05')
  assert.equal(w('0 9 15 * *'), 'on day 15 of every month at 9:00')
  assert.equal(w('0 9 * * 1#2'), '0 9 * * 1#2')
  assert.equal(scheduleWords({ kind: 'webhook' }), 'when its web hook is called')
  assert.equal(scheduleWords({ kind: 'plugin', pluginId: 'google', event: 'gmail.new_mail' }), 'when google gmail.new_mail happens')
})

test('routine_create: schedule in words, name, prompt first line', async () => {
  const p = await tool('routine_create').present!(ctx, { name: 'Morning', prompt: 'Check mail\nthen more', cron: '0 8 * * 1-5' }, o)
  assert.equal(p.summary, 'every weekday at 8:00')
  assert.ok(p.fields!.some((f) => f.label === 'Name' && f.value === 'Morning'))
  assert.ok(p.fields!.some((f) => f.label === 'Prompt' && f.value === 'Check mail'))
})

test('routine_update/delete: lookup, and unmatched id is shown', async () => {
  const u = await tool('routine_update').present!(ctx, { id: 'r1', paused: true }, o)
  assert.ok(u.fields!.some((f) => f.label === 'Routine' && f.value === 'Digest'))
  const d = await tool('routine_delete').present!(ctx, { id: 'nope' }, o)
  assert.ok(d.fields!.some((f) => f.value.includes('Not found') && f.value.includes('nope')))
})

test('routine lookup failure rejects', async () => {
  const bad = { scheduler: { get: () => { throw new Error('x') } } } as unknown as Ctx
  await assert.rejects(tool('routine_delete').present!(bad, { id: 'r1' }, o))
})
