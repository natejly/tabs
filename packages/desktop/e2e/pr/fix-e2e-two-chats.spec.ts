// Keep-alive leaves earlier Bots' chats mounted but hidden. These specs pin what that hidden chat must not do:
// answer the window-level approve key, flash on message navigation, leave a popup painted, or refetch on another Bot's approval.
import { readFileSync, writeFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, test, shownChat } from '../fixtures'

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  return r.json().catch(() => ({})) as Promise<any>
}
const selectBot = async (page: Page, id: string) => { await page.locator(`.rail-bot[data-id="${id}"]`).click(); await page.waitForTimeout(300) }
const toBody = async (page: Page) => { await page.locator('body').click({ position: { x: 5, y: 5 } }); await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()) }
const botNamed = async (env: { url: string; token: string }, name: string) => ((await call(env, 'GET', '/api/agents')) as { id: string; name: string }[]).find((b) => b.name === name)!

/** Make the next "pb write" message raise an approval card, and restore everything afterwards. */
async function withApprovals(env: { url: string; token: string; fakeScript: string }, run: () => Promise<void>) {
  const saved = await call(env, 'GET', '/api/settings')
  const before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ pb: { match: 'pb write', tool: 'box_write_file', input: { path: 'pb.txt', content: 'hello' } }, ...JSON.parse(before) }, null, 2))
  try {
    await call(env, 'PUT', '/api/settings', { ...saved, autonomyOverride: true, assistant: { ...saved.assistant, decide: false }, approvalModes: Object.fromEntries(Object.keys(saved.approvalModes).map((k) => [k, 'needs-approval'])) })
    await run()
  } finally {
    await call(env, 'POST', '/api/approvals/deny-all').catch(() => {})
    await call(env, 'PUT', '/api/settings', saved).catch(() => {})
    writeFileSync(env.fakeScript, before)
  }
}
const askApproval = async (page: Page, env: { url: string; token: string }, id: string) => {
  await selectBot(page, id)
  const box = shownChat(page).box
  await box.fill('pb write'); await box.press('Enter')
  await expect(shownChat(page).in('.approval.pending')).toBeVisible({ timeout: 30_000 })
}
const pendingCount = async (env: { url: string; token: string }) => ((await call(env, 'GET', '/api/approvals')) as unknown[]).length

test('the approve key answers only a card the owner can see', async ({ page, env }) => {
  test.setTimeout(180_000)
  const other = await botNamed(env, 'Bot 01')
  await withApprovals(env, async () => {
    await askApproval(page, env, env.throwaway)
    await selectBot(page, other.id)
    await expect(shownChat(page).box).toHaveAttribute('placeholder', /^Message Bot 01/)
    await expect(page.locator('.approval.pending')).toHaveCount(1) // kept in the hidden chat
    await expect(shownChat(page).in('.approval.pending')).toHaveCount(0)
    await toBody(page)
    await page.keyboard.press(`${MOD}+Enter`)
    await page.waitForTimeout(1500)
    expect(await pendingCount(env), 'the hidden chat approved a card the owner cannot see').toBe(1)
    // Settings in front: the whole chat view is hidden.
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.waitForTimeout(600)
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press(`${MOD}+Enter`)
    await page.waitForTimeout(1500)
    expect(await pendingCount(env), 'Settings in front approved a hidden card').toBe(1)
    await page.keyboard.press('Escape') // Settings is a modal route: close it before clicking the rail
    await expect(page.locator('.settings-scrim')).toHaveCount(0)
    // The same key still approves once that chat is shown.
    await selectBot(page, env.throwaway)
    await expect(shownChat(page).in('.approval.pending')).toBeVisible()
    await toBody(page)
    await page.keyboard.press(`${MOD}+Enter`)
    await expect.poll(() => pendingCount(env), { timeout: 15_000 }).toBe(0)
  })
})

test('message navigation moves the shown chat, not a kept-alive hidden one', async ({ page, env }) => {
  test.setTimeout(180_000)
  const other = await botNamed(env, 'Bot 02')
  await selectBot(page, env.throwaway)
  await shownChat(page).box.fill('nav one'); await shownChat(page).box.press('Enter')
  await expect(shownChat(page).in('.assistant').last()).toBeVisible({ timeout: 30_000 })
  await selectBot(page, other.id)
  await shownChat(page).box.fill('nav two'); await shownChat(page).box.press('Enter')
  await expect(shownChat(page).in('.assistant').last()).toBeVisible({ timeout: 30_000 })
  await page.waitForTimeout(1500)
  await shownChat(page).box.focus()
  await page.keyboard.press('Alt+ArrowUp')
  await expect(shownChat(page).in('.msg-flash')).toHaveCount(1)
  expect(await page.evaluate(() => [...document.querySelectorAll('.msg-flash')].filter((el) => el.closest('[hidden]')).length), 'a message flashed in the hidden chat').toBe(0)
})

test('a slash popup does not outlive its chat being hidden', async ({ page, env }) => {
  test.setTimeout(120_000)
  const other = await botNamed(env, 'Bot 02')
  await selectBot(page, env.throwaway)
  await selectBot(page, other.id)
  await shownChat(page).box.fill('/')
  await expect(page.locator('.slash-list')).toBeVisible()
  // A notification click sends the app to another Bot without a pointer press.
  await env.app.evaluate(({ BrowserWindow }, id) => { const w = BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!; w.webContents.send('desktop:navigate', `chat:${id}`) }, env.throwaway)
  await expect(shownChat(page).box).toHaveAttribute('placeholder', /^Message Throwaway/)
  await expect(page.locator('.slash-list')).toHaveCount(0)
})

test('resolving a card refetches only its own Bot\'s transcript', async ({ page, env }) => {
  test.setTimeout(180_000)
  test.info().annotations.push({ type: 'allow-console-error', description: 'status of 404' }) // the stubbed "already handled" answer below
  const other = await botNamed(env, 'Bot 01')
  await withApprovals(env, async () => {
    await selectBot(page, env.throwaway) // kept alive, hidden once Bot 01 is shown
    await askApproval(page, env, other.id)
    const seen: string[] = []
    page.on('request', (r) => { if (/\/api\/agents\/[^/]+\/transcript/.test(r.url())) seen.push(r.url()) })
    await page.route(/\/api\/approvals\/[^/]+\/resolve/, (r) => r.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"gone"}' })) // "already handled": the card asks its chat to refresh
    await shownChat(page).in('.approval.pending').getByRole('button', { name: /^Approve/ }).first().click()
    await expect.poll(() => seen.filter((u) => u.includes(`/agents/${other.id}/`)).length).toBeGreaterThan(0)
    await page.waitForTimeout(1000)
    expect(seen.filter((u) => u.includes(`/agents/${env.throwaway}/`)), 'the hidden chat refetched for another Bot\'s card').toEqual([])
  })
})
