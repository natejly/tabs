import { expect, test, openBotChat, SHOWN_CHAT } from '../fixtures'
import type { Page } from '@playwright/test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const BOT = 'Bot 12'
const SHOTS = '/tmp/bh-u7-shots'
const DAYS = Array.from({ length: 6 }, (_, i) => `Day ${i + 1}`).join('\n')
const TALL = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join('\n')

async function say(page: Page, text: string, bot?: string) {
  if (bot) await openBotChat(page, bot)
  await expect(page.locator(`${SHOWN_CHAT} .composer`)).toBeVisible()
  const box = page.getByRole('textbox', { name: 'Message' })
  await box.fill(text); await box.press('Enter')
  // Enter is ignored while the previous reply is still streaming; keep pressing until the composer empties.
  await expect(async () => { if ((await box.textContent())?.includes(text)) { await box.press('Enter'); throw new Error('not sent') } }).toPass({ timeout: 20_000 })
}

type Env = Parameters<Parameters<typeof test>[2]>[0]['env']
/** Runs `fn` with `script` added to the fake model and every tool forced to ask; restores both. */
async function withCards(env: Env, script: Record<string, unknown>, fn: (call: (m: string, p: string, b?: unknown) => Promise<any>) => Promise<void>) {
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status}`)
    return r.json() as Promise<any>
  }
  const before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ ...script, ...JSON.parse(before) }, null, 2))
  const s = await call('GET', '/api/settings')
  try {
    await call('PUT', '/api/settings', { ...s, autonomyOverride: true, assistant: { ...s.assistant, decide: false }, approvalModes: Object.fromEntries(Object.keys(s.approvalModes).map((k) => [k, 'needs-approval'])) })
    await fn(call)
  } finally {
    writeFileSync(env.fakeScript, before)
    await call('PUT', '/api/settings', { ...(await call('GET', '/api/settings')), approvalModes: s.approvalModes, assistant: s.assistant, autonomyOverride: s.autonomyOverride })
  }
}

const write = (key: string, content: string) => ({ [key]: { match: key, tool: 'box_write_file', input: { path: `${key.replace(/\W/g, '')}.txt`, content } } })
const resize = (env: Env, w: number, h: number) => env.app.evaluate(({ BrowserWindow }, [cw, ch]) => { BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!.setContentSize(cw!, ch!) }, [w, h])
const deny = (page: Page) => page.locator(`${SHOWN_CHAT} .approval.pending`).getByRole('button', { name: /^Not now/ }).click()

/** Open the pending card's Details until `field` shows (a just-denied card can still match for a moment). */
const openDetails = (page: import('@playwright/test').Page, field: import('@playwright/test').Locator) => expect(async () => {
  if (!(await field.isVisible())) await page.locator(`${SHOWN_CHAT} .approval.pending .approval-details:not(.open) > .approval-details-toggle`).first().click({ timeout: 1000 })
  await expect(field).toBeVisible({ timeout: 1000 })
}).toPass({ timeout: 30_000 })

test('write card: Content keeps its line breaks, clamps, and Show more reveals the rest', async ({ page, env }) => {
  mkdirSync(SHOTS, { recursive: true })
  await withCards(env, { ...write('u7 two', 'Day 1\nDay 2'), ...write('u7 six', DAYS) }, async () => {
    await say(page, 'u7 two', BOT)
    const val = page.locator(`${SHOWN_CHAT} .approval.pending .pres-field`, { hasText: 'Content' }).locator('.pres-value')
    await openDetails(page, val) // the fields sit behind the card's one Details disclosure
    expect(await val.evaluate((e) => (e as HTMLElement).innerText)).toContain('Day 1\nDay 2')
    expect(await val.evaluate((e) => getComputedStyle(e).whiteSpace)).toBe('pre-wrap')
    const lineH = await val.evaluate((e) => parseFloat(getComputedStyle(e).lineHeight))
    expect((await val.boundingBox())!.height).toBeGreaterThan(lineH * 1.5)
    await deny(page)
    await say(page, 'u7 six')
    const six = page.locator(`${SHOWN_CHAT} .approval.pending .pres-field`, { hasText: 'Day 6' }).locator('.pres-value') // not the just-denied card's field
    await openDetails(page, six)
    await expect(six).toHaveClass(/clamp/)
    const lh = await six.evaluate((e) => parseFloat(getComputedStyle(e).lineHeight))
    const clamped = (await six.boundingBox())!.height
    expect(clamped).toBeLessThan(lh * 4.5) // 6 lines of text, 3 shown
    await page.screenshot({ path: `${SHOTS}/write-card.png` })
    // The button box is full width; measure where its text starts, which must sit under the value, not mid-card.
    const edges = await page.evaluate(() => {
      const f = document.querySelector('.cs-chat .chat:not([hidden] *) .approval.pending .pres-field:has(.pres-more)')!
      const r = document.createRange(); r.selectNodeContents(f.querySelector('.pres-more')!)
      return { text: r.getBoundingClientRect().left, value: f.querySelector('.pres-value')!.getBoundingClientRect().left }
    })
    expect(Math.abs(edges.text - edges.value), `Show more text left ${edges.text} vs value left ${edges.value}`).toBeLessThanOrEqual(4)
    await page.locator(`${SHOWN_CHAT} .approval.pending .pres-more`).click()
    await expect(six).not.toHaveClass(/clamp/)
    expect((await six.boundingBox())!.height).toBeGreaterThan(lh * 5.5)
    expect(await six.evaluate((e) => (e as HTMLElement).innerText)).toBe(DAYS)
    await deny(page)
  })
})

async function pendingTall(page: Page, fillers: number) {
  for (let i = 0; i < fillers; i++) {
    await say(page, `u7 filler ${i}`, i === 0 ? BOT : undefined)
    await expect(page.getByText(new RegExp(`Mock reply: .*u7 filler ${i}`)).first()).toBeVisible({ timeout: 30_000 })
  }
  await say(page, 'u7 tall')
  await expect(page.locator(`${SHOWN_CHAT} .approval.pending`)).toBeVisible({ timeout: 30_000 })
}
const approveClear = async (page: Page) => {
  const ap = await page.locator(`${SHOWN_CHAT} .approval.pending`).getByRole('button', { name: /^Approve/ }).first().boundingBox()
  const co = await page.locator(`${SHOWN_CHAT} .composer`).boundingBox()
  const vp = await page.evaluate(() => innerHeight)
  expect(ap, 'Approve exists').not.toBeNull()
  expect(ap!.y + ap!.height, 'Approve bottom above the composer top').toBeLessThanOrEqual(co!.y + 1)
  expect(ap!.y).toBeGreaterThanOrEqual(0)
  expect(ap!.y + ap!.height).toBeLessThanOrEqual(vp)
}

test('shrinking the window keeps Approve clear of the composer, in one step or several', async ({ page, env }) => {
  mkdirSync(SHOTS, { recursive: true })
  await withCards(env, write('u7 tall', TALL), async () => {
    const orig = await page.evaluate(() => [innerWidth, innerHeight] as const)
    try {
      await resize(env, 1300, 900)
      await pendingTall(page, 4)
      await approveClear(page)
      await resize(env, 1100, 750)
      await expect.poll(async () => { try { await approveClear(page); return true } catch { return false } }, { timeout: 5000 }).toBe(true)
      await resize(env, 900, 600)
      await expect.poll(async () => { try { await approveClear(page); return true } catch { return false } }, { timeout: 5000 }).toBe(true)
      await page.screenshot({ path: `${SHOTS}/shrunk.png` })
      await deny(page)
    } finally { await resize(env, orig[0], orig[1]) }
  })
})

test('a reader who scrolled away is not pulled back to the card by a shrink', async ({ page, env }) => {
  await withCards(env, write('u7 tall', TALL), async () => {
    const orig = await page.evaluate(() => [innerWidth, innerHeight] as const)
    try {
      await resize(env, 1300, 900)
      await pendingTall(page, 4)
      const sc = page.locator(`${SHOWN_CHAT} .transcript`)
      await sc.evaluate((e) => { e.scrollTop = 0 })
      await expect.poll(() => sc.evaluate((e) => e.scrollTop)).toBe(0)
      await resize(env, 900, 600)
      await page.waitForTimeout(600)
      expect(await sc.evaluate((e) => e.scrollTop)).toBe(0)
      await deny(page)
    } finally { await resize(env, orig[0], orig[1]) }
  })
})

test('delegate card says helper everywhere', async ({ page, env }) => {
  const script = { u7d: { match: 'u7 delegate', tool: 'spawn_subagent', input: { title: 'Plan the trip', instructions: 'Find three options.' } } }
  await withCards(env, script, async () => {
    await say(page, 'u7 delegate', BOT)
    const card = page.locator(`${SHOWN_CHAT} .approval.pending`)
    await expect(card).toBeVisible({ timeout: 30_000 })
    await expect(card.locator('.approval-title')).toHaveText('Hand a job to a helper?')
    expect(await card.innerText()).not.toMatch(/subagent/i)
    await card.locator('.approval-more summary').click() // the grant sentence lives in the More menu (#1178)
    await expect(card.locator('.menu-hint', { hasText: 'starting helpers' })).toBeVisible()
    await deny(page)
  })
})

test('shell card names the Bot, and deny reads Denied', async ({ page, env }) => {
  const script = { u7s: { match: 'u7 shell', tool: 'box_shell', input: { command: 'ls' } } }
  await withCards(env, script, async () => {
    await say(page, 'u7 shell', BOT)
    const card = page.locator(`${SHOWN_CHAT} .approval.pending`)
    await expect(card.locator('.approval-title')).toHaveText(`Run a command on ${BOT}'s computer?`, { timeout: 30_000 })
    await deny(page)
    await expect(page.locator(`${SHOWN_CHAT} .approval.pending`)).toHaveCount(0) // answered: the card leaves the chat
  })
})
