import type { Page } from '@playwright/test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { deleteBotsItCreates, expect, test } from '../fixtures'

// Real turns (scripted model, real handoff plugin) cover Partly done and Needs you. An approval cannot expire in a test (12 h), so the
// resume card and the done-with-file card are seeded into the transcript; the click on "Approve and resume" is forwarded to the same
// /api/sendPrompt the plugin's action uses (the server test covers the action itself).
deleteBotsItCreates()
const SHOTS = process.env.HANDOFF_SHOTS // optional: where to drop one screenshot per card state
const CONTINUE = 'Continue the task; the step that needed approval was: Write a file on Bot'
const ENTRIES = {
  'ho-partial': { match: 'ho partial', tool: 'todo_write', input: { todos: [{ id: 's1', content: 'write the intro', status: 'completed' }, { id: 's2', content: 'write the outro', status: 'pending' }] } },
  'ho-blocked': { match: 'ho blocked', tool: 'file_create', input: { path: 'ho.md', text: 'hello' } },
  'ho-resume': { match: 'continue the task; the step that needed approval', tool: 'file_create', input: { path: 'ho.md', text: 'hello' } },
}
type Env = { url: string; token: string; fakeScript: string }
const api = async (env: Env, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
let before = ''
let saved: Record<string, unknown> | undefined
test.beforeEach(async ({ env }) => {
  before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ ...ENTRIES, ...JSON.parse(before) }, null, 2))
  const s = await api(env, 'GET', '/api/settings')
  saved = { approvalModes: s.approvalModes, assistant: s.assistant, autonomyOverride: s.autonomyOverride, toolPolicy: s.toolPolicy }
  await modes(env, 'needs-approval')
})
// file_create asks, or (blocked) the writes surface is refused by settings: a denial the Bot cannot get past.
const modes = async (env: Env, writes: 'needs-approval' | 'blocked') => {
  const s = await api(env, 'GET', '/api/settings')
  await api(env, 'PUT', '/api/settings', { ...s, autonomyOverride: true, assistant: { ...s.assistant, decide: false }, toolPolicy: { ...s.toolPolicy, file_create: 'ask' }, approvalModes: { ...Object.fromEntries(Object.keys(s.approvalModes).map((k) => [k, 'needs-approval'])), writes } })
}
test.afterEach(async ({ env }) => {
  writeFileSync(env.fakeScript, before)
  await api(env, 'POST', '/api/approvals/deny-all').catch(() => {})
  if (saved) await api(env, 'PUT', '/api/settings', { ...(await api(env, 'GET', '/api/settings')), ...saved })
})

const freshBot = async (env: Env, name: string) => {
  const bot = (await api(env, 'POST', '/api/agents', { name: `${name} ${Date.now()}` })) as { id: string; name: string; currentSessionId: string }
  await expect.poll(async () => ((await api(env, 'GET', `/api/agents/${bot.id}/transcript?limit=20`)).entries ?? []).some((e: { body: { kind: string } }) => e.body.kind === 'assistant_text'), { timeout: 30_000 }).toBe(true)
  return bot
}
const open = async (page: Page, name: string) => {
  await page.keyboard.press('ControlOrMeta+n'); await page.locator('.palette input').fill(name); await page.keyboard.press('Enter')
  await expect(page.locator('.composer')).toBeVisible()
}
const say = async (page: Page, text: string) => { const box = page.getByRole('textbox', { name: 'Message' }); await box.fill(text); await box.press('Enter') }
const card = (page: Page) => page.locator('.wg-card[aria-label="Handoff"]')
const shot = async (page: Page, name: string, env: { theme: string; size: { width: number } }, which: 'first' | 'last' = 'last') => {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  const c = which === 'first' ? card(page).first() : card(page).last()
  await c.scrollIntoViewIfNeeded()
  await c.screenshot({ path: join(SHOTS, `${name}-${env.theme}-${env.size.width}.png`) })
}

test('a turn with open todos ends in one Partly done card under the reply; a blocked step gives Needs you', async ({ page, env, theme, size }) => {
  const bot = await freshBot(env, 'HO real')
  await open(page, bot.name)
  await say(page, 'ho partial')
  await expect(card(page)).toHaveCount(1, { timeout: 30_000 })
  await expect(card(page).locator('.wg-chip', { hasText: 'Partly done' })).toBeVisible()
  await expect(card(page)).toContainText('Done: write the intro')
  await expect(card(page)).toContainText('Not done: write the outro')
  await expect(page.locator('.assistant .md').last()).toBeVisible() // the reply is still there
  await shot(page, 'partial', { theme, size })

  await modes(env, 'blocked')
  await say(page, 'ho blocked')
  await expect(card(page).locator('.wg-chip', { hasText: 'Needs you' })).toBeVisible({ timeout: 30_000 })
  await expect(card(page).last()).toContainText('blocked by your approval settings')
  await expect(card(page).getByRole('button', { name: 'Approve and resume' })).toHaveCount(0) // only an expired card can be re-asked
  // the earlier Partly done card was closed by the newer one; the transcript keeps the reply text untouched
  await expect(page.locator('.assistant .md').last()).toBeVisible()
  await shot(page, 'needs-you', { theme, size })
})

test('a done turn with a deliverable shows just the file, Open works; Approve and resume leads to an approval card', async ({ page, env, theme, size }) => {
  const bot = await freshBot(env, 'HO seeded')
  const file = await api(env, 'POST', '/api/files', { agentId: bot.id, name: 'handoff-report.md', text: '# Report\n\nHello from the Bot.' })
  const t = Date.now()
  const entry = (n: number, body: unknown) => ({ seq: n, updatedSeq: n, entryId: `ho${n}`, agentId: bot.id, sessionId: bot.currentSessionId, createdAt: t - 10_000 + n, body })
  const entries = [
    entry(1, { kind: 'user_message', text: 'make the report', initiator: 'user' }),
    entry(2, { kind: 'assistant_text', text: 'The report is ready.', streaming: false }),
    entry(3, { kind: 'widget', pluginId: 'handoff', type: 'handoff.summary', state: 'done', fallback: 'fallback done', data: { status: 'done', files: [{ id: file.id, name: 'handoff-report.md', size: 36, kind: 'md', version: file.version }], done: [], notDone: [], needs: [] } }),
    entry(4, { kind: 'user_message', text: 'now publish it', initiator: 'user' }),
    entry(5, { kind: 'assistant_text', text: 'I could not publish it, the approval timed out.', streaming: false }),
    entry(6, { kind: 'widget', pluginId: 'handoff', type: 'handoff.summary', state: 'active', fallback: 'fallback needs', data: { status: 'needs', files: [], done: ['wrote the report', 'checked the links'], notDone: [], needs: ['Write a file on Bot (the approval expired)'], resume: 'Write a file on Bot' } }),
  ]
  await page.addInitScript(({ id, entries, text }) => {
    const orig = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.includes(`/api/agents/${id}/transcript`)) return new Response(JSON.stringify({ entries }), { status: 200, headers: { 'content-type': 'application/json' } })
      if (url.includes('/api/widgets/ho6/action')) {
        const base = new URL(url).origin
        const auth = (init?.headers as Record<string, string> | undefined)?.authorization ?? (init?.headers as Headers | undefined)?.get?.('authorization') ?? ''
        await orig(`${base}/api/sendPrompt`, { method: 'POST', headers: { authorization: auth, 'content-type': 'application/json' }, body: JSON.stringify({ agentId: id, messageId: `ho-${Date.now()}`, text, initiator: 'user', queue: true }) })
        return new Response(JSON.stringify({ entry: { ...entries[5], body: { ...entries[5].body, data: { ...entries[5].body.data, resume: undefined, resuming: true }, note: 'Asked to continue. It will ask you to approve again' } } }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      return orig(input, init)
    }
  }, { id: bot.id, entries, text: CONTINUE })
  await page.reload()
  await page.locator('.rail').waitFor()
  await open(page, bot.name)

  const done = card(page).first()
  await expect(done.locator('.wg-name')).toHaveText('handoff-report.md')
  await expect(done.locator('.wg-chip', { hasText: /^(Done|Partly done|Needs you|Not verified)$/ })).toHaveCount(0) // done with a file: just the chip of the file, no status noise
  for (const b of ['Open', 'Reveal']) await expect(done.getByRole('button', { name: b })).toBeVisible()
  await expect(page.locator('.assistant .md', { hasText: 'The report is ready.' })).toBeVisible() // the reply above is untouched
  await shot(page, 'done-file', { theme, size }, 'first')
  await done.getByRole('button', { name: 'Open' }).click()
  const viewer = page.getByRole('group', { name: / (file|tile)$/ }).and(page.locator('.stage-item:not(.kept)')).filter({ has: page.locator('.viewer-head') }).last() // the file opens as a workbench tab pane, not the Bot panel
  await expect(viewer).toContainText('Hello from the Bot.')
  await page.locator('.top-rail .bs-tab.on .bs-x').click() // the tab's ×: a tab's viewer has no Close // the viewer tab covers the chat: close it to get the cards back
  await expect(viewer).toHaveCount(0)

  const needs = card(page).last()
  await expect(needs.locator('.wg-chip', { hasText: 'Needs you' })).toBeVisible()
  await expect(needs).toContainText('Done: wrote the report; checked the links')
  await expect(needs).toContainText('Needs you: Write a file on Bot (the approval expired)')
  await shot(page, 'needs-resume', { theme, size })
  await needs.getByRole('button', { name: 'Approve and resume' }).click()
  await expect(page.locator('.approval.pending')).toBeVisible({ timeout: 30_000 })
})
