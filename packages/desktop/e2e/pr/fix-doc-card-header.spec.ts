import { expect, test, shownChat, SHOWN_CHAT } from '../fixtures'
import type { Page } from '@playwright/test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

// The chat file card: header on one line (version/time + one primary action + menu) and a real preview for .ts and .md.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/doc-card'
mkdirSync(SHOTS, { recursive: true })
let before = ''
test.beforeEach(async ({ env }) => { before = readFileSync(env.fakeScript, 'utf8') })
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

type Env = { url: string; token: string; fakeScript: string }
const call = async (env: Env, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
const say = async (page: Page, text: string) => {
  await page.getByText('You were just created').first().waitFor({ timeout: 4000 }).catch(() => {}) // a new Bot starts its setup run; a message typed during it is lost
  await expect(page.locator(`${SHOWN_CHAT} .composer`).getByRole('button', { name: /stop/i })).toHaveCount(0, { timeout: 20_000 })
  const box = shownChat(page).box; await box.fill(text); await box.press('Enter') }
const approveIfAsked = async (page: Page) => {
  const ok = page.getByRole('button', { name: /^Approve/ }).first()
  if (await ok.waitFor({ timeout: 3000 }).then(() => true, () => false)) await ok.click()
}

test('doc card: one-line header, excerpt preview for .ts and .md', async ({ page, env, boot }, testInfo) => {
  const bot = await call(env, 'POST', '/api/agents', { name: 'Card Bot' })
  writeFileSync(env.fakeScript, JSON.stringify({
    'dc-ts': { match: 'dc make ts', tool: 'file_create', input: { path: 'card.ts', text: 'export const answer = 42\nexport function hi() { return "hi" }\n' } },
    'dc-md': { match: 'dc make md', tool: 'file_create', input: { path: 'card.md', text: '# Card plan\n\nFirst we ship the thing.\n' } },
    'dc-ts2': { match: 'dc edit ts', tool: 'file_edit', input: { path: 'card.ts', baseVersion: 1, ops: [{ op: 'str_replace', old: '42', new: '43' }] } },
    'dc-md2': { match: 'dc edit md', tool: 'file_edit', input: { path: 'card.md', baseVersion: 1, ops: [{ op: 'str_replace', old: 'ship', new: 'test' }] } },
    ...JSON.parse(before),
  }, null, 2))
  await boot()
  await page.locator(`.rail-bot[data-id="${bot.id}"]`).click()
  const cards = page.locator(`${SHOWN_CHAT} .transcript .doc-card`)
  const hints = page.locator(`${SHOWN_CHAT} .transcript .doc-card .hint`)
  const steps: [string, number, string][] = [['dc make ts', 1, 'v1'], ['dc make md', 2, 'v1'], ['dc edit ts', 2, 'v2'], ['dc edit md', 2, 'v2']]
  for (const [p, count, v] of steps) {
    await say(page, p); await approveIfAsked(page)
    await expect(cards).toHaveCount(count, { timeout: 30_000 })
    await expect(hints.filter({ hasText: v }).last()).toBeAttached({ timeout: 30_000 })
  }
  for (const [name, text] of [['card.ts', 'answer'], ['card.md', 'Card plan']] as const) {
    const card = page.locator(`${SHOWN_CHAT} .transcript .doc-card:not(.gone)`, { hasText: name }).last()
    await card.scrollIntoViewIfNeeded()
    await card.hover()
    const bar = card.locator('.doc-card-actions')
    await expect(bar).toBeVisible()
    await expect(bar).toContainText(/v\d · now/)
    expect(await bar.locator('.hint').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true) // label never ellipsizes
    expect(await card.locator('.doc-excerpt code').evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(11)
    // single line: every child shares one row and the bar is no taller than a button row
    const rows = await bar.evaluate((el) => new Set([...el.children].map((c) => c.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0).map((r) => Math.round((r.top + r.height / 2) / 3))).size)
    expect(rows).toBe(1)
    expect((await bar.boundingBox())!.height).toBeLessThan(44)
    expect(await bar.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
    const pic = card.locator('.file-thumb')
    await expect(pic).toBeVisible()
    await expect(pic).toContainText(text)
    expect(await pic.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe('rgb(255, 255, 255)')
    await page.waitForTimeout(300)
    await card.screenshot({ path: `${SHOTS}/${testInfo.project.name}-${name}.png` })
  }
  await page.screenshot({ path: `${SHOTS}/${testInfo.project.name}-full.png` })
})
