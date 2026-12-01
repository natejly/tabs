import { expect, test } from '../fixtures'
import { gotoUrl } from '../stage'
import { createServer, type Server } from 'node:http'
import { mkdirSync } from 'node:fs'
import type { AddressInfo } from 'node:net'

// New tab has no "This page" starters; a file dragged over the chat lights the composer ring and drop clears it.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/fix-newtab-tabgroups-drop'
let srv: Server, port = 0
test.beforeAll(async () => {
  srv = createServer((_, res) => { res.setHeader('content-type', 'text/html'); res.end('<!doctype html><title>Fixture</title><body>x') })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r)); port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

test('New tab has no page starters', async ({ page }) => {
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  await page.keyboard.press(`${MOD}+t`)
  const body = page.getByTestId('newtab')
  await expect(body).toBeVisible()
  await expect(body.getByRole('option', { name: /Summarize this page/ })).toHaveCount(0)
  await expect(body.locator('.ntp-head h3', { hasText: 'This page' })).toHaveCount(0)
})

test('dragging a file over the chat highlights the composer, drop clears it', async ({ page }) => {
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  const composer = page.locator('.composer').first()
  await expect(composer).toBeVisible()
  const fire = (type: string) => composer.evaluate((el, t) => {
    const dt = new DataTransfer()
    dt.items.add(new File(['x'], 'a.txt', { type: 'text/plain' }))
    el.dispatchEvent(new DragEvent(t, { dataTransfer: dt, bubbles: true, cancelable: true }))
  }, type)
  await fire('dragover')
  await expect(composer).toHaveClass(/dragging/)
  const ring = await composer.evaluate((el) => getComputedStyle(el).boxShadow)
  expect(ring).not.toBe('none')
  await fire('drop')
  await expect(composer).not.toHaveClass(/dragging/)
})

test('Computer: Start coding session row above New terminal; Library heading is the button', async ({ page, env }) => {
  await page.reload(); await page.locator('.rail').waitFor()
  await page.evaluate((agentId) => { // a running box for the Bot, as feat-computer-tab does
    const orig = window.fetch.bind(window)
    const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } })
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const path = new URL(url, location.href).pathname
      if (path === `/api/agents/${agentId}/box`) return json({ state: 'running', provider: 'stub', label: 'stub' })
      if (path === `/api/agents/${agentId}/display`) return json({ display: 'unavailable', state: 'running' })
      return orig(input, init)
    }
  }, env.throwaway)
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await page.keyboard.press(`${MOD}+t`)
  const body = page.getByTestId('newtab')
  await expect(body.getByRole('button', { name: 'Show library' })).toHaveCount(0)
  await expect(body.locator('.ntp-head button', { hasText: /Start coding/ })).toHaveCount(0)
  const lib = body.getByTestId('ntp-more-library')
  await expect(lib).toBeVisible()
  const rows = body.locator('section[aria-label="Computer"] .ntp-row')
  const labels = await rows.allTextContents()
  const c = labels.findIndex((t) => /Start coding session/.test(t)), t = labels.findIndex((x) => /New terminal/.test(x))
  if (c >= 0 && t >= 0) expect(c).toBeLessThan(t)
  // The Bot's computer row (when its box exists) sits right under New terminal and opens the computer tab.
  const k = labels.findIndex((x) => /'s computer/.test(x))
  expect(k).toBeGreaterThanOrEqual(0)
  if (k >= 0) {
    expect(k).toBe(t + 1)
    await rows.nth(k).click()
    await expect(page.locator('.stage-item[data-kind="computer"]:not(.kept)')).toBeVisible()
    await page.keyboard.press(`${MOD}+t`)
  }
  await lib.click()
  await expect(page.getByTestId('newtab')).toHaveCount(0)
})

test('New tab and split group screenshots', async ({ page, theme }) => {
  test.setTimeout(120_000)
  mkdirSync(SHOTS, { recursive: true })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  await page.keyboard.press(`${MOD}+t`)
  await expect(page.getByTestId('newtab')).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/${theme}-newtab.png` })
  await gotoUrl(page, `http://127.0.0.1:${port}/`)
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await expect(async () => { // the loaded page's guest can swallow the first ⌘T
    if (!(await page.getByTestId('newtab').isVisible())) await page.keyboard.press(`${MOD}+t`)
    await expect(page.getByTestId('newtab')).toBeVisible({ timeout: 1500 })
  }).toPass({ timeout: 15_000 })
  await page.getByTestId('newtab').getByTestId('ntp-more-library').click()
  const chips = page.locator('.top-rail .bs-tab')
  await chips.first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Split with current tab' }).click()
  await expect(page.getByTestId('split-group')).toBeVisible()
  await page.locator('.top-rail').screenshot({ path: `${SHOTS}/${theme}-group.png` })
})
