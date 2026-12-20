import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Page } from '@playwright/test'
import { expect, test, SHOWN_CHAT } from '../fixtures'
import { spawnServer } from '../serverProc'

const serverDir = join(dirname(fileURLToPath(import.meta.url)), '../../../server')
const mod = process.platform === 'darwin' ? 'Meta' : 'Control'
let before = ''
test.beforeEach(async ({ env, page }) => {
  before = readFileSync(env.fakeScript, 'utf8')
  await page.evaluate(async () => { try { await (window as any).desktop?.setDevMode?.(false) } catch { /* */ } })
})
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

const call = (env: { url: string; token: string }, method: string, path: string, body?: unknown) =>
  fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }).then((r) => r.json() as Promise<any>)

async function open(page: Page, name: string) {
  await page.keyboard.press(`${mod}+k`)
  await page.locator('.palette input').fill(name)
  await page.keyboard.press('Enter')
  await expect(page.locator(`${SHOWN_CHAT} .composer:visible`)).toHaveCount(1)
}
const send = async (page: Page, text: string) => { const box = page.getByRole('textbox', { name: 'Message' }); await box.fill(text); await box.press('Enter') }
const toast = (page: Page, text: string | RegExp) => page.locator('[data-sileo-toast]', { hasText: text })
const rows = async (env: { url: string; token: string }, name: string) => {
  const agents = (await call(env, 'GET', '/api/agents')) as { id: string; name: string }[]
  const a = agents.find((x) => x.name === name)!
  return ((await call(env, 'GET', `/api/agents/${a.id}/transcript`)).entries as { body: { kind: string } }[]).length
}

test('a server disconnect and reconnect is a toast, not a transcript row', async ({ page, env }) => {
  page.removeAllListeners('console') // killing the server makes Chromium log connection-refused errors: expected
  await open(page, 'Bot 06')
  const rowsBefore = await rows(env, 'Bot 06')
  const noticesBefore = await page.locator('.notice').count()
  const port = new URL(env.url).port
  for (const p of execFileSync('lsof', ['-ti', `tcp:${port}`, '-sTCP:LISTEN']).toString().trim().split('\n')) process.kill(Number(p))
  await expect(toast(page, 'Reconnecting…')).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('.banner', { hasText: 'Reconnecting' })).toHaveCount(0) // no banner any more
  const child = spawnServer(serverDir, { PORT: port, BOATHOUSE_DATA_ROOT: join(env.root, 'data'), BOATHOUSE_FAKE_PROVIDER: '1', BOATHOUSE_FAKE_SCRIPT: env.fakeScript, ANTHROPIC_API_KEY: 'sk-ant-fake', OPENAI_API_KEY: 'sk-fake' }, { detached: true })
  child.unref()
  process.on('exit', () => { try { process.kill(-child.pid!) } catch { /* gone */ } })
  await expect(toast(page, 'Reconnected')).toBeVisible({ timeout: 40_000 })
  await expect(toast(page, 'Reconnecting…')).toHaveCount(0, { timeout: 10_000 }) // dismissed on resolve
  expect(await page.locator('.notice').count()).toBe(noticesBefore)
  expect(await rows(env, 'Bot 06')).toBe(rowsBefore)
})

test('a failed turn is an error toast plus a small marker on that turn, no grey paragraph', async ({ page, env }) => {
  writeFileSync(env.fakeScript, JSON.stringify({ 'toast-fail': { match: 'toast fail now', tool: 'calendar_list', input: {}, failWith: 'The scripted provider said no' }, ...JSON.parse(before) }, null, 2))
  await open(page, 'Bot 07')
  await send(page, 'toast fail now')
  const err = toast(page, /Something went wrong/) // the plain sentence; the raw message is Dev mode only
  await expect(err).toBeVisible({ timeout: 30_000 })
  await expect(err).toHaveAttribute('data-state', 'error') // errors stay until dismissed
  await expect(err.locator('[data-sileo-button]')).toHaveText('Try again') // the one-click action
  await expect(page.locator('[role=alert]', { hasText: 'Something went wrong' }).first()).toBeAttached() // announced assertively
  const mark = page.locator('.error-entry.error-mark')
  await expect(mark).toHaveCount(1)
  await expect(mark.locator('summary')).toContainText('Failed')
  await expect(page.locator('.error-entry:not(.error-mark)')).toHaveCount(0)
  await mark.locator('summary').click() // the details open on demand
  await expect(mark.locator('.error-mark-body')).toContainText('Something went wrong')
})

test('an approval card stays inline', async ({ page, env }) => {
  const settings = await call(env, 'GET', '/api/settings')
  try {
    writeFileSync(env.fakeScript, JSON.stringify({ 'toast-ap': { match: 'toast approve write', tool: 'box_write_file', input: { path: 'toast.txt', content: 'hi' } }, ...JSON.parse(before) }, null, 2))
    await call(env, 'PUT', '/api/settings', { ...settings, autonomyOverride: true, assistant: { ...settings.assistant, decide: false }, approvalModes: Object.fromEntries(Object.keys(settings.approvalModes).map((k) => [k, 'needs-approval'])) })
    await open(page, 'Bot 08')
    await send(page, 'toast approve write')
    await expect(page.locator(`${SHOWN_CHAT} .approval.pending`)).toBeVisible({ timeout: 20_000 })
    await expect(page.locator('[data-sileo-toast]', { hasText: /approv/i })).toHaveCount(0) // an actionable card never moves into a toast
  } finally {
    await call(env, 'POST', '/api/approvals/deny-all').catch(() => {})
    await call(env, 'PUT', '/api/settings', settings).catch(() => {})
  }
})
