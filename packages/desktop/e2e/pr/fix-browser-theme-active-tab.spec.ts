import { expect, test } from '../fixtures'
import { createServer, type Server } from 'node:http'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { openNewTab, gotoUrl, openStagePanel } from '../stage'
import { shotPath } from '../shot'

// The app's theme reaches the browser surfaces (web content's prefers-color-scheme, the Bot page backdrop), and the selected tab stands out from the rest.
let srv: Server, port = 0
test.beforeAll(async () => {
  srv = createServer((req, res) => {
    res.setHeader('content-type', 'text/html')
    // A page that opts into dark (meta color-scheme + a dark media query); the plain probe below sets neither.
    if (req.url?.startsWith('/optin')) { res.end('<title>optin</title><meta name="color-scheme" content="light dark"><style>@media (prefers-color-scheme: dark){body{background:#111;color:#eee}}</style><body>opt-in page</body>'); return }
    // The page reports the scheme it sees in its title, so the test reads it from the tab strip.
    res.end('<title>x</title><script>const t=()=>document.title="scheme-"+(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light");t();matchMedia("(prefers-color-scheme: dark)").addEventListener("change",t)</script><body>scheme probe</body>')
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })

const lum = (c: string) => { const m = c.match(/[\d.]+/g)!.map(Number); const f = (v: number) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4 }; return 0.2126 * f(m[0]!) + 0.7152 * f(m[1]!) + 0.0722 * f(m[2]!) }
const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05) }
const alpha = (c: string) => { const m = c.match(/[\d.]+/g)!; return m.length > 3 ? Number(m[3]) : 1 }

test('the selected tab is clearly stronger than an unselected one', async ({ page, theme }) => {
  test.setTimeout(120_000)
  mkdirSync(shotPath('browser-theme'), { recursive: true })
  await page.locator('.rail').waitFor()
  await openStagePanel(page, 'Details') // one tab; the New tab is the second and the selected one
  await openNewTab(page)
  const strip = page.locator('.top-rail .bs-list')
  await expect(strip.locator('.bs-tab')).toHaveCount(2)
  const on = strip.locator('.bs-tab.on').first(), off = strip.locator('.bs-tab:not(.on)').first()
  const px = (l: typeof on) => l.evaluate((el) => {
    const cs = getComputedStyle(el), t = el.querySelector('.bs-title') ?? el, tc = getComputedStyle(t)
    return { bg: cs.backgroundColor, color: tc.color, weight: Number(tc.fontWeight), h: el.getBoundingClientRect().height, rail: getComputedStyle(document.querySelector('.top-rail')!).backgroundColor }
  })
  await page.mouse.move(700, 500) // no hover on a resting tab while measuring
  const [a, i] = [await px(on), await px(off)]
  await page.screenshot({ path: shotPath('browser-theme', `tabs-${process.env.SHOT_TAG ?? 'after'}-${theme}.png`), clip: { x: 0, y: 0, width: 1000, height: 120 } })
  // Not colour alone: the selected tab is filled (the resting one is not), taller, and heavier.
  // With Liquid Glass on (LG-TABS, DECISIONS "Rail and tabs" item 4) the selected tab is a raised translucent glass pill, marked by its fill, sheen and keyline, at the same height and weight as its neighbours.
  const glass = await page.evaluate(() => document.documentElement.classList.contains('glass'))
  if (glass) {
    expect(alpha(a.bg), 'selected tab has a glass fill').toBeGreaterThan(0.05)
    expect(alpha(i.bg), 'resting tab is not filled').toBeLessThan(alpha(a.bg))
    expect(await on.evaluate((el) => getComputedStyle(el).outlineStyle + ' ' + getComputedStyle(el).backgroundImage.startsWith('linear-gradient'))).toBe('solid true')
  } else {
    expect(alpha(a.bg), 'selected tab has a fill').toBeGreaterThan(0.8)
    expect(alpha(i.bg), 'resting tab is far less filled').toBeLessThan(alpha(a.bg) - 0.5)
    expect(a.h).toBeGreaterThan(i.h)
    expect(a.weight).toBeGreaterThan(i.weight)
  }
  // Text: full strength on the selected tab, and dimmer on the resting one, still readable.
  // A translucent glass fill is composited over the window's --bg first (vibrancy sits under that, so this is the plain-surface case).
  const under = await page.evaluate(() => { const p = document.createElement('div'); p.style.background = 'var(--bg)'; document.body.appendChild(p); const c = getComputedStyle(p).backgroundColor; p.remove(); return c })
  const flat = (fg: string, bg: string) => { const f = fg.match(/[\d.]+/g)!.map(Number), b = bg.match(/[\d.]+/g)!.map(Number), al = f.length > 3 ? f[3]! : 1; return `rgb(${[0, 1, 2].map((k) => Math.round(f[k]! * al + b[k]! * (1 - al))).join(',')})` }
  expect(ratio(a.color, glass ? flat(a.bg, under) : a.bg), 'selected text AA').toBeGreaterThanOrEqual(4.5)
  expect(lum(a.color), 'selected text is the stronger').not.toBeCloseTo(lum(i.color), 2)
  // The indicator is distinct from hover.
  await off.hover()
  const hov = await px(off)
  expect(hov.bg).not.toBe(a.bg)
  expect(await on.locator('.bs-body, [role="tab"]').first().evaluate((el) => !!el.closest('.bs-tab.on'))).toBe(true)
})

// LG-TABS round 5: Liquid Glass is on by default, so the test above takes the glass branch. This one forces glass off and holds the 12-19 look: opaque, taller, heavier selected tab.
test('glass off: the selected tab is opaque, taller and heavier than a resting one', async ({ page }) => {
  test.setTimeout(120_000)
  await page.locator('.rail').waitFor()
  await openStagePanel(page, 'Details')
  await openNewTab(page)
  const strip = page.locator('.top-rail .bs-list')
  await expect(strip.locator('.bs-tab')).toHaveCount(2)
  await page.evaluate(() => document.documentElement.classList.remove('glass'))
  const on = strip.locator('.bs-tab.on').first(), off = strip.locator('.bs-tab:not(.on)').first()
  const px = (l: typeof on) => l.evaluate((el) => { const cs = getComputedStyle(el), tc = getComputedStyle(el.querySelector('.bs-title') ?? el); return { bg: cs.backgroundColor, weight: Number(tc.fontWeight), h: el.getBoundingClientRect().height } })
  await page.mouse.move(700, 500)
  await expect.poll(async () => alpha((await px(on)).bg), { message: 'the colour transition after glass goes off has ended' }).toBeGreaterThan(0.8)
  const [a, i] = [await px(on), await px(off)]
  expect(alpha(a.bg), 'selected tab has a fill').toBeGreaterThan(0.8)
  expect(alpha(i.bg), 'resting tab is far less filled').toBeLessThan(alpha(a.bg) - 0.5)
  expect(a.h).toBeGreaterThan(i.h)
  expect(a.weight).toBeGreaterThan(i.weight)
})

test('web content follows the app theme, live', async ({ page, env, theme }) => {
  test.setTimeout(120_000)
  await page.locator('.rail').waitFor()
  await openNewTab(page)
  await gotoUrl(page, `http://127.0.0.1:${port}/`)
  // Playwright pins every page (the shell and each <webview>) to a light scheme; hand it back to the app (nativeTheme) so the test sees what a person would.
  const release = async () => { for (const p of page.context().pages()) await p.emulateMedia({ colorScheme: null }).catch(() => {}) }
  const want = (t: string) => `scheme-${t === 'light' ? 'light' : 'dark'}`
  const tab = () => page.locator('.top-rail .bs-tab.on')
  await expect(async () => { await release(); await expect(tab()).toContainText(want(theme), { timeout: 2500 }) }).toPass({ timeout: 30_000 })
  // A page that never opted into dark keeps Chrome's white canvas with readable text, in either theme; one that opted in follows the app.
  const corner = async () => { // luminance (0-255) of a pixel near the bottom-right of the shown page: empty canvas, not text
    await page.waitForTimeout(500)
    const box = await page.locator('webview.web-view').last().evaluate((el) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.bottom - 60, w: innerWidth } })
    const png = await page.screenshot()
    return env.app.evaluate(({ nativeImage }, [buf, x, y, w]) => {
      const img = nativeImage.createFromBuffer(Buffer.from(buf as string, 'base64')); const { width } = img.getSize(); const k = width / (w as number); const b = img.toBitmap(); const o = (Math.round((y as number) * k) * width + Math.round((x as number) * k)) * 4
      return (b[o]! + b[o + 1]! + b[o + 2]!) / 3
    }, [png.toString('base64'), box.x, box.y, box.w] as const)
  }
  await page.screenshot({ path: shotPath('browser-theme', `webpage-plain-${theme}.png`) })
  const plain = await corner()
  expect(plain, 'a plain page keeps a white canvas in this theme').toBeGreaterThan(200)
  // Flip the app theme through settings: the page sees the new scheme without a reload of the tab.
  const other = theme === 'light' ? 'dark' : 'light'
  const hdr = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const st = await (await fetch(`${env.url}/api/settings`, { headers: hdr })).json() as Record<string, unknown>
  await fetch(`${env.url}/api/settings`, { method: 'PUT', headers: hdr, body: JSON.stringify({ ...st, theme: other }) })
  await page.evaluate(() => window.dispatchEvent(new Event('focus'))) // the app re-reads settings when the window comes back
  await expect.poll(() => page.locator('html').getAttribute('data-theme'), { timeout: 15_000 }).toBe(other)
  await expect(async () => { await release(); await expect(tab()).toContainText(want(other), { timeout: 2500 }) }).toPass({ timeout: 15_000 })
  expect(await corner(), 'a plain page stays white after the flip too').toBeGreaterThan(200)
  // After the flip, a page that opted in follows the new app theme.
  await gotoUrl(page, `http://127.0.0.1:${port}/optin`)
  await expect(page.locator('.top-rail .bs-tab.on')).toContainText('optin', { timeout: 15_000 })
  await expect(async () => { await release(); expect((await corner() > 128) ? 'light' : 'dark').toBe(other === 'light' ? 'light' : 'dark') }).toPass({ timeout: 20_000 })
  await page.screenshot({ path: shotPath('browser-theme', `webpage-optin-${other}.png`) })
})

test('the Bot page stage and its empty state use the theme tokens', async ({ page, env, theme }) => {
  test.setTimeout(180_000)
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const call = async (m: string, p: string, body?: unknown) => { const r = await fetch(env.url + p, { method: m, headers: auth, body: body === undefined ? undefined : JSON.stringify(body) }); if (!r.ok) throw new Error(`${m} ${p} ${r.status} ${await r.text()}`); return r.json() as Promise<any> }
  const id = (await call('GET', '/api/agents')).find((b: { name: string }) => b.name === 'Bot 05').id
  await call('PUT', '/api/plugins/boathouse-browser/enabled', { enabled: true })
  const a = (await call('GET', '/api/agents')).find((b: { id: string }) => b.id === id)
  await call('PATCH', `/api/agents/${id}`, { plugins: [...new Set([...(a.plugins ?? []), 'boathouse-browser'])] })
  const script = JSON.parse(readFileSync(env.fakeScript, 'utf8'))
  writeFileSync(env.fakeScript, JSON.stringify({ ...script, 'bt-open': { match: 'bt open the page', steps: [{ tool: 'tool_search', input: { query: 'boathouse_browser' } }, { tool: 'boathouse_browser', input: { action: 'tab_new', url: `http://127.0.0.1:${port}/` } }] } }))
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator(`.rail .rail-bot[data-id="${id}"]`).click()
  await page.locator('.cs-chat').waitFor()
  await call('POST', '/api/sendPrompt', { agentId: id, messageId: crypto.randomUUID(), text: 'bt open the page' })
  const t0 = Date.now()
  for (;;) { // a loopback address is never pre-trusted: approve it, then wait for the run to end
    for (const ap of await call('GET', '/api/approvals')) await call('POST', `/api/approvals/${ap.approvalId}/resolve`, { resolution: 'allow-once', actionHash: ap.actionHash }).catch(() => {})
    const st = (await call('GET', '/api/agents')).find((b: { id: string }) => b.id === id).status
    if (st === 'idle' && Date.now() - t0 > 1500) break
    if (Date.now() - t0 > 60_000) throw new Error('the run did not finish')
    await new Promise((r) => setTimeout(r, 400))
  }
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await page.locator('.top-rail .bs-tab[data-kind="botweb"] [role="tab"]').first().click({ timeout: 20_000 })
  const stage = page.locator('.bt-stage')
  await stage.waitFor({ state: 'attached' })
  const r = await stage.evaluate((el) => ({ bg: getComputedStyle(el).backgroundColor, rail: getComputedStyle(document.documentElement).getPropertyValue('--bg-sunk').trim() }))
  await page.screenshot({ path: shotPath('browser-theme', `botpage-${theme}.png`) })
  expect(lum(r.bg) < 0.2, `the Bot page backdrop is ${theme === 'light' ? 'light' : 'dark'}`).toBe(theme !== 'light')
  // The empty state's text, on the same backdrop (probed with the page's own classes: the state itself only shows with no page open).
  const t = await stage.evaluate((el) => {
    const d = document.createElement('div'); d.className = 'bt-empty inner'; d.innerHTML = '<strong>t</strong><p>p</p>'; el.appendChild(d)
    const o = { strong: getComputedStyle(d.querySelector('strong')!).color, p: getComputedStyle(d.querySelector('p')!).color }; d.remove(); return o
  })
  expect(ratio(t.strong, r.bg)).toBeGreaterThanOrEqual(4.5)
  expect(ratio(t.p, r.bg)).toBeGreaterThanOrEqual(4.5)
})
