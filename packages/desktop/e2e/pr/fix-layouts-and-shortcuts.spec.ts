import { mkdirSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { currentLayout, gotoUrl } from '../stage'

// One window layout (Chat only, Split, Full) for every Bot, set by ⌘⌥1/2/3 (also from a focused web page); the Bot name opens the chat in Full; ⌘W on the last tab goes to Chat only and never switches
// Bots; ⌘⇧T reopens a closed tab; Ctrl+Tab steps through the tabs in strip order; a narrow window stays narrow when it enters Full. Local fixture pages only.
const SHOTS = '/private/tmp/claude-501/-Users-natejly-Desktop-personal-agent-app/67520788-5d3d-433c-9154-4751f76db0ac/scratchpad/layouts-after'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const PAGES: Record<string, string> = { '/': 'Page One', '/two': 'Page Two', '/three': 'Page Three' }
let srv: Server, base = ''
test.beforeAll(async () => {
  srv = createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end(`<!doctype html><title>${PAGES[req.url ?? '/'] ?? 'Page One'}</title><body style="margin:0;font:20px sans-serif"><p>${req.url}</p>`) })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`
})
test.afterAll(() => { srv.close() })

const html = (page: Page) => page.locator('html')
const railBox = (page: Page) => page.locator('.rail').boundingBox()
const bots = (page: Page) => page.locator('.rail .rail-bot')
const who = (page: Page) => page.locator('.top-rail [data-testid="chat-identity"] .chat-id-name, .top-rail [data-testid="chat-identity"]').first().innerText()
/** A key goes to the app: focus off any page first (Playwright's keys go to a focused <webview> guest and never come back through main). */
const app = (page: Page) => page.locator('body').click({ position: { x: 5, y: 5 } })
async function openWeb(page: Page, path: string) {
  await app(page)
  await page.keyboard.press(`${MOD}+t`)
  { const f = page.getByTestId('newtab').getByRole('combobox'); await f.fill('about:blank'); await f.press('Enter') }
  await gotoUrl(page, base + path)
  await expect(page.locator('.bs-tab', { hasText: PAGES[path]! })).toBeVisible()
}
async function resize(env: { app: import('@playwright/test').ElectronApplication }, w: number, h: number) {
  await env.app.evaluate(({ BrowserWindow }, [w, h]) => { const win = BrowserWindow.getAllWindows().find((x) => !x.isDestroyed() && !x.webContents.getURL().includes('#/quick'))!; win.setContentSize(w!, h!) }, [w, h])
  await page_settle()
}
const page_settle = () => new Promise((r) => setTimeout(r, 500))
/** The web page's guest webContents: keys sent here take the real before-input-event path a keystroke in a page takes. */
const guestId = (env: { app: import('@playwright/test').ElectronApplication }, needle: string) => env.app.evaluate(({ webContents }, n: string) => webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().includes(n))?.id ?? -1, needle)
const sendKey = (env: { app: import('@playwright/test').ElectronApplication }, id: number, keyCode: string, modifiers: string[]) => env.app.evaluate(({ webContents }, a: { id: number; keyCode: string; modifiers: string[] }) => {
  const wc = webContents.fromId(a.id)!
  const mods = a.modifiers.map((m) => (m === 'meta' && process.platform !== 'darwin' ? 'control' : m))
  wc.focus()
  wc.sendInputEvent({ type: 'keyDown', keyCode: a.keyCode, modifiers: mods } as never)
  wc.sendInputEvent({ type: 'keyUp', keyCode: a.keyCode, modifiers: mods } as never)
}, { id, keyCode, modifiers })

test('Full: the Bot name opens the chat; no Chat tab, right-edge tile, × or ⌘J/⌘⌥B; the sidebar stays', async ({ page, size: vp }) => {
  test.skip(vp.width < 1000, 'Full is the wide layout; the narrow window has its own test')
  await openWeb(page, '/')
  await app(page)
  await page.keyboard.press(`${MOD}+Alt+3`)
  await expect.poll(() => currentLayout(page)).toBe('full')
  await expect(page.locator('.chat-stage')).toHaveAttribute('data-full', 'true')
  expect((await railBox(page))!.width).toBeGreaterThan(40) // the Bot list stays: another Bot is always one click away
  await expect(bots(page).first()).toBeVisible()
  for (const gone of ['chat-tab', 'full-pill', 'full-dock']) await expect(page.getByTestId(gone)).toHaveCount(0)
  await expect(page.locator('.top-rail .tr-close')).toHaveCount(0)
  await expect(page.locator('.top-rail .tr-layout').first()).not.toHaveAttribute('data-shortcut', /.+/)
  const win = page.locator('.cs-chat.strip.drawer .cs-chat-in')
  await expect(win).toHaveCount(0)
  await page.locator('.top-rail [data-testid="chat-identity"]').click() // the Bot name
  await expect(win).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
  await page.locator('.top-rail [data-testid="chat-identity"]').click() // and again folds it
  await expect(win).toHaveCount(0)
  // ⌘J and ⌘⌥B are not bound any more
  await page.keyboard.press(`${MOD}+j`); await page.keyboard.press(`${MOD}+Alt+b`)
  await expect(win).toHaveCount(0)
  // Details stays one step away: the pill's menu, and ⌘⇧I
  await page.locator('.top-rail .chat-id').first().click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Details' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.keyboard.press(`${MOD}+Shift+i`)
  await expect(page.locator('.bs-tab', { hasText: 'Details' })).toBeVisible()
})

test('⌘⌥1 Chat only, ⌘⌥2 Split, ⌘⌥3 Full: from the chat and with a web page focused; the tooltips show the keys', async ({ page, env, size: vp }) => {
  test.skip(vp.width < 1000, 'Split exists only in a wide window')
  await openWeb(page, '/')
  const id = await guestId(env, `${base}/`)
  expect(id).toBeGreaterThan(-1)
  const layouts: [string, string][] = [['1', 'hidden'], ['2', 'split'], ['3', 'full'], ['1', 'hidden'], ['3', 'full'], ['2', 'split']]
  for (const [k, want] of layouts) { // the page is focused (sendKey focuses its guest) for every one of these
    await sendKey(env, id, k, ['meta', 'alt'])
    await expect.poll(() => currentLayout(page), { message: `⌘⌥${k} from a page` }).toBe(want)
  }
  await app(page)
  for (const [k, want] of layouts) { await page.keyboard.press(`${MOD}+Alt+${k}`); await expect.poll(() => currentLayout(page), { message: `⌘⌥${k}` }).toBe(want) }
  // the two buttons for the layouts you are not in: tooltips with the name and the key
  const alt = process.platform === 'darwin' ? '⌘⌥' : 'Ctrl+Alt+'
  await expect(page.locator('.top-rail .tr-layout')).toHaveCount(2)
  for (const [l, name, k] of [['hidden', 'Chat only', '1'], ['full', 'Full', '3']]) {
    await page.locator(`.top-rail .tr-layout[data-layout-btn="${l}"]`).hover()
    await expect(page.getByRole('tooltip')).toContainText(`${name}`); await expect(page.getByRole('tooltip')).toContainText(`${alt}${k}`)
  }
  await expect(page.getByText(/^Hide panel/)).toHaveCount(0)
  await page.keyboard.press('Escape')
  // ⌘⇧B still cycles; ⌘I picks Split and never toggles
  await page.keyboard.press(`${MOD}+Shift+b`); await expect.poll(() => currentLayout(page)).toBe('full')
  await page.keyboard.press(`${MOD}+i`); await expect.poll(() => currentLayout(page)).toBe('split')
  await page.keyboard.press(`${MOD}+i`); await page.waitForTimeout(300); await expect.poll(() => currentLayout(page)).toBe('split')
})

test('switching Bots keeps the layout and the sidebar, in every layout', async ({ page, size: vp }) => {
  test.skip(vp.width < 1000, 'Split and Full are the wide layouts')
  await openWeb(page, '/')
  await expect(bots(page).nth(1)).toBeVisible()
  for (const k of ['3', '2', '1']) {
    await app(page)
    await page.keyboard.press(`${MOD}+Alt+${k}`)
    const want = await currentLayout(page)
    const before = await who(page)
    const w0 = (await railBox(page))!.width
    await bots(page).nth(1).click()
    await expect.poll(() => who(page)).not.toBe(before)
    await bots(page).nth(2).click()
    await app(page)
    await page.keyboard.press(`${MOD}+1`) // ⌘1-9 still switch Bots
    expect(await currentLayout(page), `layout after switching Bots (${want})`).toBe(want)
    await expect(html(page)).not.toHaveAttribute('data-rail-hidden', /.*/)
    expect(Math.abs((await railBox(page))!.width - w0)).toBeLessThan(2)
  }
  // a hidden sidebar (⌘\) is not brought back by a switch either
  await page.keyboard.press(`${MOD}+Backslash`)
  await expect(html(page)).toHaveAttribute('data-rail-hidden', /.*/)
  const l = await currentLayout(page)
  await page.keyboard.press(`${MOD}+2`)
  await expect(html(page)).toHaveAttribute('data-rail-hidden', /.*/)
  expect(await currentLayout(page)).toBe(l)
  await page.keyboard.press(`${MOD}+Backslash`)
})

test('⌘W on the last tab goes to Chat only; the same Bot stays; ⌘W again does nothing', async ({ page, size: vp }) => {
  test.skip(vp.width < 1000, 'wide layouts')
  // Another Bot has a tab of its own open (your web tabs are shared, a Details tab is not): closing the last tab here must not fall through to it
  await bots(page).nth(1).click()
  await app(page)
  await page.keyboard.press(`${MOD}+Shift+i`)
  await expect(page.locator('.bs-tab', { hasText: 'Details' })).toBeVisible()
  const other = await who(page)
  await bots(page).nth(0).click()
  await expect.poll(() => who(page)).not.toBe(other)
  const mine = await who(page)
  await openWeb(page, '/')
  await expect.poll(() => currentLayout(page)).toBe('split')
  await app(page)
  await page.keyboard.press(`${MOD}+w`)
  await expect.poll(() => currentLayout(page)).toBe('hidden')
  expect(await who(page)).toBe(mine)
  await page.waitForTimeout(600) // a late fall-through to the other Bot's tab would switch Bots now
  expect(await who(page)).toBe(mine)
  await page.keyboard.press(`${MOD}+w`) // nothing to close: no Bot switch, the window stays
  await page.waitForTimeout(300)
  expect(await currentLayout(page)).toBe('hidden')
  expect(await who(page)).toBe(mine)
  await expect(page.locator('.chat-stage')).toBeVisible()
  // the other Bot still has its tab
  await bots(page).nth(1).click()
  await page.keyboard.press(`${MOD}+Alt+2`)
  await expect(page.locator('.bs-tab', { hasText: 'Details' })).toBeVisible()
})

test('⌘⇧T reopens the last closed tab; ⌘⇧[ ⌘⇧] and Ctrl+Tab step through the tabs in strip order', async ({ page, size: vp }) => {
  test.skip(vp.width < 1000, 'wide layouts')
  await app(page)
  for (let i = 0; i < 15 && (await page.locator('.top-rail .bs-tab').count()) > 0; i++) { await page.keyboard.press(`${MOD}+w`); await page.waitForTimeout(150) } // earlier tests leave tabs open
  for (const p of ['/', '/two', '/three']) await openWeb(page, p)
  const tabs = page.locator('.top-rail .bs-tab')
  const names = async () => (await tabs.locator('.bs-title').allInnerTexts()).map((t) => t.trim()) // titles only: a chip's site label appears once its page has loaded
  const front = () => page.locator('.top-rail .bs-tab.on .bs-title').first().innerText()
  expect((await names()).filter((n) => /Page (One|Two|Three)/.test(n)).length).toBe(3)
  // ⌘⇧T: close the middle tab, then bring it back
  await app(page)
  await page.locator('.bs-tab', { hasText: 'Page Two' }).click()
  await page.keyboard.press(`${MOD}+w`)
  await expect(page.locator('.bs-tab', { hasText: 'Page Two' })).toHaveCount(0)
  await app(page)
  await page.keyboard.press(`${MOD}+Shift+t`)
  await expect(page.locator('.bs-tab', { hasText: 'Page Two' })).toBeVisible()
  await expect.poll(front).toContain('Page Two')
  await expect.poll(() => page.evaluate(() => [...document.querySelectorAll('webview')].every((w) => !(w as unknown as { isLoading(): boolean }).isLoading()))).toBe(true) // the reopened page has loaded, so it is done taking focus into its guest
  // Ctrl+Tab: strip order (not most-recent), wrapping; Ctrl+Shift+Tab back
  const order = (await names()).filter((n) => /Page (One|Two|Three)/.test(n))
  await app(page)
  const first = order.indexOf((await front()).trim())
  expect(first).toBeGreaterThan(-1)
  // The reopened page can take focus into its <webview> as it loads, and a key pressed there never reaches the app: take focus back and check it is not in a guest right before each press.
  const press = async (key: string) => { await app(page); await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toBe('WEBVIEW'); await page.keyboard.press(key) }
  for (let i = 1; i <= 4; i++) {
    await press('Control+Tab')
    const want = order[(first + i) % order.length]!
    await expect.poll(async () => (await front()).trim(), { message: `Ctrl+Tab #${i}` }).toBe(want)
  }
  await press('Control+Shift+Tab')
  await expect.poll(async () => (await front()).trim()).toBe(order[(first + 3) % order.length]!)
  // ⌘⇧] / ⌘⇧[ do the same
  const at = order.indexOf((await front()).trim())
  await press(`${MOD}+Shift+BracketRight`)
  await expect.poll(async () => (await front()).trim()).toBe(order[(at + 1) % order.length]!)
  await press(`${MOD}+Shift+BracketLeft`)
  await expect.poll(async () => (await front()).trim()).toBe(order[at]!)
})

test('⌘[ and ⌘] are Back and Forward in a web tab, also with the page focused; the toolbar has them, the ⋯ menu does not repeat them', async ({ page, env, size: vp }) => {
  test.skip(vp.width < 1000, 'wide layouts')
  await openWeb(page, '/')
  const wtb = page.locator('.wtb')
  const omni = wtb.getByTestId('omnibox').getByRole('textbox')
  await omni.click(); await omni.fill(base + '/two'); await omni.press('Enter')
  await expect(page.locator('.bs-tab', { hasText: 'Page Two' })).toBeVisible()
  const id = await guestId(env, `${base}/two`)
  await sendKey(env, id, '[', ['meta']) // the page has focus
  await expect(page.locator('.bs-tab', { hasText: 'Page One' })).toBeVisible()
  await sendKey(env, await guestId(env, `${base}/`), ']', ['meta'])
  await expect(page.locator('.bs-tab', { hasText: 'Page Two' })).toBeVisible()
  await app(page)
  await page.keyboard.press(`${MOD}+BracketLeft`)
  await expect(page.locator('.bs-tab', { hasText: 'Page One' })).toBeVisible()
  const bar = page.locator('.stage-item[data-kind="web"]:not(.kept) .wtb')
  await expect(bar.getByRole('button', { name: 'Forward', exact: true })).toBeEnabled() // there is a page to go forward to after ⌘[
  await expect(bar.getByRole('button', { name: 'Back', exact: true })).toBeVisible()
  await bar.getByRole('button', { name: 'More', exact: true }).click()
  const menu = page.getByRole('menu', { name: 'More' })
  await expect(menu.getByRole('menuitem', { name: /^Find in page/ })).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: /^(Back|Forward)/ })).toHaveCount(0)
  await page.keyboard.press('Escape')
  // outside web tabs they do nothing
  await page.keyboard.press(`${MOD}+t`)
  await expect(page.getByTestId('newtab')).toBeVisible()
  await page.keyboard.press(`${MOD}+BracketLeft`)
  await expect(page.getByTestId('newtab')).toBeVisible()
})

test('the other keys: ⌘N is a New tab, ⌘K the palette, ⌘F nothing; ⌘⇧I Details, ⌘⇧E the Library tab, ⌘⇧C a coding session, ⌘⌥⇧D Dev mode; ⌘B hides the sidebar', async ({ page, size: vp }) => {
  test.skip(vp.width < 1000, 'wide layouts')
  await app(page)
  await page.keyboard.press(`${MOD}+n`)
  await expect(page.getByTestId('newtab')).toBeVisible()
  await page.keyboard.press(`${MOD}+k`)
  await expect(page.getByRole('dialog', { name: 'Open anything' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.keyboard.press(`${MOD}+f`)
  await expect(page.getByRole('dialog', { name: 'Open anything' })).toHaveCount(0)
  await page.keyboard.press(`${MOD}+b`)
  await expect(html(page)).toHaveAttribute('data-rail-hidden', /.*/) // ⌘B hides the sidebar again
  await page.keyboard.press(`${MOD}+b`)
  await expect(html(page)).not.toHaveAttribute('data-rail-hidden', /.*/)
  await page.keyboard.press(`${MOD}+Shift+i`)
  await expect(page.locator('.bs-tab', { hasText: 'Details' })).toBeVisible()
  await page.keyboard.press(`${MOD}+Shift+e`)
  await expect(page.locator('.bs-tab', { hasText: 'Library' })).toBeVisible()
  await page.keyboard.press(`${MOD}+Shift+c`)
  await expect(page.locator('.bs-tab', { hasText: 'Coding' })).toBeVisible()
  const dev = () => page.evaluate(() => document.documentElement.hasAttribute('data-dev'))
  const was = await dev()
  await page.keyboard.press(`${MOD}+Alt+Shift+d`)
  await expect.poll(dev).toBe(!was)
  await page.keyboard.press(`${MOD}+Alt+Shift+d`)
  await expect.poll(dev).toBe(was)
  // the cheat sheet says the same
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()) // the new Coding tab focuses its composer, which would take the ?
  await page.keyboard.press('Shift+?')
  const sheet = page.locator('.cheat')
  await expect(sheet).toBeVisible()
  for (const t of ['Chat only', 'Split', 'Full', 'Reopen the last closed tab', 'Next / previous tab, in strip order']) await expect(sheet).toContainText(t)
  for (const t of ['focus page', 'Focus page', 'side panel', 'Recent Bots', 'Hide panel']) await expect(sheet).not.toContainText(t)
})

test('a narrow window entering Full stays narrow, keeps the sidebar and never shows the cramped strip', async ({ page, env, size: vp }) => {
  test.skip(vp.width >= 1000, 'the 900px project')
  await openWeb(page, '/')
  const stage = page.locator('.chat-stage')
  await expect(stage).toHaveAttribute('data-narrow', 'true')
  for (const [k, want] of [['3', 'full'], ['1', 'hidden'], ['3', 'full'], ['2', 'full']] as const) {
    await app(page)
    await page.keyboard.press(`${MOD}+Alt+${k}`)
    await expect(stage).toHaveAttribute('data-narrow', 'true') // measured on the window: a layout change can't flip it
    if (want !== 'hidden') expect(await currentLayout(page)).toBe(want) // a narrow window has no Split: Split shows as Full
    await expect(page.locator('.cs-chat.strip')).toHaveCount(0)
    await expect(html(page)).not.toHaveAttribute('data-rail-hidden', /.*/)
    expect((await railBox(page))!.width).toBeGreaterThan(40)
  }
  await app(page)
  await page.keyboard.press(`${MOD}+Shift+b`); await page.keyboard.press(`${MOD}+Shift+b`)
  await expect(stage).toHaveAttribute('data-narrow', 'true')
  // the Bot name goes back to the chat (Chat only) when the Stage has the window
  await page.keyboard.press(`${MOD}+Alt+3`)
  await expect(page.locator('.cs-chat')).toBeHidden()
  await page.locator('.top-rail [data-testid="chat-identity"]').click()
  await expect.poll(() => currentLayout(page)).toBe('hidden')
  await expect(page.locator('.cs-chat')).toBeVisible()
  // a wide window is not narrow
  await resize(env, 1100, 700)
  await expect(stage).not.toHaveAttribute('data-narrow', /.*/)
})

test('screenshots: Split, Full and Chat only at 1440 and 900', async ({ page, env, size: vp }) => {
  test.skip(vp.width < 1000 || process.env.LAYOUT_SHOTS !== '1', 'set LAYOUT_SHOTS=1 (large project) to write them')
  mkdirSync(SHOTS, { recursive: true })
  await openWeb(page, '/'); await openWeb(page, '/two')
  for (const [w, h] of [[1440, 900], [900, 700]] as const) {
    await resize(env, w, h)
    for (const [k, name] of [['2', 'split'], ['3', 'full'], ['1', 'chat-only']] as const) {
      await app(page)
      await page.keyboard.press(`${MOD}+Alt+${k}`)
      await page.waitForTimeout(600)
      await page.screenshot({ path: `${SHOTS}/${w}-${name}.png` })
      if (name === 'full') { await page.locator('.top-rail [data-testid="chat-identity"]').click(); await page.waitForTimeout(500); await page.screenshot({ path: `${SHOTS}/${w}-full-chat-open.png` }); await page.locator('.top-rail [data-testid="chat-identity"]').click() }
    }
  }
})
