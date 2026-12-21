import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { shotPath } from '../shot'

// LG-RAIL round 4: the variants the round 3 review found missing, at the minimum window (760 x 480) and a narrow-and-short one, with the load notice forced on:
// glass-light, glass-dark with Increase Contrast, glass-dark with Reduce Transparency, and solid-dark as the baseline.
// Playwright only (no native-Mac capture tool): the media features are emulated through the page's own CDP session; the notice is a stubbed /api/health/pressure answer.

const PRESSURE = { machines: [{ machineId: 'm1', label: 'This Mac', local: true, issues: [{ kind: 'cpu', level: 'warn', label: 'Machine overloaded' }], heaviest: [], memFreePct: 40, diskFreeGb: 100, cpuLoad: 3, at: 0 }], roomy: [] }

const resize = async (app: ElectronApplication, w: number, h: number) => {
  await app.evaluate(({ BrowserWindow }, [a, b]) => { BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!.setContentSize(a!, b!) }, [w, h])
}

type Variant = { name: string; theme: 'light' | 'dark'; glass: boolean; media: { name: string; value: string }[] }
const VARIANTS: Variant[] = [
  { name: 'glass-light', theme: 'light', glass: true, media: [] },
  { name: 'glass-dark-increase-contrast', theme: 'dark', glass: true, media: [{ name: 'prefers-contrast', value: 'more' }] },
  { name: 'glass-dark-reduce-transparency', theme: 'dark', glass: true, media: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] },
  { name: 'solid-dark', theme: 'dark', glass: false, media: [] },
]

for (const v of VARIANTS) {
  for (const [label, w, h] of [['minimum', 760, 480], ['narrow-short', 900, 520]] as const) {
    test(`rail with the notice on, ${v.name}, ${label}`, async ({ page, env }) => {
      await fetch(`${env.url}/api/settings`, { method: 'PUT', headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ ...(await (await fetch(`${env.url}/api/settings`, { headers: { authorization: `Bearer ${env.token}` } })).json() as object), theme: v.theme }) })
      await page.addInitScript((p) => {
        const orig = window.fetch.bind(window)
        window.fetch = async (input, init) => {
          const u = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
          if (new URL(u, location.href).pathname === '/api/health/pressure') return new Response(JSON.stringify(p), { status: 200, headers: { 'content-type': 'application/json' } })
          return orig(input, init)
        }
      }, PRESSURE)
      await page.reload()
      await resize(env.app, w, h)
      await expect.poll(() => page.evaluate(() => innerHeight)).toBeLessThanOrEqual(h + 2)
      await page.evaluate((g) => document.documentElement.classList.toggle('glass', g), v.glass)
      await (await page.context().newCDPSession(page)).send('Emulation.setEmulatedMedia', { features: v.media }) // always: the window is shared by the tests of a worker, so an earlier variant's emulation must be cleared
      await expect(page.locator('.rail .rail-bot').first()).toBeVisible()
      const tile = page.locator('.rail [data-testid="host-pressure"] button')
      await expect(tile).toBeVisible({ timeout: 20_000 })
      await page.evaluate((g) => document.documentElement.classList.toggle('glass', g), v.glass) // after start-up: the app sets html.glass itself while it loads and would undo an earlier toggle
      if (v.media.length) expect(await page.evaluate((m) => matchMedia(`(${m.name}: ${m.value})`).matches, v.media[0]!), `${v.name}: the media feature is on`).toBe(true)

      const b = await page.evaluate(() => {
        const r = (el: Element) => { const x = el.getBoundingClientRect(); return { x: x.x, y: x.y, w: x.width, h: x.height } }
        const rail = document.querySelector('.rail')!
        return { win: { w: innerWidth, h: innerHeight }, rail: r(rail), list: r(rail.querySelector('.rail-scroll')!), controls: [...rail.querySelectorAll('.rail-nav button, .hp-rail button')].filter((e) => (e as HTMLElement).offsetParent).map((e) => ({ name: e.getAttribute('aria-label') ?? e.className, ...r(e) })) }
      })
      expect(b.controls.length).toBeGreaterThan(2)
      for (const c of b.controls) {
        expect(c.x >= -0.5 && c.y >= -0.5 && c.x + c.w <= b.win.w + 0.5 && c.y + c.h <= b.win.h + 0.5, `${v.name} ${label}: ${c.name} inside the window`).toBe(true)
        expect(c.x >= b.rail.x - 0.5 && c.x + c.w <= b.rail.x + b.rail.w + 0.5, `${v.name} ${label}: ${c.name} inside the rail's width`).toBe(true)
        expect(c.y >= b.list.y + b.list.h - 0.5, `${v.name} ${label}: ${c.name} below the Bot list`).toBe(true)
      }
      if (v.glass) await expect(page.locator('html')).toHaveClass(/\bglass\b/); else await expect(page.locator('html')).not.toHaveClass(/\bglass\b/) // the variant really is what its name says
      await expect(page.getByText('Starting Tabs…')).toHaveCount(0) // the start-up veil dims the whole window after a reload: shoot only once it is gone
      await page.waitForTimeout(400)
      await page.screenshot({ path: shotPath('lg-rail', 'r4', `${v.name}-${label}-window.png`) })
      await page.screenshot({ path: shotPath('lg-rail', 'r4', `${v.name}-${label}-rail.png`), clip: { x: 0, y: 0, width: Math.min(b.rail.w + 40, 200), height: b.rail.y + b.rail.h } })
    })
  }
}
