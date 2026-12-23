import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { shotPath } from '../shot'
import { openNewTab } from '../stage'

// The New tab's "<Bot>'s computer" row shows a small still of the Bot's screen while the computer is on.
// The screen is MOCKED: /api/agents/:id/box and /display/screenshot are stubbed at fetch (no real box, scrot or VNC), and the picture is drawn on a canvas in the page.
const PEEK_MS = 5000 // plugins/computer/useScreenPeek.ts
type Scr = { box: string; shot: number; shots: number; peeks: number; writes: string[]; sockets: string[] }
const scr = (page: Page) => page.evaluate(() => ({ ...(window as unknown as { __scr: Scr }).__scr }))
const set = (page: Page, patch: Partial<Scr>) => page.evaluate((p) => { Object.assign((window as unknown as { __scr: Scr }).__scr, p) }, patch)

/** Stub the Bot's computer: `box` is its state, `shot` the peek's status (200 a picture, 204 the screen is off, else a failure). Counts every look, and records anything that could start, wake or steer the computer. */
async function stubScreen(page: Page, agentId: string, box: string): Promise<void> {
  await page.evaluate(async ({ agentId, box }) => {
    const c = Object.assign(document.createElement('canvas'), { width: 480, height: 300 })
    const g = c.getContext('2d')!
    g.fillStyle = '#2f6f8f'; g.fillRect(0, 0, 480, 300)
    g.fillStyle = '#f4f4f4'; g.fillRect(60, 40, 360, 210)
    g.fillStyle = '#d0d0d0'; g.fillRect(60, 40, 360, 22)
    g.fillStyle = '#222'; g.font = '16px sans-serif'; g.fillText('Mock screen', 76, 100)
    const jpeg = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/jpeg', 0.8))
    const s: Scr = { box, shot: 200, shots: 0, peeks: 0, writes: [], sockets: [] }
    ;(window as unknown as { __scr: Scr }).__scr = s
    const orig = window.fetch.bind(window)
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    window.fetch = async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      const method = (init?.method ?? 'GET').toUpperCase()
      const base = `/api/agents/${agentId}/`
      if (url.pathname.startsWith(`${base}box`) || url.pathname.startsWith(`${base}display`)) {
        if (method !== 'GET') { s.writes.push(`${method} ${url.pathname}`); return json({ error: 'stub' }, 409) }
        if (url.pathname === `${base}box`) return json({ state: s.box, provider: 'stub', label: 'stub' })
        if (url.pathname === `${base}display/screenshot`) {
          s.shots++
          if (url.searchParams.get('peek') === '1') s.peeks++
          if (s.box !== 'running' || s.shot === 204) return new Response(null, { status: 204 }) // what the server answers a peek when the screen is off
          return s.shot === 200 ? new Response(jpeg, { status: 200, headers: { 'content-type': 'image/jpeg' } }) : json({ error: 'stub' }, s.shot)
        }
      }
      return orig(input, init)
    }
    const WS = window.WebSocket
    window.WebSocket = new Proxy(WS, { construct(t, args) { if (String(args[0]).includes('/display/')) s.sockets.push(String(args[0])); return Reflect.construct(t, args) } })
  }, { agentId, box })
}
const shoot = async (page: Page, name: string) => { const p = shotPath('bot-screen-preview', `${name}.png`); mkdirSync(dirname(p), { recursive: true }); await page.screenshot({ path: p }) }
/** No look for longer than one refresh: the polling is off. */
async function expectQuiet(page: Page): Promise<void> {
  await page.waitForTimeout(500) // a look already on its way lands
  const before = (await scr(page)).shots
  await page.waitForTimeout(PEEK_MS + 1500)
  expect((await scr(page)).shots).toBe(before)
}

test('screen on: the New tab shows a preview in the screen row; clicking it opens the screen tab; looks stop when the page is closed or hidden', async ({ page, env }, info) => {
  test.setTimeout(120_000)
  await stubScreen(page, env.throwaway, 'running')
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await openNewTab(page)
  const ntp = page.getByTestId('newtab')
  const row = ntp.getByRole('option', { name: /Throwaway's computer/ })
  const peek = row.getByTestId('ntp-screen-preview')
  await expect(peek).toBeVisible()
  await expect(row).toHaveCount(1) // one entry for the screen, not a row and a card
  await expect(row).toContainText('Live')
  await expect(ntp.getByTestId('ntp-screen-preview')).toHaveCount(1)
  // The picture has loaded, keeps the screen's shape (480x300), stays modest and inside the page column.
  expect(await peek.locator('img').evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth)).toBe(480)
  const b = (await peek.boundingBox())!
  expect(b.width).toBeLessThanOrEqual(241)
  expect(Math.abs(b.width / b.height - 1.6)).toBeLessThan(0.03)
  const col = (await ntp.locator('.ntp-col').boundingBox())!
  expect(b.x).toBeGreaterThanOrEqual(col.x)
  expect(b.x + b.width).toBeLessThanOrEqual(col.x + col.width + 1)
  await expect(ntp.getByRole('combobox')).toBeFocused() // the field keeps focus
  await peek.scrollIntoViewIfNeeded()
  await shoot(page, `on-${info.project.name}`)
  // A narrow panel (the page squeezed to 300px): the preview shrinks with the column, keeps its shape and the row keeps its name.
  await ntp.evaluate((el: HTMLElement) => { el.style.width = '300px' })
  const nb = (await peek.boundingBox())!
  const ncol = (await ntp.locator('.ntp-col').boundingBox())!
  expect(nb.x + nb.width).toBeLessThanOrEqual(ncol.x + ncol.width + 1)
  expect(Math.abs(nb.width / nb.height - 1.6)).toBeLessThan(0.03)
  await expect(row.getByText("Throwaway's computer")).toBeVisible()
  await shoot(page, `on-narrow-${info.project.name}`)
  await ntp.evaluate((el: HTMLElement) => { el.style.width = '' })
  // It refreshes while the page shows.
  const first = (await scr(page)).shots
  await expect.poll(async () => (await scr(page)).shots, { timeout: PEEK_MS * 2 + 2000 }).toBeGreaterThan(first)
  // Looking only: every request was a peek, nothing was written to the computer and no screen socket was opened.
  const s = await scr(page)
  expect(s.peeks).toBe(s.shots)
  expect(s.writes).toEqual([])
  expect(s.sockets).toEqual([])

  // Clicking the picture is clicking the row: the New tab becomes the screen tab.
  await peek.click()
  await expect(page.locator('.top-rail .bs-tab[data-kind="computer"]')).toContainText("Throwaway's screen")
  await expect(page.locator('.top-rail .bs-tab[data-kind="newtab"]')).toHaveCount(0)
  await expect(page.locator('.stage-item[data-kind="computer"]:not(.kept)').getByTestId('computer-tab')).toBeVisible()
  await expectQuiet(page) // the page is closed

  // A New tab left open behind another tab stops looking too, and starts again when it is shown.
  await openNewTab(page)
  await expect(peek).toBeVisible()
  await page.locator('.top-rail .bs-tab[data-kind="computer"]').click()
  await expect(ntp).toBeHidden()
  await expect(page.locator('.top-rail .bs-tab[data-kind="newtab"]')).toHaveCount(1)
  await expectQuiet(page)
  const hidden = (await scr(page)).shots
  await page.locator('.top-rail .bs-tab[data-kind="newtab"]').click()
  await expect(peek).toBeVisible()
  expect((await scr(page)).shots).toBeGreaterThan(hidden)
})

test('screen off: no preview and no gap, the row still opens the screen tab, and nothing starts or wakes the computer', async ({ page, env }, info) => {
  await stubScreen(page, env.throwaway, 'stopped')
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await openNewTab(page)
  const ntp = page.getByTestId('newtab')
  const row = ntp.getByRole('option', { name: /Throwaway's computer/ })
  await expect(row).toContainText('Stopped')
  await page.waitForTimeout(PEEK_MS + 1500)
  await expect(ntp.getByTestId('ntp-screen-preview')).toHaveCount(0)
  expect((await row.boundingBox())!.height).toBeLessThanOrEqual(31) // the plain 30px row: no placeholder, no empty space
  const s = await scr(page)
  expect(s.shots).toBe(0) // a stopped computer is not even asked for a picture
  expect(s.writes).toEqual([])
  expect(s.sockets).toEqual([])
  await row.scrollIntoViewIfNeeded()
  await shoot(page, `off-${info.project.name}`)
  await row.click()
  await expect(page.locator('.top-rail .bs-tab[data-kind="computer"]')).toContainText("Throwaway's screen")
  expect((await scr(page)).writes).toEqual([]) // opening the tab does not wake it either: that takes the tab's own Start button
})

test('the preview follows the screen: it goes when the screen turns off or a frame fails, comes back when it is on, and Enter on the row opens the tab', async ({ page, env }) => {
  test.setTimeout(120_000)
  await stubScreen(page, env.throwaway, 'running')
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await openNewTab(page)
  const ntp = page.getByTestId('newtab')
  const row = ntp.getByRole('option', { name: /Throwaway's computer/ })
  const peek = ntp.getByTestId('ntp-screen-preview')
  const field = ntp.getByRole('combobox')
  await expect(peek).toBeVisible()
  const at = (await field.boundingBox())!
  const wait = { timeout: PEEK_MS * 2 + 2000 }
  // The computer runs but has no picture to give (display asleep, or the look fails): the plain row, quietly.
  for (const shot of [204, 500]) {
    await set(page, { shot })
    await expect(peek).toHaveCount(0, wait)
    await expect(row).toContainText('Live')
    await expect(ntp.getByRole('alert')).toHaveCount(0)
    await set(page, { shot: 200 })
    await expect(peek).toBeVisible(wait)
  }
  // The computer stops: the preview goes and the row says so.
  await set(page, { box: 'stopped' })
  await expect(peek).toHaveCount(0, wait)
  await expect(row).toContainText('Stopped')
  await set(page, { box: 'running' })
  await expect(peek).toBeVisible(wait)
  await expect(row).toContainText('Live')
  // None of that moved the field, and the keyboard still walks the same list: arrow to the row, Enter opens the screen tab.
  expect((await field.boundingBox())!.y).toBe(at.y)
  await expect(field).toBeFocused()
  const n = await ntp.getByRole('option').count()
  for (let i = 0; i < n && (await row.getAttribute('aria-selected')) !== 'true'; i++) await page.keyboard.press('ArrowDown')
  await expect(row).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Enter')
  await expect(page.locator('.top-rail .bs-tab[data-kind="computer"]')).toContainText("Throwaway's screen")
  await expect(page.locator('.top-rail .bs-tab[data-kind="newtab"]')).toHaveCount(0)
  expect((await scr(page)).writes).toEqual([])
})
