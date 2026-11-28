import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PluginInfo, Routine } from '@boathouse/protocol'
import { routineBlocker, PROMPT_MAX, statusLine, buildCron, parseCron, humanCron, lastText, maskUrl, nextText, pluginEvents, triggerChip, triggerLabels, webhookUrl } from '../renderer/src/lib/routines'

const NOW = Date.parse('2026-10-22T12:00:00Z')
const base: Routine = {
  id: 'r', agentId: 'a', name: 'n', prompt: 'p', cron: '', timezone: 'UTC', paused: false, lastRunAt: null, nextRunAt: null,
  trigger: { kind: 'webhook' }, until: false, state: 'active', lastResult: null,
}
const r = (o: Partial<Routine>): Routine => ({ ...base, ...o })
const gmail = { id: 'google', name: 'Google Workspace', triggers: [{ event: 'gmail.new_mail', label: 'New email', description: 'd', keyOptions: [{ value: 'INBOX', label: 'Inbox' }] }] } as unknown as PluginInfo

test('trigger chip for every kind', () => {
  assert.equal(triggerChip(r({ trigger: { kind: 'cron', cron: '0 9 * * 1-5' } })), 'Weekdays at 9:00 AM')
  assert.equal(triggerChip(r({ trigger: { kind: 'cron', cron: '5 4 1 * *' } })), 'Custom schedule')
  assert.match(triggerChip(r({ trigger: { kind: 'once', at: NOW + 3600_000 } })), /^Once · /)
  assert.equal(triggerChip(r({})), 'Webhook')
  assert.equal(triggerChip(r({ trigger: { kind: 'plugin', pluginId: 'google', event: 'gmail.new_mail' } }), triggerLabels([gmail])), 'New email')
  assert.equal(humanCron('*/30 * * * *'), 'Every 30 minutes')
})

test('next run: on event, done, paused, needs, countdown', () => {
  assert.equal(nextText(r({}), NOW), 'On event')
  assert.equal(nextText(r({ state: 'done' }), NOW), 'Done')
  assert.equal(nextText(r({ state: 'paused' }), NOW), 'Paused')
  assert.equal(nextText(r({ needs: 'Needs Google' }), NOW), 'Needs Google')
  assert.equal(nextText(r({ needs: 'Webhooks are off' }), NOW), 'Webhooks are off')
  assert.equal(nextText(r({ nextRunAt: NOW + 10 * 60_000 }), NOW), 'in 10m')
})

test('last result states', () => {
  assert.equal(lastText(r({}), NOW), 'Never run')
  assert.match(lastText(r({ lastResult: { at: NOW - 60_000, outcome: 'quiet' } }), NOW), /Nothing to report$/)
  assert.match(lastText(r({ lastResult: { at: NOW - 60_000, outcome: 'reported', text: 'x'.repeat(100) } }), NOW), /Reported: x{60}$/)
  assert.match(lastText(r({ lastResult: { at: NOW - 60_000, outcome: 'error', text: 'boom' } }), NOW), /Error: boom$/)
  assert.match(lastText(r({ lastResult: { at: NOW, outcome: 'rejected', text: 'Rate limited' } }), NOW), /Rate limited$/)
})

test('webhook url: built from the server address, masked until revealed', () => {
  const u = webhookUrl('http://127.0.0.1:4000/', '/hooks/abc?k=SECRETVALUE')
  assert.equal(u, 'http://127.0.0.1:4000/hooks/abc?k=SECRETVALUE')
  assert.ok(!maskUrl(u).includes('SECRETVALUE'))
  assert.match(maskUrl(u), /hooks\/abc\?k=•+$/)
})

test('add form: cron is built from picks; plugin events come from the catalog', () => {
  assert.equal(buildCron('weekdays', '09:30'), '30 9 * * 1-5')
  assert.equal(buildCron('daily', '07:00'), '0 7 * * *')
  assert.equal(buildCron('weekly', '18:15', '5'), '15 18 * * 5')
  assert.equal(buildCron('hourly', '00:20'), '20 * * * *')
  assert.deepEqual(pluginEvents([gmail, { id: 'x', name: 'X' } as PluginInfo]).map((e) => [e.value, e.label, e.keys.length]), [['google|gmail.new_mail', 'New email (Google Workspace)', 1]])
})

test('status line reads naturally for every state', () => {
  assert.equal(statusLine(r({}), NOW), 'Runs on event · Never run')
  assert.match(statusLine(r({ trigger: { kind: 'cron', cron: '0 9 * * *' }, nextRunAt: NOW + 7_200_000 }), NOW), /^Next .+ · Never run$/)
  assert.equal(statusLine(r({ state: 'paused', lastRunAt: NOW - 60_000, lastResult: { at: NOW - 60_000, outcome: 'quiet' } }), NOW).startsWith('Paused · Last '), true)
  assert.equal(statusLine(r({ needs: 'Needs Google' }), NOW), 'Needs Google · Never run')
  assert.equal(statusLine(r({ state: 'done', lastResult: { at: NOW, outcome: 'reported', text: 'x' } }), NOW).startsWith('Done · Last '), true)
})

test('parseCron inverts buildCron for every picker shape and refuses the rest', () => {
  for (const [freq, time, dow] of [['daily', '08:00', '1'], ['weekdays', '06:45', '1'], ['weekly', '17:30', '4'], ['hourly', '00:15', '1']] as const) {
    assert.deepEqual(parseCron(buildCron(freq, time, dow)), { freq, time, dow })
  }
  for (const c of ['*/5 * * * *', '5 4 1 * *', '0 9 * * 1,3', '0 9-17 * * *', 'x']) assert.equal(parseCron(c), null, c)
})

test('Save says why it is disabled, in plain words', () => {
  const ok = { name: 'Brief', text: 'Do it', reminderMode: false, hasBot: true }
  assert.equal(routineBlocker(ok), null)
  assert.match(routineBlocker({ ...ok, name: ' ' })!, /name/)
  assert.match(routineBlocker({ ...ok, text: '' })!, /what the Bot should do/)
  assert.match(routineBlocker({ ...ok, text: '', reminderMode: true })!, /reminder message/)
  assert.match(routineBlocker({ ...ok, text: 'x'.repeat(PROMPT_MAX + 3) })!, /3 characters over the 20,000 limit/)
  assert.equal(routineBlocker({ ...ok, text: 'x'.repeat(PROMPT_MAX) }), null)
  assert.match(routineBlocker({ ...ok, onceAt: 5, now: 10 })!, /future/)
  assert.equal(routineBlocker({ ...ok, onceAt: 20, now: 10 }), null)
})
