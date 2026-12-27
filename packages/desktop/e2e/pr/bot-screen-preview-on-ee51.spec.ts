import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { shotPath } from '../shot'
import { openNewTab } from '../stage'

// The New tab's Computer tile shows a small still of the Bot's screen while the computer is on.
// The screen is MOCKED: /api/agents/:id/box and /display/screenshot are stubbed at fetch (no real box, scrot or VNC), and the picture is drawn on a canvas in the page.
const PEEK_MS = 5000 // plugins/computer/useScreenPeek.ts
type Scr = { box: string; shot: number; shots: number; peeks: number; writes: string[]; sockets: string[]; /** /box requests made, for any Bot. */ boxes: number; /** How long /box and a peek take to answer (ms); a hung /box answers when `boxHung` is false again. */ boxMs: number; shotMs: number; boxHung: boolean; /** Pictures given, and when the last was. */ oks: number; okAt: number; /** Another window on the same Bot looks this long before this page's next look, and every PEEK_MS from then on. */ rival: number; /** Looks the server would have refused: under a second after the one before, by when it handled them. */ early: number }
const scr = (page: Page) => page.evaluate(() => ({ ...(window as unknown as { __scr: Scr }).__scr }))
const set = (page: Page, patch: Partial<Scr>) => page.evaluate((p) => { Object.assign((window as unknown as { __scr: Scr }).__scr, p) }, patch)

/** Stub the Bot's computer: `box` is its state, `shot` the peek's status (200 a picture, 204 the screen is off, else a failure). Counts every look, and records anything that could start, wake or steer the computer. */
async function stubScreen(page: Page, agentId: string, box: string): Promise<void> {
  await page.evaluate(async ({ agentId, box, every }) => {
    const c = Object.assign(document.createElement('canvas'), { width: 480, height: 300 })
    const g = c.getContext('2d')!
    g.fillStyle = '#2f6f8f'; g.fillRect(0, 0, 480, 300)
    g.fillStyle = '#f4f4f4'; g.fillRect(60, 40, 360, 210)
    g.fillStyle = '#d0d0d0'; g.fillRect(60, 40, 360, 22)
    g.fillStyle = '#222'; g.font = '16px sans-serif'; g.fillText('Mock screen', 76, 100)
    const jpeg = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/jpeg', 0.8))
    const s: Scr = { box, shot: 200, shots: 0, peeks: 0, writes: [], sockets: [], boxes: 0, boxMs: 0, shotMs: 0, boxHung: false, oks: 0, okAt: 0, rival: 0, early: 0 }
    let taken = 0, rivalAt = 0 // the server's rule, one look a second per Bot whoever asks: when the last one went through, and when the other window looks next
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
    ;(window as unknown as { __scr: Scr }).__scr = s
    const orig = window.fetch.bind(window)
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    window.fetch = async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      const method = (init?.method ?? 'GET').toUpperCase()
      const base = `/api/agents/${agentId}/`
      if (/^\/api\/agents\/[^/]+\/box$/.test(url.pathname)) s.boxes++
      if (url.pathname.startsWith(`${base}box`) || url.pathname.startsWith(`${base}display`)) {
        if (method !== 'GET') { s.writes.push(`${method} ${url.pathname}`); return json({ error: 'stub' }, 409) }
        if (url.pathname === `${base}box`) {
          if (s.boxMs) await wait(s.boxMs)
          while (s.boxHung) await wait(50)
          return json({ state: s.box, provider: 'stub', label: 'stub' })
        }
        if (url.pathname === `${base}display/screenshot`) {
          s.shots++
          if (url.searchParams.get('peek') === '1') s.peeks++
          if (s.shotMs) await wait(s.shotMs)
          const now = Date.now()
          if (s.rival) { rivalAt = (s.okAt ? s.okAt + every : now) - s.rival; s.rival = 0 }
          for (; rivalAt && rivalAt <= now; rivalAt += every) if (rivalAt - taken >= 1000) taken = rivalAt
          if (now - taken < 1000) s.early++
          if (rivalAt && now - taken < 1000) return json({ error: 'stub' }, 429)
          taken = now
          if (s.box !== 'running' || s.shot === 204) return new Response(null, { status: 204 }) // what the server answers a peek when the screen is off
          if (s.shot === 200) { s.oks++; s.okAt = now }
          return s.shot === 200 ? new Response(jpeg, { status: 200, headers: { 'content-type': 'image/jpeg' } }) : json({ error: 'stub' }, s.shot)
        }
      }
      return orig(input, init)
    }
    const WS = window.WebSocket
    window.WebSocket = new Proxy(WS, { construct(t, args) { if (String(args[0]).includes('/display/')) s.sockets.push(String(args[0])); return Reflect.construct(t, args) } })
  }, { agentId, box, every: PEEK_MS })
}
const shoot = async (page: Page, name: string) => { const p = shotPath('bot-screen-preview', `${name}.png`); mkdirSync(dirname(p), { recursive: true }); await page.screenshot({ path: p }) }
/** No look, and no question whether the computer is on, for longer than one refresh: the polling is off. */
async function expectQuiet(page: Page): Promise<void> {
  await page.waitForTimeout(500) // a look already on its way lands
  const { shots, boxes } = await scr(page)
  await page.waitForTimeout(PEEK_MS + 1500)
  const now = await scr(page)
  expect({ shots: now.shots, boxes: now.boxes }).toEqual({ shots, boxes })
}
/** The real app window: 'close' is the window's own close button (the app stays in the tray). */
const win = (app: ElectronApplication, act: 'close' | 'minimize' | 'restore' | 'show') => app.evaluate(({ BrowserWindow }, a) => {
  const w = BrowserWindow.getAllWindows().find((x) => !/#\/(quick|overlay)/.test(x.webContents.getURL()))!
  if (a === 'show') w.showInactive(); else w[a]()
}, act)
const onScreen = (app: ElectronApplication) => app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find((x) => !/#\/(quick|overlay)/.test(x.webContents.getURL()))!; return w.isVisible() && !w.isMinimized() })
/** Watches the Computer tile's height on whatever New tab is showing; 0 while a New tab shows without the tile. Returns every height it had, in order. */
async function watchTile(page: Page): Promise<() => Promise<number[]>> {
  await page.evaluate(() => {
    const w = window as unknown as { __tile?: number[]; __tileTimer?: number }
    clearInterval(w.__tileTimer)
    const seen: number[] = (w.__tile = [])
    w.__tileTimer = window.setInterval(() => {
      const p = document.querySelector<HTMLElement>('[data-testid="newtab"]')
      if (!p?.offsetParent) return
      const h = Math.round(p.querySelector('.ntp-tile')?.getBoundingClientRect().height ?? 0)
      if (seen.at(-1) !== h) seen.push(h)
    }, 8)
  })
  return () => page.evaluate(() => { const w = window as unknown as { __tile: number[]; __tileTimer?: number }; clearInterval(w.__tileTimer); return w.__tile })
}

const parts = (page: Page) => { const ntp = page.getByTestId('newtab'); const tile = ntp.getByRole('option', { name: /Throwaway's computer/ }); return { ntp, tile, peek: tile.getByTestId('ntp-screen-preview') } }

test('screen on: the Computer tile holds a preview; clicking it opens the screen tab; looks stop when the page is hidden or closed', async ({ page, env }, info) => {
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
  // It refreshes while the page shows.
  const first = (await scr(page)).shots
  await expect.poll(async () => (await scr(page)).shots, { timeout: PEEK_MS * 2 + 2000 }).toBeGreaterThan(first)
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
  // One failed look is no reason to fold the tile up: the picture it has stays, and the next look replaces it.
  const n0 = (await scr(page)).shots
  await set(page, { shot: 500 })
  await expect.poll(async () => (await scr(page)).shots, wait).toBe(n0 + 1)
  await page.waitForTimeout(500)
  expect(await peek.count()).toBe(1) // now, not once the next look is in
  await set(page, { shot: 200 })
  // The computer runs but has no picture to give (display asleep, or the looks keep failing): the plain tile, quietly.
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

test('two windows on the same Bot: the one that looks just after the other gets its picture all the same, and keeps getting new ones', async ({ page, env }) => {
  test.setTimeout(120_000)
  await stubScreen(page, env.throwaway, 'running')
  await set(page, { rival: 300 }) // it looked 0.3 s before this page's first look
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await openNewTab(page)
  const { peek } = parts(page)
  await expect(peek).toBeVisible({ timeout: PEEK_MS }) // before the next tick, which would come too soon after the other one again
  const newPictures = async () => { const n = (await scr(page)).oks; await expect.poll(async () => (await scr(page)).oks, { timeout: PEEK_MS * 3 + 2000 }).toBeGreaterThanOrEqual(n + 2) }
  await newPictures()
  await set(page, { rival: 300 }) // one opened later, just before this page's next look: the picture must not freeze
  await newPictures()
  await expect(peek).toBeVisible()
})

test('the window is closed to the tray or minimised: the looks and the question whether the computer is on stop, and both start again at once when it is back', async ({ page, env }) => {
  test.setTimeout(120_000)
  await stubScreen(page, env.throwaway, 'running')
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await openNewTab(page)
  await expect(parts(page).peek).toBeVisible()
  for (const [away, back] of [['close', 'show'], ['minimize', 'restore']] as const) {
    await win(env.app, away)
    await expect.poll(() => onScreen(env.app)).toBe(false)
    expect(await page.evaluate(() => document.hidden)).toBe(false) // the app's windows run unthrottled, so the page itself cannot tell
    await expectQuiet(page)
    const was = await scr(page)
    await win(env.app, back)
    await expect.poll(() => onScreen(env.app)).toBe(true)
    await expect.poll(async () => { const s = await scr(page); return s.shots > was.shots && s.boxes > was.boxes }, { timeout: 2500 }).toBe(true) // not at the next tick
    await expect(parts(page).peek).toBeVisible()
  }
  // The page itself says it is hidden (a client whose window is throttled): the same.
  const hide = (h: boolean) => page.evaluate((v) => { Object.defineProperty(document, 'hidden', { value: v, configurable: true }); document.dispatchEvent(new Event('visibilitychange')) }, h)
  await hide(true)
  await expectQuiet(page)
  await hide(false)
})

test('a server that does not answer whether the computer is on is asked once, not every few seconds', async ({ page, env }) => {
  test.setTimeout(120_000)
  await stubScreen(page, env.throwaway, 'running')
  await set(page, { boxHung: true })
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  const before = (await scr(page)).boxes
  await openNewTab(page)
  const { tile, peek } = parts(page)
  await expect.poll(async () => (await scr(page)).boxes).toBeGreaterThan(before)
  await page.waitForTimeout(500)
  const asked = (await scr(page)).boxes
  await page.waitForTimeout(PEEK_MS * 2 + 1000)
  expect((await scr(page)).boxes).toBe(asked)
  await expect(tile).toHaveCount(0)
  await set(page, { boxHung: false })
  await expect(peek).toBeVisible() // the late answer counts, and the asking goes on
  await expect.poll(async () => (await scr(page)).boxes, { timeout: PEEK_MS * 2 }).toBeGreaterThan(asked)
})

test("a crew's New tab has no Computer tile, so it does not ask whether a computer is on", async ({ page, env }) => {
  await stubScreen(page, env.throwaway, 'running')
  const { crews } = await (await fetch(`${env.url}/api/crews`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { crews: { id: string }[] }
  await page.locator('.rail').locator(`[data-id="${crews[0]!.id}"]`).first().click()
  await expect(page.getByTestId('chat-identity')).toContainText('Crew')
  const before = (await scr(page)).boxes
  await openNewTab(page)
  await expect(page.getByTestId('newtab').locator('.ntp-sec[data-id="library"]')).toBeVisible()
  await page.waitForTimeout(PEEK_MS + 1500)
  await expect(page.getByTestId('newtab').locator('.ntp-tile')).toHaveCount(0)
  expect((await scr(page)).boxes).toBe(before)
})

test('nothing under the tile moves when the picture lands: its room is held, and a New tab opened later starts at its final height', async ({ page, env }) => {
  test.setTimeout(120_000)
  await stubScreen(page, env.throwaway, 'running')
  await set(page, { boxMs: 300, shotMs: 800 })
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  const { tile, peek } = parts(page)
  /** A fresh New tab, watched until its first picture (or first empty answer) has landed. */
  const open = async (landed: () => Promise<void>): Promise<number[]> => {
    const heights = await watchTile(page)
    const n = (await scr(page)).shots
    await openNewTab(page)
    await expect.poll(async () => (await scr(page)).shots, { timeout: 5000 }).toBeGreaterThan(n)
    await landed()
    return heights()
  }
  const away = async () => { await tile.click(); await expect(page.locator('.top-rail .bs-tab[data-kind="newtab"]')).toHaveCount(0) }
  const shown = async () => { await expect(peek).toBeVisible(); await page.waitForTimeout(200) }
  const first = await open(shown)
  const full = first.at(-1)!
  expect(full).toBeGreaterThan(100)
  expect(first).toEqual([0, full]) // nobody knew this computer: the tile comes with the answer, at its full height
  await away()
  expect(await open(shown)).toEqual([full]) // known: there from the first frame
  await away()
  // A computer with no picture to give: the room is given back once, and the next page starts as the small button.
  await set(page, { shot: 204 })
  const none = async () => { await page.waitForTimeout(1200) }
  expect(await open(none)).toEqual([full, 32])
  await away()
  expect(await open(none)).toEqual([32])
})

test('New tabs opened one after another never ask too soon, also when the server is slow to handle a look or the page that asked is gone', async ({ page, env }) => {
  test.setTimeout(120_000)
  await stubScreen(page, env.throwaway, 'running')
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  const { tile, peek } = parts(page)
  const away = async () => { await tile.click(); await expect(page.locator('.top-rail .bs-tab[data-kind="newtab"]')).toHaveCount(0) }
  /** Opens a New tab and waits until its first look is on its way. */
  const look = async () => { const n = (await scr(page)).shots; await openNewTab(page); await expect.poll(async () => (await scr(page)).shots, { timeout: 4000, intervals: [50] }).toBeGreaterThan(n) }
  // Handled 1.6 s after it was sent. The next page opens as soon as the answer is in, and its look is handled at once.
  await set(page, { shotMs: 1600 })
  await look()
  await expect(peek).toBeVisible()
  await away()
  await set(page, { shotMs: 0 })
  await look()
  await away()
  expect((await scr(page)).early).toBe(0)
  // Closed with its look unanswered: the next page waits for that answer, and then gets its picture without waiting for a whole refresh.
  await set(page, { shotMs: 1600 })
  await look()
  await away()
  const { oks } = await scr(page)
  await set(page, { shotMs: 0 })
  await openNewTab(page)
  await expect.poll(async () => (await scr(page)).oks, { timeout: PEEK_MS }).toBeGreaterThanOrEqual(oks + 2)
  await expect(peek).toBeVisible()
  expect((await scr(page)).early).toBe(0)
})
