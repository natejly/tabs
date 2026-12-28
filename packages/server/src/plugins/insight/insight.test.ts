import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { ensureToken } from '../../config.js'
import type { Ctx } from '../../ctx.js'
import { kvSet } from '../../db.js'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx, text, toolUse, waitFor, mintTestDevice } from '../../testutil.js'
import insight, { reportInput, weekly } from './index.js'
import { errorReason, marksOf, prune, runsOf, turnsOf } from './record.js'
import { buildReport } from './report.js'

type Script = ConstructorParameters<typeof FakeClaude>[0]
const rig = (script: Script) => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude(script))
  const token = ensureToken(root)
  const app = createApp(ctx, token)
  const owner = { authorization: `Bearer ${token}`, 'content-type': 'application/json' }
  const dev = { authorization: `Bearer ${mintTestDevice(ctx, 'd1', 'Phone', 'ios').deviceToken}`, 'content-type': 'application/json' }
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
    assert.deepEqual((await r.call('GET', '/api/insight/marks/for?agentId=gone')).body, { turnId: '' }) // unknown Bot: empty read, not 404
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

test('marks: a turn the Bot answered with only a reaction can be marked, and the case holds the reaction', async () => {
  const r = rig([[toolUse('t1', 'react', { emoji: '👍' })], [text('')]])
  try {
    await r.say('the numbers in that report are off')
    const m = await r.call('POST', '/api/insight/marks', { agentId: r.main.id })
    assert.deepEqual([m.status, m.body.marked], [200, true])
    const c = JSON.parse(fs.readFileSync(path.join(r.ctx.cfg.dataRoot, 'insight', 'cases', `${m.body.mark.id}.json`), 'utf8'))
    assert.equal(c.steps[0].recorded, '(reacted 👍)')
    const sid = r.ctx.agents.get(r.main.id)!.currentSessionId
    r.ctx.tx.add(r.main.id, sid, { kind: 'user_message', text: 'next', initiator: 'user' }) // no reply of any kind yet
    assert.equal((await r.call('POST', '/api/insight/marks', { agentId: r.main.id })).status, 409)
  } finally { r.cleanup() }
})

test('marks: a turn whose tool input is over 4000 characters still saves, with the input cut and scrubbed', async () => {
  const r = rig([[toolUse('t1', 'memory_recall', { regex: 'a', pad: `sk-ant-api03-${'A'.repeat(40)} ${'x'.repeat(6000)}` })], [text('Found nothing.')]])
  try {
    await r.say('look it up')
    const res = await r.call('POST', '/api/insight/marks', { agentId: r.main.id })
    assert.equal(res.status, 200, JSON.stringify(res.body))
    const c = JSON.parse(fs.readFileSync(path.join(r.ctx.cfg.dataRoot, 'insight', 'cases', `${res.body.mark.id as string}.json`), 'utf8'))
    const input = c.steps[0].calls[0].input
    assert.ok(JSON.stringify(input).length <= 4100, 'cut to about 4000 characters')
    assert.ok(!JSON.stringify(input).includes('A'.repeat(40)), 'secrets are scrubbed before the cut')
    assert.equal(c.steps[0].calls[0].name, 'memory_recall')
  } finally { r.cleanup() }
})

test('a paired device cannot mark, save, run, rename, delete or read the report; the owner can', async () => {
  const r = rig([[text('hi')], [text('ran')]])
  try {
    await r.say('hello there')
    const asDev = (m: string, p: string, b?: unknown) => r.call(m, p, b, r.dev)
    assert.equal((await asDev('POST', '/api/insight/marks', { agentId: r.main.id })).status, 403)
    assert.equal((await asDev('GET', `/api/insight/marks/for?agentId=${r.main.id}`)).status, 403)
    assert.equal((await asDev('POST', '/api/insight/jobs', { agentId: r.main.id, name: 'x' })).status, 403)
    assert.equal((await asDev('GET', '/api/insight/jobs')).status, 403)
    assert.equal((await asDev('GET', '/api/insight/report?days=7')).status, 403)
    assert.equal((await asDev('POST', '/api/insight/report', { days: 7 })).status, 403)
    const job = (await r.call('POST', '/api/insight/jobs', { agentId: r.main.id, name: 'Hello job' })).body
    assert.equal((await asDev('POST', `/api/insight/jobs/${job.id}/run`)).status, 403)
    assert.equal((await asDev('PATCH', `/api/insight/jobs/${job.id}`, { name: 'y' })).status, 403)
    assert.equal((await asDev('DELETE', `/api/insight/jobs/${job.id}`)).status, 403)
    assert.equal((await asDev('PUT', '/api/insight/marks/x', { note: 'n' })).status, 403)
    assert.equal((await r.call('GET', '/api/insight/report?days=7')).status, 200)
    assert.equal((await r.call('GET', '/api/insight/report?days=0')).status, 400)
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

// ---- report ----
const DAY = 86_400_000
const T0 = Date.UTC(2026, 10, 9, 12) // the report ends here
type TurnRow = import('./rows.js').TurnRow
const turn = (i: number, o: Partial<TurnRow> = {}): TurnRow => ({ id: `t${i}`, botId: 'b1', sessionId: 's', turnId: `t${i}`, startedAt: T0 - 2 * DAY, endedAt: T0 - 2 * DAY + 10_000, outcome: 'done', reasons: [], toolCalls: 1, source: 'user', tools: [], ...o })
const input = (o: Partial<import('./report.js').ReportInput> = {}) => ({ to: T0, days: 7, turns: [], runs: [], marks: [], asks: [], jobs: [], botName: (id: string) => (id === 'b1' ? 'Wren' : 'Bot'), ...o })

test('report: every number over a synthetic week, the week-over-week lines, worst turns and tool errors', () => {
  const bad = (r: string): ['web_fetch', 'error', string] => ['web_fetch', 'error', r]
  const turns = [
    ...[10, 20, 30, 40, 50, 60].map((s, i) => turn(i, { startedAt: T0 - 3 * DAY, endedAt: T0 - 3 * DAY + s * 1000, tools: [['file_read', 'ok'], ['file_read', 'ok']] })),
    turn(10, { outcome: 'unverified', startedAt: T0 - 3 * DAY, endedAt: T0 - 3 * DAY + 70_000, reprompted: true }),
    turn(11, { outcome: 'partial', startedAt: T0 - DAY, endedAt: T0 - DAY + 100_000, tools: [bad('HTTP 500'), bad('HTTP 500'), bad('timeout'), bad('HTTP 429'), ['web_fetch', 'ok']] }),
    turn(12, { outcome: 'blocked', startedAt: T0 - DAY, endedAt: T0 - DAY + 200_000, source: 'routine' }),
    turn(20, { startedAt: T0 - 9 * DAY, endedAt: T0 - 9 * DAY + 20_000 }), // last week
    turn(21, { outcome: 'partial', source: 'routine', startedAt: T0 - 9 * DAY, endedAt: T0 - 9 * DAY + 40_000 }),
    turn(30, { startedAt: T0 - 20 * DAY, endedAt: T0 - 20 * DAY }), // older than both
  ]
  const run = (id: string, jobId: string, at: number, o: Partial<import('./rows.js').RunRow> = {}) => ({ id, jobId, turnId: id, botId: 'b1', startedAt: at, endedAt: at + 5, outcome: 'done', ...o })
  const runs = [run('r1', 'j1', T0 - 2 * DAY), run('r2', 'j1', T0 - 2 * DAY, { reprompted: true }), run('r3', 'j1', T0 - 2 * DAY, { outcome: 'partial' }), run('r4', 'j2', T0 - 2 * DAY, { outcome: 'unverified' }), run('r5', 'j2', T0 - 2 * DAY, { endedAt: undefined, outcome: undefined }), run('r6', 'j2', T0 - 9 * DAY)]
  const asks = [...['approved', 'approved', 'approved', 'denied', 'expired', 'expired', 'auto_approved'].map((status) => ({ at: T0 - DAY, status })), { at: T0 - 8 * DAY, status: 'expired' }]
  const md = buildReport(input({ turns, runs, asks, marks: [{ id: 'm1', botId: 'b1', turnId: 't3', createdAt: T0 - DAY }], jobs: [{ id: 'j1', name: 'Daily digest' }, { id: 'j2', name: 'Inbox sweep' }] }))
  const has = (s: string) => assert.ok(md.includes(s), `missing: ${s}\n---\n${md}`)
  has('- Working turns: 9 (done 6, not verified 1, partly done 1, blocked 1)')
  has('- Marked wrong: 1')
  has('- Re-prompt rate: 12.5% of 8 owner turns')
  has('- Saved jobs finished: 50% of 4 runs')
  has('- Approvals: 6 asked, 3 approved, 1 denied, 2 expired unseen')
  has('- Time to result: median 50 s, p90 3.3 min')
  has('- Routine runs: 1, 1 not finished')
  // week over week
  has('- Working turns: 9 now, 2 last week (+7)')
  has('- Re-prompt rate: 12.5% now, 0% last week (+12.5 pts)')
  has('- Saved jobs finished: 50% now, 100% last week (-50 pts)')
  has('- Approvals expired unseen: 2 now, 1 last week (+1)')
  has('- Median time to result: 50 s now, 30 s last week (+20 s)')
  has('- Done: 6 now, 1 last week (+5)')
  // per job, tools, worst turns
  has('- Daily digest: 1 of 3 finished')
  has('- Inbox sweep: 1 of 1 finished')
  has('- web_fetch: 4 of 5 calls failed (80%)')
  has('  - 2x HTTP 500')
  assert.ok(!md.includes('- file_read'), 'no errors, not listed')
  const worst = [...md.matchAll(/\]\(chat\/b1\?entry=(t\d+)\)/g)].map((m) => m[1])
  assert.deepEqual(worst, ['t12', 't3', 't11', 't10'])
  has('[Wren, ')
  assert.ok(!/NaN|undefined/.test(md))
})

test('report: tools need 5 calls, the list is capped at 10 and ranked by error rate, 3 reasons each', () => {
  const tools: TurnRow['tools'] = []
  for (let n = 0; n < 12; n++) for (let k = 0; k < 6; k++) tools.push([`tool_${String(n).padStart(2, '0')}`, k < n % 6 + 1 ? 'error' : 'ok', k % 4 === 0 ? 'a' : k % 4 === 1 ? 'b' : k % 4 === 2 ? 'c' : 'd'])
  tools.push(['rare', 'error', 'x'], ['rare', 'error', 'x']) // 2 calls: below the floor
  const md = buildReport(input({ turns: [turn(1, { tools })] }))
  const listed = [...md.matchAll(/^- (tool_\d+|rare): /gm)].map((m) => m[1])
  assert.equal(listed.length, 10)
  assert.ok(!md.includes('- rare:'))
  assert.equal(listed[0] === 'tool_05' || listed[0] === 'tool_11', true) // 6 of 6 failed
  const block = md.slice(md.indexOf(`- ${listed[0]}:`), md.indexOf(`- ${listed[1]}:`))
  assert.ok((block.match(/^ {2}- /gm) ?? []).length <= 3)
})

test('report: an empty week is still a report, with no NaN and nothing to compare', () => {
  const md = buildReport(input())
  for (const s of ['Nothing to report', '- Working turns: 0', '- Re-prompt rate: n/a', '- Saved jobs finished: n/a', '- Time to result: median n/a, p90 n/a', 'No saved job ran', 'No tool with at least 5 calls', 'No turn went badly', 'Re-prompt rate: n/a now, n/a last week (no change to compare)', 'Working turns: 0 now, 0 last week (no change)']) assert.ok(md.includes(s), s)
  assert.ok(!/NaN|undefined|Infinity/.test(md))
})

test('retention: prune keeps 90 days of turns and runs', () => {
  const r = rig([])
  try {
    const now = Date.now()
    turnsOf(r.ctx).put(turn(1, { endedAt: now - 91 * DAY, startedAt: now - 91 * DAY })); turnsOf(r.ctx).put(turn(2, { endedAt: now - 89 * DAY, startedAt: now - 89 * DAY }))
    runsOf(r.ctx).put({ id: 'a', jobId: 'j', turnId: 'a', botId: 'b1', startedAt: now - 100 * DAY }); runsOf(r.ctx).put({ id: 'b', jobId: 'j', turnId: 'b', botId: 'b1', startedAt: now - DAY })
    assert.deepEqual(prune(r.ctx, now), { turns: 1, runs: 1 })
    assert.deepEqual([turnsOf(r.ctx).list().map((t) => t.id), runsOf(r.ctx).list().map((x) => x.id)], [['t2'], ['b']])
  } finally { r.cleanup() }
})

test('weekly: Monday 08:00 saves one report file and one file card (no second notice), once, never before install; on demand saves a file too', async () => {
  const r = rig([[text('hi')]])
  try {
    const mon9 = new Date(2026, 10, 9, 9, 0) // a Monday
    kvSet(r.ctx.db, 'insight.installedAt', String(new Date(2026, 10, 1).getTime()))
    for (const [i, d] of [1, 8, 15, 22].entries()) turnsOf(r.ctx).put(turn(i, { endedAt: new Date(2026, 10, d, 12).getTime() })) // a working turn in each week
    assert.equal(await weekly(r.ctx, new Date(2026, 10, 9, 7, 59)), true) // the Monday before: 2 Nov 08:00 is after install
    assert.equal(await weekly(r.ctx, new Date(2026, 10, 9, 7, 59)), false) // once
    assert.equal(await weekly(r.ctx, mon9), true) // now the 9th is due
    assert.equal(await weekly(r.ctx, new Date(2026, 10, 12)), false) // same week
    kvSet(r.ctx.db, 'insight.installedAt', String(new Date(2026, 10, 10).getTime()))
    assert.equal(await weekly(r.ctx, new Date(2026, 10, 16, 8, 0)), true)
    kvSet(r.ctx.db, 'insight.installedAt', String(new Date(2026, 10, 20).getTime()))
    kvSet(r.ctx.db, 'insight.lastReport', '')
    assert.equal(await weekly(r.ctx, new Date(2026, 10, 22, 12, 0)), false) // Monday the 16th is before this install
    assert.equal(await weekly(r.ctx, new Date(2026, 10, 23, 12, 0)), true)
    assert.equal(r.ctx.inbox.list().filter((i) => i.title === 'Weekly friction report').length, 0) // the file card is the only card
    const files = (await r.call('GET', `/api/files?agentId=${r.main.id}`)).body as { name: string }[]
    assert.equal(files.filter((f) => f.name.includes('friction-')).length, 4)
    const od = await r.call('POST', '/api/insight/report', { days: 7 })
    assert.equal(od.status, 200)
    assert.match(od.body.name, /friction-/)
  } finally { r.cleanup() }
})

test('privacy: no message text, secret, personal detail, URL query or tool output reaches any row or the report', async () => {
  const SECRET = 'sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUV123456'
  const PERSONAL = ['Jane Doe', '12 Elm Street', 'X123456789', 'Tuesday dentist', 'hunter2']
  const r = rig([
    [toolUse('t1', 'file_read', { path: 'Jane Doe taxes X123456789.md' }), toolUse('t2', 'web_fetch', { url: `https://example.com/a?token=${SECRET}&who=Jane%20Doe` })],
    [text('Jane Doe lives at 12 Elm Street, noted. Tuesday dentist too.')], [text('ok')], [text('Done again.')],
  ])
  try {
    await r.say(`My passport is X123456789 and Jane Doe lives at 12 Elm Street, hunter2, ${SECRET}. Tuesday dentist.`)
    const turn1 = turnsOf(r.ctx).list()[0]!
    assert.ok(turn1.toolCalls >= 1)
    await r.call('POST', '/api/insight/marks', { agentId: r.main.id })
    const job = (await r.call('POST', '/api/insight/jobs', { agentId: r.main.id, name: 'Private job' })).body
    await r.say('?')
    await r.call('POST', `/api/insight/jobs/${job.id}/run`)
    await r.ctx.loop.idle(r.main.id)
    await new Promise((x) => setTimeout(x, 30))
    assert.equal(runsOf(r.ctx).list().length, 1)
    // a tool error that echoes personal text, quoted, as a path and with a URL query
    ;(turnsOf(r.ctx)).put({ ...turn1, id: 'e', turnId: 'e', tools: [['file_read', 'error', errorReason(`ENOENT: no such file '/Users/jane/Jane Doe taxes X123456789.md' via https://example.com/a?token=${SECRET}&who=Jane%20Doe for "Jane Doe" jane@doe.com 5551234567`)]] })
    const dump = JSON.stringify([turnsOf(r.ctx).list(), runsOf(r.ctx).list(), marksOf(r.ctx).list()])
    const report = buildReport(reportInput(r.ctx, Date.now() + 1000, 7))
    for (const bad of [SECRET, 'sk-ant', ...PERSONAL, 'Jane', 'Elm', 'doe.com', '5551234567', 'token=', 'who=']) {
      assert.ok(!dump.includes(bad), `row has ${bad}: ${dump}`)
      assert.ok(!report.includes(bad), `report has ${bad}`)
    }
    assert.ok(dump.includes('file_read'), 'names are kept')
  } finally { r.cleanup() }
})

test('errorReason keeps the failure and drops what was typed', () => {
  assert.equal(errorReason('HTTP 500 from https://api.x.com/v1/q?key=abc#frag'), 'HTTP 500 from https://api.x.com')
  assert.equal(errorReason("\n  Timeout after 30000 ms reading '/Users/a/b.txt'"), 'Timeout after # ms reading "…"')
  assert.equal(errorReason('x'.repeat(300)).length, 100)
})

test('weekly: a week with no turns posts nothing (no file, no card) and is not retried', async () => {
  const r = rig([[text('hi')]])
  try {
    kvSet(r.ctx.db, 'insight.installedAt', String(new Date(2026, 10, 1).getTime()))
    assert.equal(await weekly(r.ctx, new Date(2026, 10, 9, 9)), false)
    assert.equal(r.ctx.tx.page(r.main.id, undefined, 100).filter((e) => e.body.kind === 'artifact' || e.body.kind === 'widget').length, 0)
    assert.equal(await weekly(r.ctx, new Date(2026, 10, 9, 10)), false)
  } finally { r.cleanup() }
})
