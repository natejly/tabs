import type { Page } from '@playwright/test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { deleteBotsItCreates, expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// Real turns on the scripted model and the real insight plugin: mark a reply wrong (card button and /wrong, with undo and the local case file),
// save a job with /job save, run it from the palette, see it in Settings, open the friction report from the palette.
deleteBotsItCreates()
const SHOTS = process.env.INSIGHT_SHOTS // optional: where to drop screenshots
type Env = { url: string; token: string; fakeScript: string; root: string }
const api = async (env: Env, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
let before = ''
test.beforeEach(({ env }) => {
  before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before) }, null, 2))
})
test.afterEach(async ({ env }) => {
  writeFileSync(env.fakeScript, before)
  for (const j of await api(env, 'GET', '/api/insight/jobs')) await api(env, 'DELETE', `/api/insight/jobs/${j.id}`)
})

const freshBot = async (env: Env, name: string) => {
  const bot = (await api(env, 'POST', '/api/agents', { name: `${name} ${Date.now()}` })) as { id: string; name: string }
  // A new Bot no longer opens with a setup turn (onboarding rebuild), so there is nothing to wait out before the first message.
  return bot
}
const open = async (page: Page, name: string) => {
  await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill(name); await page.keyboard.press('Enter')
  await expect(page.locator('.composer')).toBeVisible()
}
const box = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const say = async (page: Page, text: string) => { await box(page).fill(text); await box(page).press('Enter') }
const toast = (page: Page, text: string) => expect(page.locator('[data-sileo-toast]').filter({ hasText: text }).first()).toBeVisible()
const shot = async (page: Page, target: ReturnType<Page['locator']>, name: string, env: { theme: string; size: { width: number } }) => {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  await target.first().scrollIntoViewIfNeeded()
  await target.first().screenshot({ path: join(SHOTS, `${name}-${env.theme}-${env.size.width}.png`) })
}
/** The Bot has finished its reply to `text`. */
const replied = (env: Env, id: string, text: string) => expect.poll(async () => {
  const es = (await api(env, 'GET', `/api/agents/${id}/transcript?limit=80`)).entries as { body: { kind: string; text?: string; streaming?: boolean } }[]
  const i = es.map((e) => e.body.kind === 'user_message' && e.body.text === text).lastIndexOf(true)
  return i >= 0 && es.slice(i).some((e) => e.body.kind === 'assistant_text' && !e.body.streaming) && !es.slice(i).some((e) => e.body.streaming)
}, { timeout: 30_000 }).toBe(true)
// Chat hits that contain the words rank above Actions, so pick the row by its label instead of pressing Enter.
const palette = async (page: Page, q: string, label: string) => { await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill(q); await page.getByRole('option', { name: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) }).first().click() } // anchored: the "Ask <Bot>: <query>" row also contains the label and wins the click while the actions are still loading

test('mark a reply wrong with /wrong and undo it with a second /wrong', async ({ page, env }) => {
  const bot = await freshBot(env, 'IX mark')
  await open(page, bot.name)
  await say(page, 'ix plain hello')
  await expect(page.locator('.assistant .md').last()).toBeVisible()
  await replied(env, bot.id, 'ix plain hello')
  await say(page, '/wrong')
  await toast(page, 'Marked as wrong')
  expect((await api(env, 'GET', `/api/insight/marks/for?agentId=${bot.id}`)).mark).toBeTruthy()
  await say(page, '/wrong')
  await toast(page, 'Mark removed')
  expect((await api(env, 'GET', `/api/insight/marks/for?agentId=${bot.id}`)).mark).toBeUndefined()
})

test('save a job with /job save, run it from the palette, see it in Settings; open the friction report', async ({ page, env, theme, size }) => {
  const bot = await freshBot(env, 'IX job')
  await open(page, bot.name)
  const name = `Ix digest ${Date.now() % 100000}`
  await say(page, 'ix summarize my day')
  await replied(env, bot.id, 'ix summarize my day')
  // the argument is a pick list of saved jobs: typing /job offers none yet
  await box(page).fill('/job ')
  await expect(page.locator('#slash-list')).toHaveCount(0)
  await say(page, `/job save ${name}`)
  await toast(page, `Saved job "${name}"`)
  const [job] = await api(env, 'GET', '/api/insight/jobs')
  expect(job).toMatchObject({ name, botId: bot.id, prompt: 'ix summarize my day' })

  // /job <typed> offers the saved names
  await box(page).fill('/job Ix dig')
  await expect(page.locator('#slash-list')).toContainText(name)
  await box(page).fill('')

  await palette(page, `Run job: ${name}`, `Run job: ${name}`)
  await expect.poll(async () => (await api(env, 'GET', '/api/insight/jobs'))[0].recent.total, { timeout: 30_000 }).toBe(1)
  const sent = (await api(env, 'GET', `/api/agents/${bot.id}/transcript?limit=80`)).entries.filter((e: { body: { kind: string; text?: string } }) => e.body.kind === 'user_message' && e.body.text === 'ix summarize my day')
  expect(sent.length).toBe(2)

  // saved jobs are on the Bot now: its editor, Routines tab
  await page.locator(`.rail-bot[data-id="${bot.id}"]`).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Bot settings', exact: true }).click() // the rail menu's Edit is now Bot settings
  await page.getByRole('tab', { name: 'Routines', exact: true }).click()
  const sec = page.locator('section[aria-label="Saved jobs"]')
  await expect(sec).toContainText(name)
  await expect(sec).toContainText('1 of last 1 finished')
  for (const b of ['Run', 'Rename', 'Delete']) await expect(sec.getByRole('button', { name: b })).toBeVisible()
  await shot(page, sec, 'jobs', { theme, size })
  await sec.getByRole('button', { name: 'Rename' }).click()
  const input = sec.getByRole('textbox', { name: 'Job name' })
  await input.fill(`${name} v2`); await input.press('Enter')
  await expect(sec).toContainText(`${name} v2`)
  await sec.getByRole('button', { name: 'Delete' }).click()
  await sec.getByRole('button', { name: 'Confirm delete' }).click()
  await expect(sec.getByText('A saved job is a message you can run again', { exact: false })).toBeVisible()
  await shot(page, sec, 'jobs-empty', { theme, size })

  // the friction report, on demand (the Bot editor is a modal now: close it before ⌘N)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await palette(page, 'Friction report', 'Friction report: last 7 days')
  await expect(page.getByRole('heading', { name: 'Numbers' })).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText('Working turns:').first()).toBeVisible()
  await shot(page, page.locator('body'), 'report', { theme, size })
  const md = await api(env, 'GET', '/api/insight/report?days=7')
  expect(md.markdown).toContain('## Compared with last week')
})
