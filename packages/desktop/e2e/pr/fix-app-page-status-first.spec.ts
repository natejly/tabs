import { mkdirSync } from 'node:fs'
import type { Locator, Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { shotPath } from '../shot'
import { enableDevMode, openSettingsPage } from '../settingsNav'

// Never click Connect/Add account/Start/Build/Turn on access here: status is mocked, nothing real is touched.
const out = shotPath('fix-app-page-status-first')
const top = (page: Page) => page.evaluate(() => { document.querySelector('.settings-body')!.scrollTop = 0 })
// viewport shot at scrollTop 0 (an element shot of the tall scroller content came out clipped)
const shot = async (page: Page, name: string) => { await top(page); mkdirSync(out, { recursive: true }); await page.screenshot({ path: `${out}/${test.info().project.name}-${name}.png` }) }

// page.route fulfills come back as status 0 in this Electron renderer, so stub window.fetch instead (the page reloads between tests, which drops it).
const stubGet = (page: Page, path: string, make: string) => page.evaluate(([p, m]) => {
  const w = window as unknown as { __stubs?: Record<string, (r: Response | null) => Promise<unknown>>; fetch: typeof fetch }
  if (!w.__stubs) {
    w.__stubs = {}
    const orig = w.fetch.bind(w)
    w.fetch = async (input, init) => {
      const u = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const k = Object.keys(w.__stubs!).find((x) => new URL(u).pathname === x)
      if (!k || (init?.method ?? 'GET') !== 'GET') return orig(input, init)
      const real = await orig(input, init)
      return new Response(JSON.stringify(await w.__stubs![k]!(real)), { status: 200, headers: { 'content-type': 'application/json' } })
    }
  }
  w.__stubs[p!] = new Function('res', `return (${m})(res)`) as never
}, [path, make] as const)

async function openSettings(page: Page, tab: string) {
  const nav = page.getByRole('button', { name: 'Settings', exact: true })
  if (await nav.isVisible()) await nav.click()
  await openSettingsPage(page, tab)
}

test('app pages show their status view before Used by', async ({ page }) => {
  await openSettings(page, 'Advanced')
  await enableDevMode(page) // the built-in feature cards are Dev mode, on Engines & Macs
  await openSettingsPage(page, 'Engines & Macs')
  await page.getByRole('button', { name: /Your Chrome/ }).first().click()
  const chrome = page.getByRole('region', { name: 'Chrome connection', exact: true })
  await expect(chrome).toBeVisible()
  await expect(page.getByRole('region', { name: 'Used by', exact: true })).toHaveCount(0) // Used by moved onto the Bot (Apps this Bot can use)
  const avail = page.getByRole('region', { name: 'Availability', exact: true })
  expect(await chrome.evaluate((a, b) => !!(a.compareDocumentPosition(b!) & Node.DOCUMENT_POSITION_FOLLOWING), await avail.elementHandle()), 'status before Availability').toBe(true)
  expect((await chrome.boundingBox())!.y).toBeLessThan((await avail.boundingBox())!.y)
  await top(page) // the F17 claim: the status row is on screen with no scrolling
  const vp = page.viewportSize() ?? await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
  const st = (await chrome.getByRole('status').first().boundingBox())!
  expect(st.y).toBeGreaterThanOrEqual(0); expect(st.y + st.height).toBeLessThanOrEqual(vp.height)
  await shot(page, 'your-chrome')

  // Google's view shows even before an account exists (showWhenNotReady)
  await page.getByRole('button', { name: 'Apps', exact: true }).first().click()
  await openSettingsPage(page, 'Connections')
  await page.getByRole('button', { name: /Google Workspace/ }).first().click()
  const accounts = page.getByRole('region', { name: 'Accounts', exact: true })
  await expect(accounts).toBeVisible()
})

test('a Connect footer sits inside its card on the Apps list', async ({ page }) => {
  // Force Google to need a connection; the connect target is the app's own page so even a stray click is harmless.
  await stubGet(page, '/api/plugins/manage', `async (res) => (await res.json()).map((r) => (r.id === 'google' ? { ...r, state: 'needs_connection', connect: { kind: 'open', target: 'app' } } : r))`)
  await openSettings(page, 'Apps')
  const btn = page.getByRole('button', { name: 'Add account', exact: true })
  await expect(btn).toBeVisible()
  const cell = page.locator('.app-cell').filter({ has: btn })
  const [b, c] = [(await btn.boundingBox())!, (await cell.boundingBox())!]
  expect(b.x).toBeGreaterThanOrEqual(c.x); expect(b.y).toBeGreaterThanOrEqual(c.y)
  expect(b.x + b.width).toBeLessThanOrEqual(c.x + c.width); expect(b.y + b.height).toBeLessThanOrEqual(c.y + c.height)
  const bg = (l: Locator) => l.evaluate((e) => getComputedStyle(e).backgroundColor)
  expect(await bg(cell)).not.toBe('rgba(0, 0, 0, 0)')
  expect(await bg(cell.locator('> .app-card'))).toBe('rgba(0, 0, 0, 0)')
  await cell.locator('> .app-card').hover()
  expect(await bg(cell.locator('> .app-card')), 'inner card stays clear on hover').toBe('rgba(0, 0, 0, 0)')
  const rest = await bg(page.locator('.app-grid > .app-card').first())
  await expect.poll(() => bg(cell), { message: 'the whole cell takes the hover colour' }).not.toBe(rest) // the background transitions: read it once it has settled
  // not shorter than the tallest card in its grid row
  const row = await page.locator('.app-grid').first().evaluate((g, y) => Math.max(...[...g.children].map((k) => k.getBoundingClientRect()).filter((r) => Math.abs(r.top - y) < 2).map((r) => r.height)), c.y)
  expect(c.height).toBeGreaterThanOrEqual(row - 1)
  await page.mouse.move(0, 0)
  await shot(page, 'apps-list')
})

const RT = { id: 'docker', label: 'Docker', installed: true, running: false }
const status = (o: object = {}) => ({ runtimes: [RT], chosen: 'docker', starting: false, install: { how: 'brew', label: 'Install Docker', state: 'idle' }, image: { state: 'idle', tag: 't', lines: [] }, arch: 'arm64', ...o })
type Ts = { installed: boolean; connected: boolean; funnel: boolean; serveUrl?: string }

test('System: off is gray, real faults stay red', async ({ page, env }) => {
  let ts: Ts = { installed: true, connected: true, funnel: false }
  const setBox = (v: object) => stubGet(page, '/api/setup/box', `async () => (${JSON.stringify(v)})`)
  const CH = 'desktop:tailscaleStatus'
  await env.app.evaluate(({ ipcMain }, ch) => {
    const m = (ipcMain as unknown as { _invokeHandlers?: Map<string, unknown> })._invokeHandlers
    ;(globalThis as Record<string, unknown>).__origTs = m?.get(ch)
  }, CH)
  const setTs = (v: Ts) => env.app.evaluate(({ ipcMain }, [ch, val]) => { ipcMain.removeHandler(ch as string); ipcMain.handle(ch as string, () => val) }, [CH, v] as const)
  try {
    const dotOf = (t: string) => page.locator('.field').filter({ hasText: t }).locator('.dot').first()
    const color = (l: Locator) => l.evaluate((e) => getComputedStyle(e).backgroundColor)
    const reference = (cls: string) => page.evaluate((c) => { const d = document.createElement('span'); d.className = `dot ${c}`; document.body.append(d); const v = getComputedStyle(d).backgroundColor; d.remove(); return v }, cls)
    const reopen = async () => { await openSettingsPage(page, 'Models'); await openSettingsPage(page, 'Engines & Macs') }
    await setTs(ts); await setBox(status())
    await openSettings(page, 'Advanced')
    await enableDevMode(page)
    await openSettingsPage(page, 'Engines & Macs') // the setup checklist (Container runtime) is on Engines & Macs
    const idle = await reference('idle'), bad = await reference('bad')
    expect(idle).not.toBe(bad)

    // off / not running / waiting: gray
    await expect(page.getByText('Docker is not running')).toBeVisible()
    await expect(page.getByText('Waiting for the step above')).toBeVisible()
    await expect(page.getByRole('region', { name: 'Setup' }).getByText('Off', { exact: true })).toBeVisible() // General also has Voice selects with an Off option
    for (const t of ['Bot computers', 'Bot computer setup', 'Phone access']) expect(await color(dotOf(t)), t).toBe(idle)
    await shot(page, 'system')

    // not installed / not connected Tailscale: gray too
    for (const v of [{ installed: false, connected: false, funnel: false }, { installed: true, connected: false, funnel: false }]) {
      await setTs(v); await reopen()
      await expect(page.getByText(v.installed ? 'Tailscale is not connected' : 'Tailscale is not installed')).toBeVisible()
      expect(await color(dotOf('Phone access'))).toBe(idle)
    }

    // real faults: red
    await setBox(status({ startError: 'Docker failed to start' })); await reopen()
    await expect(page.getByText('Docker failed to start')).toBeVisible()
    expect(await color(dotOf('Bot computers'))).toBe(bad)
    await setBox(status({ runtimes: [{ ...RT, running: true }], image: { state: 'error', tag: 't', lines: [], error: 'build failed' } })); await reopen()
    await expect(page.getByText('build failed')).toBeVisible()
    expect(await color(dotOf('Bot computer setup'))).toBe(bad)

    // Stop all (throwaway server): Stopped is gray, then Resume
    await openSettingsPage(page, 'Safety') // Stop all is in the Stop everything section
    const sys = page.locator('[data-setting="health.kill-switch"]'), stop = sys.getByRole('button', { name: 'Stop all', exact: true })
    await stop.click()
    try {
      await expect(sys.getByText('Stopped', { exact: true })).toBeVisible()
      expect(await color(dotOf('Stopped'))).toBe(idle)
      await shot(page, 'system-stopped')
    } finally {
      await sys.getByRole('button', { name: 'Resume', exact: true }).click()
      await expect(stop).toBeVisible()
    }
  } finally {
    await env.app.evaluate(({ ipcMain }, ch) => {
      ipcMain.removeHandler(ch)
      const orig = (globalThis as Record<string, unknown>).__origTs as { handler?: unknown } | Function | undefined
      const fn = typeof orig === 'function' ? orig : (orig as { handler?: Function } | undefined)?.handler
      if (fn) ipcMain.handle(ch, fn as never)
    }, CH)
  }
})
