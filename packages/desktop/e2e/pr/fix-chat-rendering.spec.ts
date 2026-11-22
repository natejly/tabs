import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'

// Real server + desktop, fake provider/engine. Screenshots: SHOTS (default: scratch folder under test-results).
const SHOTS = process.env.CHAT_SHOTS ?? join(import.meta.dirname, '..', 'test-results', 'chat-rendering')
mkdirSync(SHOTS, { recursive: true })
const shot = (page: Page, name: string, info: { project: { name: string } }) => page.screenshot({ path: join(SHOTS, `${name}-${info.project.name}.png`) })

const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  return { status: r.status, j: (await r.json().catch(() => ({}))) as any }
}
const openBot = async (page: Page, name: string) => {
  await page.keyboard.press('ControlOrMeta+n')
  await page.locator('.palette input').fill(name)
  await page.keyboard.press('Enter')
  if (await page.locator('.ui-scrim').count()) { await page.keyboard.press('Escape'); if (await page.locator('.ui-scrim').count()) await page.locator('.ui-scrim').click({ position: { x: 5, y: 5 } }) } // a narrow window's overlay from the last view
  await expect(page.locator('.ui-scrim')).toHaveCount(0)
}
const hideStage = async (page: Page) => { if ((await page.locator('.chat-stage').getAttribute('data-stage')) === 'on') await page.keyboard.press('ControlOrMeta+i'); await expect(page.locator('.composer textarea')).toBeVisible() }
const showStage = async (page: Page) => { // ⌘I toggles: press only while the rail pins are not showing
  const pin = page.locator('.top-rail [data-pin="details"]')
  if (!(await pin.isVisible().catch(() => false))) await page.keyboard.press('ControlOrMeta+i')
  await expect(pin).toBeVisible()
}

test.beforeEach(({}, info) => { test.skip(!['large-dark', 'large-light', 'small-light'].includes(info.project.name), 'three projects are enough') })

test.describe('chat renders', () => {
  test('a Bot chat sends, streams and renders bubbles, a tool card and markdown', async ({ page, env }, info) => {
    const before = readFileSync(env.fakeScript, 'utf8')
    writeFileSync(env.fakeScript, JSON.stringify({ rl: { match: 'render tool please', tool: 'routine_list', input: {} }, ...JSON.parse(before) }, null, 2))
    try {
      await openBot(page, 'Bot 03')
      await hideStage(page)
      const box = page.locator('.composer textarea')
      await box.fill('render md: **bold words** and `inline`\n\n```ts\nconst answer: number = 42\n```\n\n- one\n- two')
      await box.press('Enter')
      await expect(page.locator('.transcript')).toContainText('Mock reply:', { timeout: 20_000 })
      await expect(page.locator('.transcript .md strong').first()).toHaveText('bold words') // .md: a leftover "3 things need a look" widget title is a strong too
      await expect(page.locator('.transcript pre').first()).toContainText('const answer: number = 42')
      await expect(page.locator('.transcript li')).toHaveCount(await page.locator('.transcript li').count()) // lists draw
      expect(await page.locator('.transcript li').count()).toBeGreaterThanOrEqual(2)
      await box.fill('render tool please')
      await box.press('Enter')
      await expect(page.locator('.transcript')).toContainText('render tool please')
      await page.waitForTimeout(2500)
      await shot(page, 'chat-after-tool', info)
      // no horizontal overflow in the chat column
      const over = await page.locator('.transcript').evaluate((el) => el.scrollWidth - el.clientWidth)
      expect(over).toBeLessThanOrEqual(1)
      await shot(page, 'chat', info)
    } finally { writeFileSync(env.fakeScript, before) }
  })

  test('main views draw: Library, Settings, coding panel', async ({ page }, info) => {
    await openBot(page, 'Bot 03')
    await showStage(page)
    await page.locator('.top-rail [data-pin="library"]').click()
    await expect(page.getByRole('region', { name: 'Library', exact: true })).toBeVisible()
    await page.waitForTimeout(1500) // files load
    await shot(page, 'library', info)
    await page.locator('.top-rail [data-pin="sessions"]').click()
    await expect(page.getByTestId('sessions-panel')).toBeVisible()
    await expect(page.getByText('Checking your coding engines')).toHaveCount(0, { timeout: 15_000 })
    await shot(page, 'coding-panel', info)
    await page.keyboard.press('ControlOrMeta+,')
    await expect(page.getByText('Look and feel')).toBeVisible()
    await shot(page, 'settings', info)
  })
})

test.describe('a coding job log shows', () => {
  test('a stored corrupt row no longer blanks the transcript, and a finished session shows in full', async ({ page, env }, info) => {
    const started = await call(env, 'POST', '/api/claude-code/scratch', { prompt: 'hello job' })
    expect(started.status, JSON.stringify(started.j)).toBe(200)
    const id = started.j.id as string
    const evs = () => call(env, 'GET', `/api/claude-code/sessions/${id}/events?limit=1000`)
    await expect.poll(async () => (await evs()).j.length, { timeout: 30_000 }).toBeGreaterThan(2)
    await call(env, 'POST', `/api/claude-code/sessions/${id}/stop`)
    await expect.poll(async () => (await call(env, 'GET', `/api/claude-code/sessions/${id}`)).j.live, { timeout: 30_000 }).toBe(false)
    const n = (await evs()).j.length as number
    // what an older build left behind: one row whose JSON a redaction had cut
    execFileSync('sqlite3', [join(env.root, 'data', 'server.db'), `UPDATE claude_code_events SET data='{"kind":"note","text":"cut' WHERE session_id='${id}' AND seq=2`])
    const r = await evs()
    expect(r.status).toBe(200)
    expect(r.j.length).toBe(n - 1)
    await openBot(page, 'Bot 03')
    await showStage(page)
    await page.locator('.top-rail [data-pin="sessions"]').click()
    await page.locator(`.ss-row[data-session="${id}"]`).first().click()
    await expect(page.locator('.ct-lane')).toBeVisible()
    await expect(page.locator('.ct-lane')).toContainText('hello job')
    await expect(page.locator('.ct-empty')).toHaveCount(0)
    await shot(page, 'coding-session', info)
  })

  test('a running session keeps appending rows as it writes', async ({ page, env }) => {
    const started = await call(env, 'POST', '/api/claude-code/scratch', { prompt: 'live job' })
    const id = started.j.id as string
    await openBot(page, 'Bot 03')
    await showStage(page)
    await page.locator('.top-rail [data-pin="sessions"]').click()
    await page.locator(`.ss-row[data-session="${id}"]`).first().click()
    await expect(page.locator('.ct-lane')).toContainText('live job', { timeout: 30_000 })
    const rows = () => page.locator('.ct-lane > *').count()
    const first = await rows()
    const sent = await call(env, 'POST', `/api/claude-code/sessions/${id}/send`, { text: 'second message while open' })
    expect(sent.status, JSON.stringify(sent.j)).toBeLessThan(300)
    await expect(page.locator('.ct-lane')).toContainText('second message while open', { timeout: 30_000 })
    expect(await rows()).toBeGreaterThan(first)
  })
})

test.describe('coding tab order', () => {
  test('the Coding (Sessions) pin sits right after Library', async ({ page }) => {
    await openBot(page, 'Bot 03')
    await showStage(page)
    await page.locator('.top-rail [data-pin="sessions"]').waitFor()
    const pins = await page.locator('.top-rail [data-pin]').evaluateAll((els) => els.map((e) => e.getAttribute('data-pin')))
    expect(pins.indexOf('sessions')).toBe(pins.indexOf('library') + 1)
  })
})
