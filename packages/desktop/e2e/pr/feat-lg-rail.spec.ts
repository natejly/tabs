import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { shotPath } from '../shot'

// LG-RAIL round 3: the rail's layout at the app's minimum window size (760 x 480, main/window.ts), wide and short, glass and solid, with the load notice forced on.
// The notice comes from a stubbed /api/health/pressure answer (sessionStorage, read by an init script that wraps fetch), never from real machine load.

const PRESSURE = { machines: [{ machineId: 'm1', label: 'This Mac', local: true, issues: [{ kind: 'cpu', level: 'warn', label: 'Machine overloaded' }], heaviest: [], memFreePct: 40, diskFreeGb: 100, cpuLoad: 3, at: 0 }], roomy: [] }

const resize = async (app: ElectronApplication, w: number, h: number) => {
  await app.evaluate(({ BrowserWindow }, [a, b]) => { BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!.setContentSize(a!, b!) }, [w, h])
}
const setGlass = (page: Page, on: boolean) => page.evaluate((v) => document.documentElement.classList.toggle('glass', v), on)

type Box = { name: string; x: number; y: number; w: number; h: number }
/** The rail's parts and every control in its foot, as boxes. */
const boxes = (page: Page) => page.evaluate((): { win: { w: number; h: number }; rail: Box; parts: Box[]; controls: Box[]; active: Box | null; list: Box } => {
  const r = (el: Element, name: string): Box => { const b = el.getBoundingClientRect(); return { name, x: b.x, y: b.y, w: b.width, h: b.height } }
  const rail = document.querySelector('.rail')!
  const list = rail.querySelector('.rail-scroll')!
  const parts = [...rail.querySelectorAll(':scope > .rail-scroll, :scope > .rail-sites-dock:not(:empty), :scope > .hp-rail, :scope > .rail-nav')].map((e) => r(e, e.className))
  const controls = [...rail.querySelectorAll('.rail-nav .rail-tile, .rail-nav .ui-btn, .rail-nav button, .hp-rail button')].filter((e) => (e as HTMLElement).offsetParent).map((e) => r(e, e.getAttribute('aria-label') ?? e.className))
  const act = list.querySelector('.rail-tile.active')
  return { win: { w: innerWidth, h: innerHeight }, rail: r(rail, 'rail'), parts, controls, active: act ? r(act, 'active') : null, list: r(list, 'list') }
})
/** How much of the active Bot tile's height lies outside the list's clipped box (0 = the whole tile shows). The active tile must exist. */
const visibleHeight = (page: Page) => page.evaluate(() => {
  const list = document.querySelector('.rail .rail-scroll')!.getBoundingClientRect()
  const act = document.querySelector('.rail .rail-scroll .rail-tile.active')?.getBoundingClientRect()
  if (!act) return { missing: 9999, visible: 0, full: 0 }
  const visible = Math.max(0, Math.min(act.bottom, list.bottom) - Math.max(act.top, list.top))
  return { missing: act.height - visible, visible, full: act.height }
})
const overlap = (a: Box, b: Box) => a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5
const inside = (a: Box, o: { x: number; y: number; w: number; h: number }) => a.x >= o.x - 0.5 && a.y >= o.y - 0.5 && a.x + a.w <= o.x + o.w + 0.5 && a.y + a.h <= o.y + o.h + 0.5

async function check(page: Page, why: string, banner: boolean) {
  const b = await boxes(page)
  const win = { x: 0, y: 0, ...b.win }
  for (const c of b.controls) expect(inside(c, win), `${why}: ${c.name} inside the window ${JSON.stringify(c)}`).toBe(true)
  for (const c of b.controls) expect(c.x >= b.rail.x - 0.5 && c.x + c.w <= b.rail.x + b.rail.w + 0.5, `${why}: ${c.name} inside the rail's width`).toBe(true)
  for (let i = 0; i < b.parts.length; i++) for (let j = i + 1; j < b.parts.length; j++) expect(overlap(b.parts[i]!, b.parts[j]!), `${why}: ${b.parts[i]!.name} overlaps ${b.parts[j]!.name}`).toBe(false)
  for (let i = 0; i < b.controls.length; i++) for (let j = i + 1; j < b.controls.length; j++) expect(overlap(b.controls[i]!, b.controls[j]!), `${why}: ${b.controls[i]!.name} overlaps ${b.controls[j]!.name}`).toBe(false)
  for (const c of b.controls) expect(overlap(c, b.list), `${why}: ${c.name} overlaps the Bot list`).toBe(false)
  expect(b.controls.length, why).toBeGreaterThan(2)
  if (banner) expect(b.controls.some((c) => c.name.includes('Machine overloaded')), `${why}: the notice tile shows`).toBe(true)
  return b
}

for (const [mode, glass] of [['glass', true], ['solid', false]] as const) {
  for (const [label, w, h] of [['minimum window', 760, 480], ['short and wide', 1400, 560], ['large', 1600, 1000]] as const) {
    test(`rail layout, ${mode}, ${label}, notice on and off`, async ({ page, env }) => {
      await page.addInitScript(() => {
        const orig = window.fetch.bind(window)
        window.fetch = async (input, init) => {
          const u = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
          const pr = sessionStorage.getItem('lg-rail-pressure')
          if (pr && new URL(u, location.href).pathname === '/api/health/pressure') return new Response(pr, { status: 200, headers: { 'content-type': 'application/json' } })
          return orig(input, init)
        }
      })
      await page.evaluate(() => sessionStorage.removeItem('lg-rail-pressure'))
      await resize(env.app, w, h)
      await expect.poll(() => page.evaluate(() => innerHeight)).toBeLessThanOrEqual(h + 2)
      await setGlass(page, glass)
      await expect(page.locator('.rail .rail-bot').first()).toBeVisible()

      // the active Bot is in view: open one far down the list
      await page.keyboard.press('ControlOrMeta+k')
      await page.locator('.palette input').fill('Bot 20')
      await page.keyboard.press('Enter')
      await expect(page.locator('.rail-scroll .rail-tile.active')).toHaveCount(1)
      const off = await check(page, `${mode} ${label}`, false)
      expect(off.active, 'an active Bot tile is in the list').not.toBeNull()
      expect(inside(off.active!, off.list), `${mode} ${label}: the active Bot tile is inside the list box`).toBe(true)

      // no visible text under any tile, and the full name is the accessible name
      if (glass) {
        await expect(page.locator('.rail .rail-label')).toHaveCount(0)
        const texts = await page.evaluate(() => [...document.querySelectorAll('.rail .rail-tile.rail-bot, .rail .rail-tile.rail-folder')].map((e) => ({ label: e.getAttribute('aria-label') ?? '', text: (e as HTMLElement).innerText.trim() })))
        expect(texts.length).toBeGreaterThan(0)
        for (const x of texts) { expect(x.label.length).toBeGreaterThan(0); expect(x.text.includes(x.label), `${x.label}: no name inside the tile`).toBe(false) }
      }

      // force the load notice on
      await page.evaluate((p) => sessionStorage.setItem('lg-rail-pressure', JSON.stringify(p)), PRESSURE)
      await page.reload()
      await expect(page.locator('.rail .rail-bot').first()).toBeVisible()
      await setGlass(page, glass)
      const tile = page.locator('.rail [data-testid="host-pressure"] button')
      await expect(tile).toBeVisible({ timeout: 20_000 })
      await expect(tile).toHaveAttribute('aria-label', /Machine overloaded/)
      await check(page, `${mode} ${label} with the notice`, true)
      // the active Bot's whole tile is visible inside the list's clipped area (a sliver must fail), also after the notice took space, and again after a resize
      await expect.poll(async () => (await visibleHeight(page)).missing, { message: `${mode} ${label}: active tile fully visible with the notice` }).toBeLessThanOrEqual(0.5)
      await resize(env.app, w, h + 60)
      await resize(env.app, w, h)
      await expect.poll(async () => (await visibleHeight(page)).missing, { message: `${mode} ${label}: active tile fully visible after a resize` }).toBeLessThanOrEqual(0.5)
      await expect(page.getByText('Starting Tabs…')).toHaveCount(0) // shoot only once the start-up veil is gone
      const rail = await page.locator('.rail').boundingBox()
      const name = `${mode}-${label.replace(/ /g, '-')}`
      await page.screenshot({ path: shotPath('lg-rail', `${name}-window.png`) }) // the test window only, through Playwright
      if (rail) await page.screenshot({ path: shotPath('lg-rail', `${name}-rail.png`), clip: { x: 0, y: 0, width: Math.min(rail.width + 40, 200), height: rail.y + rail.height } })

      // keyboard: the tile can be focused and opens its popover with the full text and the Hide menu
      await tile.focus()
      await page.keyboard.press('Enter')
      const pop = page.getByRole('dialog', { name: /Machine overloaded/ })
      await expect(pop).toBeVisible()
      await expect(pop.getByRole('button', { name: 'Hide this notice' })).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(pop).toHaveCount(0)
    })
  }
}
