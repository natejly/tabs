import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp } from '../http.js'
import { FakeClaude, makeCtx } from '../testutil.js'
import { routineIntent } from '../feel.js'
import { blockDelegatedCli } from '../plugins/coding/gate.js'
import { canvasTools, CANVAS_GUIDE } from '../plugins/canvas/tools.js'
import cursor from '../plugins/cursor/index.js'
import { fileTools } from '../plugins/files/tools.js'
import google from '../plugins/google/index.js'
import { sendCmd } from '../plugins/mac/tools.js'
import { documentTools, fileName } from '../tools/documents.js'
import { isBlockedIp, webSearchTool } from '../plugins/web/tools.js'

const named = (list: { name: string }[], name: string) => list.some((t) => t.name === name)

test('everyday: Got it finishes setup from the first card', async () => {
  const m = makeCtx(new FakeClaude([]))
  const app = createApp(m.ctx, 'tok')
  const h = { authorization: 'Bearer tok', 'content-type': 'application/json' }
  try {
    const start = await app.request('/api/onboarding/start', { method: 'POST', headers: h, body: '{}' })
    assert.equal(start.status, 200)
    const card = await start.json() as { done: boolean; entryId: string; step: string }
    assert.equal(card.done, false)
    assert.equal(card.step, 'gmail')
    const act = await app.request(`/api/widgets/${card.entryId}/action`, {
      method: 'POST', headers: h, body: JSON.stringify({ action: 'finish' }),
    })
    const body = await act.json() as { entry: { body: { state: string; note?: string } } }
    assert.equal(act.status, 200)
    assert.equal(body.entry.body.state, 'done')
    assert.equal(body.entry.body.note, 'Setup complete')
    const after = await (await app.request('/api/onboarding', { headers: h })).json() as { done: boolean; show: boolean }
    assert.equal(after.done, true)
    assert.equal(after.show, false)
  } finally { m.cleanup() }
})

test('productivity: a reminder from chat is stored on that Bot', () => {
  const now = Date.now()
  const intent = routineIntent('remind me to call the bank at 3pm', now, 'UTC')
  assert.equal(intent?.action, 'create')
  assert.equal(typeof intent?.onceAt, 'number')
  assert.match(intent?.name ?? '', /call the bank/)
  const week = routineIntent('every weekday morning, check the inbox', now, 'UTC')
  assert.equal(week?.action, 'create')
  assert.equal(week?.cron, '0 8 * * 1-5')
  const m = makeCtx(new FakeClaude([]))
  try {
    const agent = m.ctx.agents.ensureMain()
    const r = m.ctx.scheduler.create(agent.id, {
      name: intent!.name, prompt: 'Reminder', reminder: intent!.reminder, trigger: { kind: 'once', at: intent!.onceAt! },
    })
    assert.ok(m.ctx.scheduler.list(agent.id).some((x) => x.id === r.id && x.name === intent!.name))
  } finally { m.cleanup() }
})

test('productivity: mail and calendar tools keep send and create behind a review', () => {
  const names = google.tools.map((t) => t.name)
  for (const n of ['gmail_search', 'gmail_draft', 'gmail_send', 'calendar_events', 'calendar_create']) assert.ok(names.includes(n), n)
  assert.equal(typeof google.tools.find((t) => t.name === 'gmail_send')?.review, 'function')
  assert.equal(typeof google.tools.find((t) => t.name === 'calendar_create')?.review, 'function')
  assert.ok(google.outbound.includes('gmail_send'))
  assert.ok(google.outbound.includes('calendar_create'))
})

test('coder: cursor-agent stays out of the shell, and a terminal send types the line', () => {
  assert.throws(() => blockDelegatedCli('cursor-agent -p hi', true), /worktree/)
  assert.doesNotThrow(() => blockDelegatedCli('ls', true))
  assert.ok(cursor.tools.some((t) => t.name === 'cursor_run'))
  const cmd = sendCmd('dev', 'ls', undefined, true)
  assert.match(cmd, /send-keys/)
  assert.match(cmd, /ls/)
  assert.match(cmd, /Enter/)
  assert.throws(() => sendCmd('dev', '', undefined, true), /input/)
})

test('research: a report is a markdown file, and fetch stays off the private network', () => {
  assert.equal(named(fileTools, 'file_search'), true)
  const doc = documentTools.find((t) => t.name === 'write_document')
  const format = doc?.properties.format
  assert.ok(format && typeof format === 'object' && 'enum' in format)
  assert.deepEqual(format.enum, ['markdown', 'tsx'])
  assert.equal(fileName('Weekly report'), 'Weekly report.md')
  assert.deepEqual(webSearchTool.required, ['query'])
  assert.equal(isBlockedIp('127.0.0.1'), true)
  assert.equal(isBlockedIp('10.1.2.3'), true)
  assert.equal(isBlockedIp('8.8.8.8'), false)
})

test('creative: documents and canvases, not an image generator', () => {
  assert.equal(named(canvasTools, 'canvas_create'), true)
  assert.equal(named(documentTools, 'write_document'), true)
  const names = [...canvasTools, ...documentTools, ...fileTools].map((t) => t.name)
  assert.equal(names.some((n) => /image_generate|imagine|dall/i.test(n)), false)
})

test('creative: CANVAS_GUIDE maps dashboard intent to canvas', () => {
  assert.match(CANVAS_GUIDE, /dashboard/i)
  assert.match(CANVAS_GUIDE, /canvas/i)
  assert.match(CANVAS_GUIDE, /tracker|live view/i)
})
