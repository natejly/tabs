import { readFileSync, writeFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { boxOf, expect, test, type Box } from '../fixtures'

type Env = { url: string; token: string; fakeScript: string }
const call = (env: Env, method: string, path: string, body?: unknown) =>
  fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }).then(async (r) => {
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
    return r.json() as Promise<any>
  })
const composer = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const openBot = async (page: Page, name: string) => {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill(name)
  await page.keyboard.press('Enter')
  await expect(composer(page)).toBeVisible()
}
const hit = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
const badge = (page: Page) => page.locator('.rail-bell .rail-badge, .rail-inbox .rail-badge')
const HINT = 'Replying will skip the pending card'

test.describe('C5 hint never moves the composer; S3 Settings dots are gone', () => {
  let saved: any
  let restore: (() => void) | undefined
  test.beforeEach(async ({ env }) => {
    const before = readFileSync(env.fakeScript, 'utf8')
    writeFileSync(env.fakeScript, JSON.stringify({
      u5: { match: 'u5 write', tool: 'box_write_file', input: { path: 'u5.txt', content: 'hello' } },
      ...JSON.parse(before),
    }, null, 2))
    restore = () => writeFileSync(env.fakeScript, before)
  })
  test.afterEach(async ({ env }) => {
    restore?.()
    await call(env, 'POST', '/api/approvals/deny-all').catch(() => {})
    if (saved) await call(env, 'PUT', '/api/settings', { ...(await call(env, 'GET', '/api/settings')), ...saved })
    saved = undefined
  })
  const askEverything = async (env: Env) => {
    const s = await call(env, 'GET', '/api/settings')
    saved = { approvalModes: s.approvalModes, assistant: s.assistant, autonomyOverride: s.autonomyOverride }
    await call(env, 'PUT', '/api/settings', { ...s, autonomyOverride: true, assistant: { ...s.assistant, decide: false }, approvalModes: Object.fromEntries(Object.keys(s.approvalModes).map((k) => [k, 'needs-approval'])) })
  }
  const compTop = async (page: Page) => (await boxOf(page.locator('.composer'))).y
  /** Opens the Bot, measures the empty composer, sends the trigger and waits for the card. */
  const pendingCard = async (page: Page, env: Env, bot: string) => {
    await askEverything(env)
    await openBot(page, bot)
    const top0 = await compTop(page), h0 = (await boxOf(page.locator('.composer'))).height
    await composer(page).fill('u5 write')
    await composer(page).press('Enter')
    const card = page.locator('.approval.pending')
    await expect(card).toBeVisible({ timeout: 20_000 })
    await expect(composer(page)).toHaveValue('')
    expect((await boxOf(page.locator('.composer'))).height, 'empty composer keeps its height after the send').toBe(h0)
    return { card, top0 }
  }

  test('hint above the composer, only with a draft, opaque, composer never moves; card stays clear; Inbox badge intact', async ({ page, env }) => {
    const { card, top0 } = await pendingCard(page, env, 'Bot 20')
    const hint = page.locator('.slash-hint').filter({ hasText: HINT })
    expect(await compTop(page) - top0, 'card shown, empty draft').toBe(0)
    await expect(hint).toHaveCount(0)
    expect(await badge(page).count(), 'Inbox badge shows').toBeGreaterThan(0)
    expect(Number(await badge(page).first().innerText())).toBeGreaterThan(0)

    await composer(page).pressSequentially('hello')
    await expect(hint).toBeVisible()
    await expect(hint).toHaveAttribute('role', 'status')
    expect(await compTop(page) - top0, 'hint shown').toBe(0)
    const hb = await boxOf(hint)
    expect(hb.y + hb.height, 'hint sits above the composer').toBeLessThanOrEqual(top0)
    expect(hit(await boxOf(card.getByRole('button', { name: /^Approve/ })), hb), 'hint over Approve').toBe(false)
    expect(hit(await boxOf(card.locator('.approval-hint').first()), hb), 'hint over the card hint').toBe(false)
    const bg = await hint.evaluate((el) => getComputedStyle(el).backgroundColor)
    const alpha = bg.startsWith('rgba') ? Number(bg.replace(/.*,\s*([\d.]+)\)$/, '$1')) : 1
    expect(alpha, `background ${bg} is opaque`).toBe(1)

    await composer(page).fill('')
    await expect(hint).toHaveCount(0)
    expect(await compTop(page) - top0, 'hint cleared').toBe(0)

    await card.getByRole('button', { name: /^Deny/ }).first().click()
    await expect(card).toHaveCount(0)
    expect(await compTop(page) - top0, 'card resolved').toBe(0)
  })

  test('no stale waiting dots on Settings or Activity; Activity has no Approve', async ({ page, env }) => {
    await pendingCard(page, env, 'Bot 21')
    await expect(page.locator('.rail-dot:not(.needs-you)')).toHaveCount(0)
    await expect(page.locator('[aria-label*="waiting for approval"]:not(.rail-badge)')).toHaveCount(0)
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Settings', exact: true }).locator('.rail-dot')).toHaveCount(0)
    await page.getByRole('tab', { name: 'Activity' }).click()
    await expect(page.locator('.set-dot')).toHaveCount(0)
    await expect(page.getByRole('tab', { name: 'Activity' }).locator('.rail-dot')).toHaveCount(0)
    await expect(page.getByRole('button', { name: /^Approve/ })).toHaveCount(0)
  })
})
