import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { ensureToken } from '../../config.js'
import type { Ctx } from '../../ctx.js'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx, text, toolUse, waitFor } from '../../testutil.js'
import { mintLocalDevice } from '../devices/index.js'
import insight from './index.js'
import { marksOf, runsOf, turnsOf } from './record.js'

type Script = ConstructorParameters<typeof FakeClaude>[0]
const rig = (script: Script) => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude(script))
  const token = ensureToken(root)
  const app = createApp(ctx, token)
  const owner = { authorization: `Bearer ${token}`, 'content-type': 'application/json' }
  const dev = { authorization: `Bearer ${mintLocalDevice(ctx, 'd1', 'Phone', 'ios')!.deviceToken}`, 'content-type': 'application/json' }
  const call = async (method: string, p: string, body?: unknown, headers = owner) => {
    const r = await app.fetch(new Request(`http://localhost${p}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }))
    return { status: r.status, body: (await r.json().catch(() => ({}))) as any }
  }
  const main = ctx.agents.ensureMain()
  let n = 0
  const say = async (t: string) => {
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: `m${++n}`, text: t })
    await ctx.loop.idle(main.id)
    await new Promise((r) => setTimeout(r, 30))
  }
  return { ctx, root, main, call, say, owner, dev, cleanup }
}

test('insight adds no tools and nothing to the prompt', () => {
  assert.deepEqual(insight.tools, [])
  for (const k of ['context', 'ambient', 'guide', 'contextInfo', 'contextSources', 'turnRoute', 'notes', 'viewMessages', 'serverTools', 'forProvider', 'outcomeHints'] as const) assert.equal(insight[k], undefined, k)
  assert.equal(insight.alwaysOn, true)
})

test('marks: create, note, undo; the replay case file is local, 0600, in the replay format, and goes with the mark', async () => {
  const r = rig([[text('It is 42.')], [text('Sure, done.')]])
  try {
    await r.say('what is six times seven? my token is hunter2')
    const state = await r.call('GET', `/api/insight/marks/for?agentId=${r.main.id}`)
    assert.equal(state.body.mark, undefined)
    const a = await r.call('POST', '/api/insight/marks', { agentId: r.main.id })
    assert.equal(a.body.marked, true)
    const id = a.body.mark.id as string
    const f = path.join(r.ctx.cfg.dataRoot, 'insight', 'cases', `${id}.json`)
    assert.equal(fs.statSync(f).mode & 0o777, 0o600)
    assert.equal(fs.statSync(path.dirname(f)).mode & 0o777, 0o700)
    const c = JSON.parse(fs.readFileSync(f, 'utf8'))
    assert.equal(c.id, id)
    assert.equal(c.steps.at(-1).user, 'what is six times seven? my token is hunter2')
    assert.equal(c.steps.at(-1).recorded, 'It is 42.')
    assert.equal(c.replayable, true)
    assert.ok(c.steps.at(-1).grade) // replay.ts case shape: user, recorded, assert, grade
    const rec = marksOf(r.ctx).get(id)!
    assert.deepEqual([rec.botId, rec.kind, rec.outcome], [r.main.id, 'wrong', 'none'])
    // the note
    assert.equal((await r.call('PUT', `/api/insight/marks/${id}`, { note: 'it was 43' })).status, 200)
    assert.equal(marksOf(r.ctx).get(id)!.note, 'it was 43')
    assert.equal(JSON.parse(fs.readFileSync(f, 'utf8')).marked.note, 'it was 43')
    assert.equal((await r.call('GET', `/api/insight/marks/for?agentId=${r.main.id}`)).body.mark.note, 'it was 43')
    // undo
    assert.equal((await r.call('POST', '/api/insight/marks', { agentId: r.main.id })).body.marked, false)
    assert.equal(marksOf(r.ctx).list().length, 0)
    assert.equal(fs.existsSync(f), false)
    // marked again, then the Bot goes: the case file goes with it
    const b = (await r.call('POST', '/api/insight/marks', { agentId: r.main.id })).body.mark.id as string
    await insight.onAgentDelete!(r.ctx, r.main.id)
    assert.equal(marksOf(r.ctx).list().length, 0)
    assert.equal(fs.existsSync(path.join(r.ctx.cfg.dataRoot, 'insight', 'cases', `${b}.json`)), false)
  } finally { r.cleanup() }
})

test('marks: a turn that used tools is saved with its calls and replayable: false; an unfinished reply cannot be marked', async () => {
  const r = rig([[toolUse('t1', 'memory_recall', { regex: 'a' })], [text('Found nothing.')]])
  try {
    await r.say('look it up')
    const m = (await r.call('POST', '/api/insight/marks', { agentId: r.main.id })).body.mark.id as string
    const c = JSON.parse(fs.readFileSync(path.join(r.ctx.cfg.dataRoot, 'insight', 'cases', `${m}.json`), 'utf8'))
    assert.equal(c.replayable, false)
    assert.deepEqual(c.steps[0].tools, ['memory_recall'])
    assert.equal(c.steps[0].calls[0].name, 'memory_recall')
    assert.equal(marksOf(r.ctx).get(m)!.outcome, 'done')
    // a reply still streaming
    await r.call('POST', '/api/insight/marks', { agentId: r.main.id }) // undo
    const sid = r.ctx.agents.get(r.main.id)!.currentSessionId
    r.ctx.tx.add(r.main.id, sid, { kind: 'user_message', text: 'next', initiator: 'user' })
    r.ctx.tx.add(r.main.id, sid, { kind: 'assistant_text', text: 'wri', streaming: true })
    assert.equal((await r.call('POST', '/api/insight/marks', { agentId: r.main.id })).status, 409)
    assert.equal((await r.call('POST', '/api/insight/marks', { agentId: 'nope' })).status, 404)
  } finally { r.cleanup() }
})

test('a paired device cannot mark, save, run, rename or delete; the owner can', async () => {
  const r = rig([[text('hi')], [text('ran')]])
  try {
    await r.say('hello there')
    const asDev = (m: string, p: string, b?: unknown) => r.call(m, p, b, r.dev)
    assert.equal((await asDev('POST', '/api/insight/marks', { agentId: r.main.id })).status, 403)
    assert.equal((await asDev('GET', `/api/insight/marks/for?agentId=${r.main.id}`)).status, 403)
    assert.equal((await asDev('POST', '/api/insight/jobs', { agentId: r.main.id, name: 'x' })).status, 403)
    assert.equal((await asDev('GET', '/api/insight/jobs')).status, 403)
    const job = (await r.call('POST', '/api/insight/jobs', { agentId: r.main.id, name: 'Hello job' })).body
    assert.equal((await asDev('POST', `/api/insight/jobs/${job.id}/run`)).status, 403)
    assert.equal((await asDev('PATCH', `/api/insight/jobs/${job.id}`, { name: 'y' })).status, 403)
    assert.equal((await asDev('DELETE', `/api/insight/jobs/${job.id}`)).status, 403)
    assert.equal((await asDev('PUT', '/api/insight/marks/x', { note: 'n' })).status, 403)
    assert.equal(runsOf(r.ctx).list().length, 0) // nothing was sent by the refused calls
  } finally { r.cleanup() }
})

test('jobs: save from a turn, run through the normal send path, the run is recorded with its outcome; a nudge afterwards counts', async () => {
  const r = rig([[text('Short hello.')], [toolUse('t1', 'memory_recall', { regex: 'a' })], [text('Looked.')], [text('Still here.')]])
  try {
    await r.say('say hello to Acme')
    const saved = await r.call('POST', '/api/insight/jobs', { agentId: r.main.id, name: '  Hello Acme ' })
    assert.equal(saved.status, 200)
    assert.equal(saved.body.name, 'Hello Acme')
    assert.equal(saved.body.prompt, 'say hello to Acme')
    assert.equal((await r.call('POST', '/api/insight/jobs', { agentId: r.main.id, name: 'hello acme' })).status, 409)
    assert.equal((await r.call('POST', '/api/insight/jobs', { agentId: r.main.id, name: '' })).status, 400)

    const run = await r.call('POST', `/api/insight/jobs/${saved.body.id}/run`)
    assert.equal(run.status, 200)
    await waitFor(() => runsOf(r.ctx).get(run.body.runId)?.endedAt !== undefined)
    const rr = runsOf(r.ctx).get(run.body.runId)!
    assert.deepEqual([rr.jobId, rr.botId, rr.outcome], [saved.body.id, r.main.id, 'done'])
    // it went through the composer's path: an owner message with the saved text, no marks or special initiator
    const um = r.ctx.tx.get(run.body.runId)!
    assert.deepEqual([um.body.kind, (um.body as { text: string }).text, (um.body as { initiator: string }).initiator], ['user_message', 'say hello to Acme', 'user'])
    let list = (await r.call('GET', '/api/insight/jobs')).body
    assert.deepEqual([list[0].recent, typeof list[0].lastRunAt], [{ finished: 1, total: 1 }, 'number'])
    // the run ran a tool, so it also has a working-turn row (names and counts only)
    const row = turnsOf(r.ctx).get(run.body.runId)!
    assert.deepEqual([row.outcome, row.toolCalls, row.tools, row.source], ['done', 1, [['memory_recall', 'ok']], 'user'])

    // a nudge within ten minutes: the run stops counting as finished
    await r.say('?')
    assert.equal(runsOf(r.ctx).get(run.body.runId)!.reprompted, true)
    list = (await r.call('GET', '/api/insight/jobs')).body
    assert.deepEqual(list[0].recent, { finished: 0, total: 1 })

    // rename and delete
    assert.equal((await r.call('PATCH', `/api/insight/jobs/${saved.body.id}`, { name: 'Renamed' })).body.name, 'Renamed')
    assert.equal((await r.call('DELETE', `/api/insight/jobs/${saved.body.id}`)).status, 200)
    assert.equal(runsOf(r.ctx).list().length, 0)
    assert.equal((await r.call('POST', `/api/insight/jobs/${saved.body.id}/run`)).status, 404)
  } finally { r.cleanup() }
})

test('jobs: a marked-wrong run is not finished; a halted app refuses to run one; attachments are noted', async () => {
  const r = rig([[text('ok one')], [text('ok two')]])
  try {
    await r.say('do the thing')
    const sid = r.ctx.agents.get(r.main.id)!.currentSessionId
    r.ctx.tx.add(r.main.id, sid, { kind: 'user_message', text: 'with a file', initiator: 'user', attachments: [{ id: 'a1', name: 'x.pdf', size: 1, mime: 'application/pdf' } as never] })
    r.ctx.tx.add(r.main.id, sid, { kind: 'assistant_text', text: 'read it', streaming: false })
    const withFile = (await r.call('POST', '/api/insight/jobs', { agentId: r.main.id, name: 'File job' })).body
    assert.equal(withFile.note, 'had attachments')
    r.ctx.settings.setHalted(true)
    assert.equal((await r.call('POST', `/api/insight/jobs/${withFile.id}/run`)).status, 409)
    assert.equal(runsOf(r.ctx).list().length, 0)
    r.ctx.settings.setHalted(false)
    const run = (await r.call('POST', `/api/insight/jobs/${withFile.id}/run`)).body
    await waitFor(() => runsOf(r.ctx).get(run.runId)?.endedAt !== undefined)
    assert.equal((await r.call('POST', '/api/insight/marks', { agentId: r.main.id })).body.marked, true)
    assert.equal(runsOf(r.ctx).get(run.runId)!.marked, true)
    assert.deepEqual((await r.call('GET', '/api/insight/jobs')).body.find((j: { id: string }) => j.id === withFile.id).recent, { finished: 0, total: 1 })
  } finally { r.cleanup() }
})
