import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { shotPath } from '../shot'
import { openNewTab } from '../stage'

// The New tab's Computer tile shows a small still of the Bot's screen while the computer is on.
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

const parts = (page: Page) => { const ntp = page.getByTestId('newtab'); const tile = ntp.getByRole('option', { name: /Throwaway's computer/ }); return { ntp, tile, peek: tile.getByTestId('ntp-screen-preview') } }

test('screen on: the Computer tile holds a preview; clicking it opens the screen tab; looks stop when the page or the window is hidden or the page is closed', async ({ page, env }, info) => {
  test.setTimeout(120_000)
  await stubScreen(page, env.throwaway, 'running')
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await openNewTab(page)
  const { ntp, tile, peek } = parts(page)
  await expect(peek).toBeVisible()
  await expect(tile).toHaveCount(1) // the same one entry for the screen, not a tile and a card
  await expect(tile).toHaveAttribute('aria-label', "Throwaway's computer, Live")
  await expect(ntp.getByTestId('ntp-screen-preview')).toHaveCount(1)
  // The picture has loaded, keeps the screen's shape (480x300), stays modest and inside the page column, above the tile's name.
  expect(await peek.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth)).toBe(480)
  const b = (await peek.boundingBox())!, card = (await tile.boundingBox())!
  expect(b.width).toBeLessThanOrEqual(225)
  expect(Math.abs(b.width / b.height - 1.6)).toBeLessThan(0.03)
  expect(card.y + card.height - (b.y + b.height)).toBeGreaterThan(20) // room for the name under it
  await expect(tile).toContainText('Computer')
  await expect(ntp.getByRole('combobox')).toBeFocused() // the field keeps focus
  await page.waitForTimeout(400)
  await shoot(page, `on-${info.project.name}`)
  // A narrow panel: the preview shrinks with the column and keeps its shape.
  const col = ntp.locator('.ntp-col')
  await col.evaluate((el: HTMLElement) => { el.style.width = '150px' })
  const nb = (await peek.boundingBox())!, ncol = (await col.boundingBox())!
  expect(nb.x).toBeGreaterThanOrEqual(ncol.x)
  expect(nb.x + nb.width).toBeLessThanOrEqual(ncol.x + ncol.width + 1)
  expect(Math.abs(nb.width / nb.height - 1.6)).toBeLessThan(0.03)
  await col.evaluate((el: HTMLElement) => { el.style.width = '' })
  // Typed results name the screen without a second picture.
  await ntp.getByRole('combobox').fill('throwaway')
  await expect(ntp.locator('.ab-drop').getByRole('option', { name: /Throwaway's computer/ })).toBeVisible()
  await expect(ntp.locator('.ab-drop').getByTestId('ntp-screen-preview')).toHaveCount(0)
  await ntp.getByRole('combobox').fill('')
  // It refreshes while the page shows, and not while the window is hidden.
  const first = (await scr(page)).shots
  await expect.poll(async () => (await scr(page)).shots, { timeout: PEEK_MS * 2 + 2000 }).toBeGreaterThan(first)
  const winHidden = (h: boolean) => page.evaluate((v) => { Object.defineProperty(document, 'hidden', { value: v, configurable: true }); document.dispatchEvent(new Event('visibilitychange')) }, h)
  await winHidden(true)
  await expectQuiet(page)
  const away = (await scr(page)).shots
  await winHidden(false)
  await expect.poll(async () => (await scr(page)).shots, { timeout: 2000 }).toBeGreaterThan(away) // at once, not at the next tick
  // Looking only: every request was a peek, nothing was written to the computer and no screen socket was opened.
  const s = await scr(page)
  expect(s.peeks).toBe(s.shots)
  expect(s.writes).toEqual([])
  expect(s.sockets).toEqual([])

  // Clicking the picture is clicking the tile: the New tab becomes the screen tab.
  await peek.click()
  await expect(page.locator('.top-rail .bs-tab[data-kind="computer"]')).toContainText("Throwaway's screen")
  await expect(page.locator('.top-rail .bs-tab[data-kind="newtab"]')).toHaveCount(0)
  await expect(page.locator('.stage-item[data-kind="computer"]:not(.kept)').getByTestId('computer-tab')).toBeVisible()
  await expectQuiet(page) // the page is closed

  // A New tab left open behind another tab stops looking too. Shown again it has its last picture at once (nothing under it moves) and looks again.
  await openNewTab(page)
  await expect(peek).toBeVisible()
  await page.locator('.top-rail .bs-tab[data-kind="computer"]').click()
  await expect(ntp).toBeHidden()
  await expect(page.locator('.top-rail .bs-tab[data-kind="newtab"]')).toHaveCount(1)
  await expectQuiet(page)
  const hidden = (await scr(page)).shots
  await page.locator('.top-rail .bs-tab[data-kind="newtab"]').click()
  await expect(peek).toBeVisible()
  await expect.poll(async () => (await scr(page)).shots, { timeout: 2500 }).toBeGreaterThan(hidden)
})

test('screen off: the tile is the plain small button, it still opens the screen tab, and nothing starts or wakes the computer', async ({ page, env }, info) => {
  await stubScreen(page, env.throwaway, 'stopped')
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await openNewTab(page)
  const { ntp, tile } = parts(page)
  await expect(tile).toHaveAttribute('aria-label', "Throwaway's computer")
  await page.waitForTimeout(PEEK_MS + 1500)
  await expect(ntp.getByTestId('ntp-screen-preview')).toHaveCount(0)
  expect((await tile.boundingBox())!.height).toBe(32) // no placeholder, no empty space
  const s = await scr(page)
  expect(s.shots).toBe(0) // a stopped computer is not even asked for a picture
  expect(s.writes).toEqual([])
  expect(s.sockets).toEqual([])
  await shoot(page, `off-${info.project.name}`)
  await tile.click()
  await expect(page.locator('.top-rail .bs-tab[data-kind="computer"]')).toContainText("Throwaway's screen")
  expect((await scr(page)).writes).toEqual([]) // opening the tab does not wake it either: that takes the tab's own Start button
})

test('the preview follows the screen: it goes when the screen turns off or a look fails, comes back when it is on, and Enter on the tile opens the tab', async ({ page, env }) => {
  test.setTimeout(120_000)
  await stubScreen(page, env.throwaway, 'running')
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await openNewTab(page)
  const { ntp, tile, peek } = parts(page)
  const field = ntp.getByRole('combobox')
  await expect(peek).toBeVisible()
  const wait = { timeout: PEEK_MS * 2 + 2000 }
  const live = (on: boolean) => expect(tile).toHaveAttribute('aria-label', `Throwaway's computer${on ? ', Live' : ''}`, wait)
  // The computer runs but has no picture to give (display asleep, or the look fails): the plain tile, quietly.
  for (const shot of [204, 500]) {
    await set(page, { shot })
    await expect(peek).toHaveCount(0, wait)
    await live(true)
    expect((await tile.boundingBox())!.height).toBe(32)
    await expect(ntp.getByRole('alert')).toHaveCount(0)
    await set(page, { shot: 200 })
    await expect(peek).toBeVisible(wait)
  }
  // A look that comes too soon after another window's keeps the picture it has.
  await set(page, { shot: 429 })
  const before = (await scr(page)).shots
  await expect.poll(async () => (await scr(page)).shots, wait).toBeGreaterThan(before)
  await expect(peek).toBeVisible()
  await set(page, { shot: 200 })
  // The computer stops: the preview goes and the tile says so.
  await set(page, { box: 'stopped' })
  await live(false)
  await expect(peek).toHaveCount(0)
  await set(page, { box: 'running' })
  await live(true)
  await expect(peek).toBeVisible(wait)
  // The keyboard still walks the same page: arrow to the tile, Enter opens the screen tab.
  await expect(field).toBeFocused()
  const n = await ntp.getByRole('option').count()
  for (let i = 0; i < n && (await tile.getAttribute('aria-selected')) !== 'true'; i++) await page.keyboard.press('ArrowDown')
  await expect(tile).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Enter')
  await expect(page.locator('.top-rail .bs-tab[data-kind="computer"]')).toContainText("Throwaway's screen")
  await expect(page.locator('.top-rail .bs-tab[data-kind="newtab"]')).toHaveCount(0)
  expect((await scr(page)).writes).toEqual([])
})
