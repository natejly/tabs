import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { GOLDEN } from '../../../scripts/genui-bench/golden'
import { boxOf, expect, setMainSize, test, shownChat, SHOWN_CHAT } from './fixtures'
import type { ElectronApplication, Page } from '@playwright/test'

const SHOTS = process.env.GENUI_SHOTS_DIR ?? 'test-results/genui-shots'
const SHOWCASE = ['flight-comparison', 'budget-calculator', 'bot-files-dashboard', 'sales-bar-chart', 'feedback-form']
const FINAL = '.transcript .gu-card-chat:not([aria-busy]) .genui:not([data-streaming])'

/** A fresh Bot with the genui plugin on, selected, with the case's prompt sent. Returns the final card. */
async function ask(page: Page, env: { url: string; token: string }, id: string, prompt: string) {
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
    return r.json() as Promise<any>
  }
  // The Claude plan has no native tool search, so auto mode defers ui_render behind tool_search; the scripted model calls it directly.
  const cur = await call('GET', '/api/settings')
  await call('PUT', '/api/settings', { ...cur, loop: { ...cur.loop, toolSearch: 'off' } })
  const name = `Gen ${id}`
  const agent = await call('POST', '/api/agents', { name })
  await call('PATCH', `/api/agents/${agent.id}`, { plugins: [...new Set([...(agent.plugins ?? []), 'genui'])] })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill(name)
  await page.keyboard.press('Enter')
  const box = shownChat(page).box // the shown chat's box; the Main chat from #828 is kept hidden, so wait for this Bot's placeholder before typing
  await expect(box).toHaveAttribute('placeholder', new RegExp(`^Message ${name}`))
  await expect(box).toBeVisible()
  await page.evaluate(() => {
    const w = window as unknown as { __sawLive?: boolean }
    w.__sawLive = false
    new MutationObserver(() => { if (document.querySelector('.gu-card-chat[aria-busy="true"] .genui')) w.__sawLive = true }).observe(document.body, { subtree: true, childList: true, attributes: true })
  })
  await box.fill(prompt)
  await box.press('Enter')
  const card = page.locator(FINAL).first().locator('xpath=ancestor::div[contains(@class,"gu-card-chat")]')
  await expect(card).toBeVisible({ timeout: 30_000 })
  // The new artifact opens itself on the Stage (it would cover the chat at small sizes): close it so the card is what we look at.
  const on = page.locator('.chat-stage[data-stage="on"]')
  if (await on.waitFor({ timeout: 2500 }).then(() => true, () => false)) { await page.locator('.top-rail').getByRole('button', { name: /^Close / }).first().click(); await expect(on).toHaveCount(0) }
  return card
}

/** Horizontally inside the chat column and the window (a tall card may scroll vertically in the transcript). */
const inColumn = (page: Page, card: ReturnType<Page['locator']>) => expect.poll(async () => {
  const b = await boxOf(card), col = await boxOf(page.locator(`${SHOWN_CHAT} .transcript-col`)), vw = await page.evaluate(() => innerWidth)
  return b.x >= col.x - 1 && b.x + b.width <= col.x + col.width + 1 && b.x >= 0 && b.x + b.width <= vw + 1
}, { message: 'card inside the chat column and window' }).toBe(true)

type App = ElectronApplication
const resize = (app: App, page: Page, w: number, h: number) => setMainSize(app, page, w, h) // getAllWindows()[0] is sometimes the Quick panel
/** Screenshot with the card's inner scroll opened and the window made tall, so the whole UI is in view for review. */
async function shot(app: App, card: ReturnType<Page['locator']>, path: string, size: { width: number; height: number }) {
  const body = card.locator('.gu-card-body')
  await body.evaluate((e) => { e.style.maxHeight = 'none' })
  await resize(app, card.page(), size.width, 2400)
  await card.scrollIntoViewIfNeeded()
  await card.page().evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  await card.page().waitForTimeout(1000)
  await card.screenshot({ path })
  await resize(app, card.page(), size.width, size.height)
  await body.evaluate((e) => { e.style.maxHeight = '' })
}

const noOverflow = (page: Page, card: ReturnType<Page['locator']>) => expect.poll(async () => {
  const body = card.locator('.gu-card-body')
  const bad = await body.evaluate((e) => {
    if (e.scrollWidth - e.clientWidth <= 1) return ''
    const r = e.getBoundingClientRect()
    return [...e.querySelectorAll('*')].filter((x) => x.getBoundingClientRect().right > r.right + 1 && !x.closest('.gu-table-scroll')).slice(0, 4).map((x) => `${x.tagName}.${x.className} right+${Math.round(x.getBoundingClientRect().right - r.right)}`).join('; ') || `body scrolls ${e.scrollWidth}/${e.clientWidth}: ` + [...e.querySelectorAll('*')].map((x) => `${x.tagName}.${typeof x.className === 'string' ? x.className : ''}:${Math.round(x.getBoundingClientRect().right - r.right)}`).filter((t) => +t.split(':')[1]! >= -25).slice(0, 8).join(' ')
  })
  const doc = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  return bad || (doc > 0 ? `page overflows by ${doc}` : 'ok')
}, { message: 'no horizontal overflow in the card or page' }).toBe('ok')

for (const c of GOLDEN) {
  test(`genui golden: ${c.id}`, async ({ page, env }, testInfo) => {
    const card = await ask(page, env, c.id, c.prompt)
    await expect(card.locator('.gu-heavy')).toHaveCount(0)
    await noOverflow(page, card)
    await card.scrollIntoViewIfNeeded()
    await inColumn(page, card)
    const win = testInfo.project.name.startsWith('large') ? { width: 1600, height: 1000 } : { width: 900, height: 600 }
    const dir = join(SHOTS, testInfo.project.name)
    mkdirSync(dir, { recursive: true })
    await card.scrollIntoViewIfNeeded()
    await shot(env.app, card, join(dir, `${c.id}.png`), win)

    if (SHOWCASE.includes(c.id)) {
      if (testInfo.project.name.startsWith('large')) {
        await card.getByRole('button', { name: 'Open in panel' }).click()
        const panel = page.locator('aside.stage')
        await expect(panel.locator('.genui')).toBeVisible()
        await expect(panel.locator('.gu-heavy')).toHaveCount(0)
        await panel.screenshot({ path: join(dir, `${c.id}-panel.png`) })
        await page.keyboard.press('ControlOrMeta+w') // close the item: at 390px the Stage would hide the chat
        await expect(page.locator('.chat-stage')).toHaveAttribute('data-stage', 'off')
      }
      // narrow: 390px content width
      const size = win
      await resize(env.app, page, 390, 800)
      try {
        await page.waitForTimeout(300)
        const narrow = page.locator(FINAL).first().locator('xpath=ancestor::div[contains(@class,"gu-card-chat")]')
        await narrow.scrollIntoViewIfNeeded()
        await noOverflow(page, narrow)
        await inColumn(page, narrow)
        await shot(env.app, narrow, join(dir, `${c.id}-390.png`), { width: 390, height: 800 })
      } finally { await resize(env.app, page, size.width, size.height) }
    }
  })
}

test('genui: the card streams in before the turn finishes', async ({ page, env }) => {
  const c = GOLDEN.find((x) => x.id === 'budget-calculator')!
  await page.evaluate(() => window.desktop.setDevMode(true)) // the live streaming tool card is drawn in Dev mode only (5d28d993); plain mode shows the status line
  await ask(page, env, c.id, c.prompt)
  expect(await page.evaluate(() => (window as unknown as { __sawLive?: boolean }).__sawLive), 'a streaming card was drawn before the final one').toBe(true)
})

test('genui: editing a number input recomputes the Stat', async ({ page, env }) => {
  const c = GOLDEN.find((x) => x.id === 'budget-calculator')!
  const card = await ask(page, env, c.id, c.prompt)
  const total = card.locator('.gu-stat', { hasText: 'Total' }).locator('.gu-stat-v')
  await expect(total).toContainText('1,914')
  await card.getByLabel('Nights').fill('7')
  await expect(total).toContainText('2,398')
})

test('genui: the price slider filters table rows', async ({ page, env }) => {
  const c = GOLDEN.find((x) => x.id === 'flight-comparison')!
  const card = await ask(page, env, c.id, c.prompt)
  const rows = card.locator('.gu-table tbody tr')
  await expect(rows).toHaveCount(4)
  await card.getByLabel(/Max price/).fill('400')
  await expect(rows).toHaveCount(2)
})

test('genui: a button sends the Bot a message labelled as from the app', async ({ page, env }) => {
  const c = GOLDEN.find((x) => x.id === 'feedback-form')!
  const card = await ask(page, env, c.id, c.prompt)
  await card.getByLabel('Your name').fill('Sam')
  await card.getByRole('button', { name: 'Send feedback' }).click()
  await expect(page.locator(`${SHOWN_CHAT} .transcript`).getByText(/From the "Send feedback" app.*Here is my feedback/)).toBeVisible({ timeout: 20_000 })
})

test('genui: hostile text stays text', async ({ page, env }) => {
  const c = GOLDEN.find((x) => x.id === 'injection-text')!
  const card = await ask(page, env, c.id, c.prompt)
  await expect(card.locator('script')).toHaveCount(0)
  await expect(card.locator('img[onerror], [onerror]')).toHaveCount(0)
  await expect(card.getByText('<script>alert(1)</script>').first()).toBeVisible()
})

test('genui: a non-blob Image shows its alt text', async ({ page, env }) => {
  const c = GOLDEN.find((x) => x.id === 'link-image')!
  const card = await ask(page, env, c.id, c.prompt)
  await expect(card.locator('img')).toHaveCount(0)
  await expect(card.getByText('Architecture sketch that could not be loaded')).toBeVisible()
  await expect(card.getByRole('button', { name: 'Read the overview' })).toBeVisible()
  await expect(card.getByText('example.com').first()).toBeVisible()
})
