import { readFileSync, writeFileSync } from 'node:fs'
import { expect, openBotChat, test } from '../fixtures'
import { openStagePanel } from '../stage'

test.describe('composer drafts and chat a11y', () => {
  test('an unsent draft survives a Bot switch and a reload, and is cleared by send', async ({ page }) => {
    await page.locator('.rail').waitFor()
    await openBotChat(page, 'Bot 07')
    await page.locator('.composer textarea').fill('draft in seven')
    await openBotChat(page, 'Bot 06')
    await expect(page.locator('.composer textarea')).toHaveValue('')
    await page.locator('.composer textarea').fill('draft in six')
    await openBotChat(page, 'Bot 07')
    await expect(page.locator('.composer textarea')).toHaveValue('draft in seven')
    await page.reload()
    await page.locator('.rail').waitFor()
    await openBotChat(page, 'Bot 06')
    await expect(page.locator('.composer textarea')).toHaveValue('draft in six')
    await page.locator('.composer textarea').press('Enter')
    await expect(page.locator('.composer textarea')).toHaveValue('')
    await openBotChat(page, 'Bot 07')
    await expect(page.locator('.composer textarea')).toHaveValue('draft in seven')
    await page.locator('.composer textarea').fill('')
  })

  test('the thread cost chip has an accessible name', async ({ page }) => {
    await page.locator('.rail').waitFor()
    await openBotChat(page, 'Bot 07')
    const panel = await openStagePanel(page, 'Details')
    await expect(panel.locator('button.wi-cost')).toHaveAccessibleName(/^Model and cost/)
  })
})

test.describe('keyboard approvals and the Auto check note', () => {
  type Env = { url: string; token: string; fakeScript: string }
  const call = (env: Env, method: string, path: string, body?: unknown) =>
    fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }).then(async (r) => {
      if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
      return r.json() as Promise<any>
    })
  let restore: (() => void) | undefined
  let saved: any
  test.beforeEach(async ({ env }) => {
    const before = readFileSync(env.fakeScript, 'utf8')
    writeFileSync(env.fakeScript, JSON.stringify({ kbd: { match: 'kbd write', tool: 'box_write_file', input: { path: 'kbd.txt', content: 'hello' } }, ...JSON.parse(before) }, null, 2))
    restore = () => writeFileSync(env.fakeScript, before)
    const s = await call(env, 'GET', '/api/settings')
    saved = { approvalModes: s.approvalModes, assistant: s.assistant, autonomyOverride: s.autonomyOverride }
    await call(env, 'PUT', '/api/settings', { ...s, autonomyOverride: true, assistant: { ...s.assistant, decide: false }, approvalModes: Object.fromEntries(Object.keys(s.approvalModes).map((k) => [k, 'needs-approval'])) })
  })
  test.afterEach(async ({ env }) => {
    restore?.()
    await call(env, 'POST', '/api/approvals/deny-all').catch(() => {})
    await call(env, 'PUT', '/api/settings', { ...(await call(env, 'GET', '/api/settings')), ...saved })
  })

  test('composer -> Tab or shortcut -> approve with the keyboard; announced; the note is inside the card', async ({ page }) => {
    await page.locator('.rail').waitFor()
    await openBotChat(page, 'Bot 11')
    const box = page.getByRole('textbox', { name: 'Message' })
    await box.fill('kbd write')
    await box.press('Enter')
    const card = page.locator('.approval.pending')
    await expect(card).toBeVisible({ timeout: 20_000 })
    await expect(page.locator('#a11y-live')).toContainText('Approval needed')
    await expect(card).toContainText(/Tab or .*jumps here/)
    // No key in the test env: the check could not run, and the card says so once, in itself.
    await expect(card.locator('.approval-hint', { hasText: "Auto check couldn't run, so it asked you." })).toBeVisible()
    await expect(page.getByText('Auto check unavailable')).toHaveCount(0)
    await expect(page.getByText('Background model')).toHaveCount(0)
    // Tab from the empty composer lands on the card; the shortcut does too, from anywhere.
    await box.focus()
    await page.keyboard.press('Tab')
    await expect(card).toBeFocused()
    await box.focus()
    await page.keyboard.press('ControlOrMeta+Shift+a')
    await expect(card).toBeFocused()
    await page.keyboard.press('ControlOrMeta+Enter')
    await expect(page.locator('.approval.pending')).toHaveCount(0, { timeout: 10_000 })
  })

  test('the skip link is the first Tab stop and lands in the composer', async ({ page }) => {
    await page.locator('.rail').waitFor()
    await openBotChat(page, 'Bot 11')
    await page.reload(); await page.locator('.rail').waitFor() // a fresh page starts Tab at the top
    await page.evaluate(() => { document.body.tabIndex = -1; document.body.focus() })
    await page.keyboard.press('Tab')
    const skip = page.getByRole('link', { name: 'Skip to chat' })
    await expect(skip).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('textbox', { name: 'Message' })).toBeFocused()
  })
})

test.describe('Stop collapse, send chips, long messages', () => {
  let before = ''
  test.beforeEach(async ({ env }) => {
    before = readFileSync(env.fakeScript, 'utf8')
    writeFileSync(env.fakeScript, JSON.stringify({ 'r2-hold': { match: 'r2 hold calendar', tool: 'calendar_list', input: {}, holdMs: 60_000 }, ...JSON.parse(before) }, null, 2))
  })
  test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

  test('Stop leaves one notice for the unsent messages, and their bubbles say Not sent', async ({ page, env }) => {
    await page.locator('.rail').waitFor()
    await openBotChat(page, 'Bot 13')
    const box = page.getByRole('textbox', { name: 'Message' })
    await box.fill('r2 hold calendar')
    await box.press('Enter')
    await expect(page.locator('.typing-row')).toContainText(/Reading your calendar/, { timeout: 20_000 })
    for (const t of ['r2 later one', 'r2 later two']) {
      await box.fill(t)
      await box.press('Alt+Enter')
      await expect(page.locator('.row-user', { hasText: t })).toBeVisible()
    }
    const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
    const bots = await (await fetch(`${env.url}/api/agents`, { headers: h })).json() as { id: string; name: string }[]
    await fetch(`${env.url}/api/interrupt`, { method: 'POST', headers: h, body: JSON.stringify({ agentId: bots.find((b) => b.name === 'Bot 13')!.id }) })
    await expect(page.getByText(/Stopped before the Bot got to your/)).toHaveCount(1, { timeout: 15_000 })
    for (const t of ['r2 later one', 'r2 later two']) await expect(page.locator('.row-user', { hasText: t }).locator('.steer-chip')).toHaveText('Not sent')
  })

  test('a 61,000-character message collapses behind Show more', async ({ page }) => {
    await page.locator('.rail').waitFor()
    await openBotChat(page, 'Bot 14')
    const box = page.getByRole('textbox', { name: 'Message' })
    await box.fill('big ' + 'lorem ipsum '.repeat(5100))
    await box.press('Enter')
    const row = page.locator('.row-user', { hasText: 'big lorem' })
    await expect(row.getByRole('button', { name: 'Show more' })).toBeVisible({ timeout: 15_000 })
    expect((await row.getByTestId('user-text').innerText()).length).toBeLessThan(2000)
    await row.getByRole('button', { name: 'Show more' }).click()
    await expect(row.getByRole('button', { name: 'Show less' })).toBeVisible()
    expect((await row.getByTestId('user-text').innerText()).length).toBeGreaterThan(60_000)
    await row.getByRole('button', { name: 'Show less' }).click()
    await expect(row.getByRole('button', { name: 'Show more' })).toBeVisible()
  })
})
