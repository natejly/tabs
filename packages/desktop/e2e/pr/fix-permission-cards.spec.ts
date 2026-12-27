import { readFileSync, writeFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { devOn } from '../devMode'
import { expect, test } from '../fixtures'
import { openBotEditor } from '../settingsNav'
import { showChat } from '../stage'

// Permission cards: what a waiting card shows, what its row says, and that "Always allow" saves what it names.
type Env = { url: string; token: string; fakeScript: string }
const SHOTS = process.env.CARD_SHOTS
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }

const CALLS: Record<string, [string, object]> = {
  'pc edit': ['box_edit_file', { path: 'src/greeting.ts', old: 'export const hi = "hello"\nexport const a = 1', new: 'export const hi = "good morning"\nexport const a = 2' }],
  'pc shell': ['box_shell', { command: 'echo hi' }],
  'pc host': ['box_write_file', { path: 'notes/plan.md', content: '# Plan' }],
}
let script = '', settings: unknown
const api = async <T = any,>(env: Env, p: string, method = 'GET', body?: unknown): Promise<T> =>
  (await (await fetch(`${env.url}${p}`, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })).json()) as T
test.beforeEach(async ({ env }) => {
  script = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ ...Object.fromEntries(Object.entries(CALLS).map(([match, [tool, input]]) => [match, { match, tool, input }])), 'pc browse': { match: 'pc browse', steps: [{ tool: 'tool_search', input: { query: 'boathouse_browser' } }, { tool: 'boathouse_browser', input: { action: 'navigate', url: 'https://example.com/account?tab=billing' } }] }, ...JSON.parse(script) }))
  const s = await api(env, '/api/settings'); settings = s
  await api(env, '/api/settings', 'PUT', { ...s, assistant: { ...s.assistant, decide: false }, approvalModes: { ...s.approvalModes, box_shell: 'needs-approval', browser: 'needs-approval' } })
})
test.afterEach(async ({ env }) => {
  for (const a of await api<any[]>(env, '/api/approvals')) await api(env, `/api/approvals/${a.approvalId}/resolve`, 'POST', { resolution: 'deny', actionHash: a.actionHash })
  writeFileSync(env.fakeScript, script)
  await api(env, '/api/settings', 'PUT', settings)
})

const openBot = async (page: Page, env: Env, name: string) => {
  const bot = (await api<any[]>(env, '/api/agents')).find((a) => a.name === name) as { id: string }
  await showChat(page)
  await page.locator(`.rail-bot[data-id="${bot.id}"]`).click()
  return bot.id
}
const say = (env: Env, id: string, text: string) => api(env, '/api/sendPrompt', 'POST', { agentId: id, messageId: crypto.randomUUID(), text })

test('a waiting file edit shows the diff, its row does not say it ran, and the keys are named for this computer', async ({ page, env }) => {
  const id = await openBot(page, env, 'Bot 10')
  await say(env, id, 'pc edit')
  const card = page.locator('.approval.pending')
  await expect(card).toBeVisible()
  await expect(card.locator('.diff-del')).toHaveCount(2)
  await expect(card.locator('.diff-add')).toHaveText(['+ export const hi = "good morning"\n', '+ export const a = 2'])
  await card.getByRole('button', { name: /Not now/ }).click()
  await expect(card).toHaveCount(0)
  await say(env, id, 'pc shell')
  await expect(card.locator('.approval-title')).toHaveText("Run a command on Bot 10's computer?")
  const rows = page.locator('.tool-row .tool-label')
  await expect(rows.last()).toHaveText('Run')
  await expect(page.locator('.tool-row .tool-label', { hasText: 'Ran' })).toHaveCount(0)
  await card.focus()
  const mac = process.platform === 'darwin'
  await expect(card.locator('.btn.primary .kbd, .ui-btn.primary .kbd')).toHaveText(mac ? '⌘↵' : 'Ctrl+↵')
  await shot(page, 'waiting-shell')
  await page.keyboard.press('Escape') // Esc on the card is Not now: the server must record a denial and not run it
  await expect(card).toHaveCount(0)
  await expect.poll(async () => (await api(env, `/api/agents/${id}/transcript?limit=30`)).entries.filter((e: any) => e.body.kind === 'tool_call' && e.body.name === 'box_shell').map((e: any) => e.body.status)).toEqual(['denied'])
  await expect(rows.last()).toHaveText('Run')
  await shot(page, 'denied-shell')
})

test('"Always allow" saves the one tool it names, it is listed on the Bot, and removing it asks again', async ({ page, env }) => {
  const id = await openBot(page, env, 'Bot 11')
  await say(env, id, 'pc shell')
  const card = page.locator('.approval.pending')
  await card.locator('.approval-more summary').click()
  const always = card.getByRole('button', { name: /Always allow/ })
  await expect(always).toContainText('Stops asking before running commands on its computer, in every chat with Bot 11')
  await shot(page, 'always-menu')
  await always.click()
  await expect(card).toHaveCount(0)
  const tools = async () => (await api<any[]>(env, '/api/agents')).find((a) => a.id === id).allowTools ?? []
  await expect.poll(tools).toEqual(['box_shell'])
  await openBotEditor(page, id)
  const list = page.locator('fieldset[data-setting="autonomy.standing"]')
  await page.locator('summary', { hasText: /^More$/ }).filter({ visible: true }).last().click()
  await expect(list).toContainText('Running commands on its computer')
  await list.scrollIntoViewIfNeeded()
  await shot(page, 'always-listed')
  await list.getByRole('button', { name: 'Remove box_shell' }).click()
  await expect.poll(tools).toEqual([])
})

test('two cards at once, one from a routine: both wait, and Stop ends them without calling it a denial', async ({ page, env }) => {
  const id = await openBot(page, env, 'Bot 12')
  const r = await api(env, '/api/routines', 'POST', { agentId: id, name: 'Nightly tidy', prompt: 'pc host', trigger: { kind: 'cron', cron: '0 4 1 1 *' } })
  await api(env, `/api/routines/${r.id}/run`, 'POST')
  const cards = page.locator('.approval.pending')
  await expect(cards).toHaveCount(1, { timeout: 20_000 })
  await expect(cards).toContainText('From a routine')
  await shot(page, 'unattended')
  await say(env, id, 'pc shell')
  await expect(cards).toHaveCount(2, { timeout: 20_000 })
  await shot(page, 'two-cards')
  await api(env, '/api/interrupt', 'POST', { agentId: id })
  await expect(cards).toHaveCount(0) // both fold away, still in their waiting look; Dev mode keeps each one's result line
  await devOn(page)
  await expect(page.locator('.approval.resolved .approval-line', { hasText: 'Stopped' })).toHaveCount(2)
  await expect(page.locator('.approval.resolved .approval-line', { hasText: 'Denied' })).toHaveCount(0)
  await page.keyboard.press('ControlOrMeta+Alt+Shift+d')
  await api(env, `/api/routines/${r.id}`, 'DELETE')
})

test('the browser and group chat cards', async ({ page, env }) => {
  const id = await openBot(page, env, 'Bot 13')
  await say(env, id, 'pc browse')
  const card = page.locator('.approval.pending')
  await expect(card).toBeVisible({ timeout: 20_000 })
  await expect(card).toContainText('example.com')
  await shot(page, 'browser')
  // A plain mouse click, with the card not yet focused: the button must not move out from under the press.
  const no = card.getByRole('button', { name: /Not now/ }), at = (await no.boundingBox())!
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2)
  await page.mouse.down()
  expect(await no.boundingBox()).toEqual(at)
  await page.mouse.up()
  await expect(card).toHaveCount(0)
  const crew = (await api(env, '/api/crews')).crews[0]
  const member = (await api<any[]>(env, '/api/agents')).find((a) => a.id === crew.memberIds[0])
  await page.locator(`.rail [data-id="${crew.id}"]`).first().click()
  const box = page.getByPlaceholder(`Message ${crew.name}`, { exact: true })
  await box.fill(`@${member.name} pc shell`)
  await box.press('Escape')
  await box.press('Enter')
  await expect(card).toBeVisible({ timeout: 20_000 })
  await shot(page, 'group')
})
