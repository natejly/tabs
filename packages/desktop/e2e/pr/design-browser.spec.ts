import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { createServer as createTls, type Server as TlsServer } from 'node:https'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { shotPath } from '../shot'
import { gotoUrl, openNewTab, openStagePanel, showChat } from '../stage'

/**
 * The browser and its sheets, measured: words and buttons stay whole and in line, nothing is said twice, and the address bar never calls a page secure that did not load.
 * Pages are local; every name, address and login is made up.
 */
test.describe.configure({ timeout: 150_000 })
type Env = { url: string; token: string; app: ElectronApplication; fakeScript: string }
const PAGE = (title: string, body: string) => `<!doctype html><meta charset=utf-8><title>${title}</title><body style="margin:0;font:16px sans-serif">${body}`
const STORY = `<h1 style="padding:0 24px">Three days in Lisbon</h1>${'<p style="padding:0 24px">Lisbon is a city of hills, tiles and long lunches.</p>'.repeat(40)}`
let srv: Server, port = 0
test.beforeAll(async () => {
  srv = createServer((req, res) => {
    res.setHeader('content-type', 'text/html')
    if (req.url === '/basic') { res.statusCode = 401; res.setHeader('www-authenticate', 'Basic realm="Staff area of the northern office, second floor"'); return void res.end('no') }
    if (req.url === '/login') return void res.end(PAGE('Sign in', '<form><input type=text name=email><input type=password name=password><button>Sign in</button></form>'))
    if (req.url === '/shop') return void res.end(PAGE('Desk lamp', '<button>Add to cart</button>'))
    res.end(PAGE('Three days in Lisbon', STORY))
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r)); port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })
const site = (host: string, path = '/') => `http://${host}.localhost:${port}${path}`

const api = async (env: Env, method: string, path: string, body?: unknown): Promise<any> => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path} ${r.status} ${await r.text()}`)
  return r.status === 204 ? null : r.json()
}
const BOT = 'Bot 05'
async function front(page: Page, env: Env): Promise<string> {
  const id = ((await api(env, 'GET', '/api/agents')) as { id: string; name: string }[]).find((b) => b.name === BOT)!.id
  await page.locator('.rail').waitFor()
  await page.locator(`.rail .rail-bot[data-id="${id}"]`).first().click(); await showChat(page)
  return id
}
const web = (page: Page) => page.locator('.stage-item[data-kind="web"]:not(.kept)')
/** A Browser tab at `url`, in front. */
async function open(page: Page, env: Env, url: string): Promise<void> {
  await front(page, env); await openNewTab(page); await gotoUrl(page, url)
}
const box = async (l: Locator) => (await l.boundingBox())!
const more = async (page: Page, ...path: string[]) => { await web(page).getByRole('button', { name: 'More', exact: true }).click(); for (const n of path) await page.getByRole('menu').last().getByRole('menuitem', { name: n }).or(page.getByRole('menu').last().getByRole('menuitemcheckbox', { name: n })).first().click() }
/** Contrast of an element's text on its own fill. */
const contrast = (l: Locator) => l.evaluate((el) => {
  const g = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true })!
  const lum = (c: string) => { g.clearRect(0, 0, 1, 1); g.fillStyle = c; g.fillRect(0, 0, 1, 1); const [r, gr, b] = [...g.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r! + 0.7152 * gr! + 0.0722 * b! }
  const s = getComputedStyle(el), a = lum(s.color), b = lum(s.backgroundColor)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
})
let shoot: (page: Page, name: string) => Promise<unknown>
test.beforeEach(({}, info) => {
  shoot = async (page, name) => { // a sheet still fading in photographs see-through
    await page.evaluate(() => Promise.race([new Promise((r) => setTimeout(r, 1000)), Promise.all(document.getAnimations().filter((a) => a.timeline === document.timeline && a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {})))]).then(() => {}))
    await page.screenshot({ path: shotPath('design-browser', `${name}-${info.project.name}.png`) })
  }
})

test('the address bar: an untrusted certificate is never "secure", refused or let through; a page that did not load says so', async ({ page, env }) => {
  const dir = mkdtempSync(join(tmpdir(), 'design-cert-'))
  try { execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(dir, 'k'), '-out', join(dir, 'c'), '-days', '30', '-subj', '/CN=northwind.localhost'], { stdio: 'ignore' }) } catch { test.skip(true, 'needs openssl') }
  test.info().annotations.push({ type: 'allow-console-error', description: '.*' })
  const tls: TlsServer = createTls({ key: readFileSync(join(dir, 'k')), cert: readFileSync(join(dir, 'c')) }, (_q, r) => { r.setHeader('content-type', 'text/html'); r.end(PAGE('Northwind', 'Hello')) })
  await new Promise<void>((r) => tls.listen(0, '127.0.0.1', r))
  try {
    await open(page, env, site('wander'))
    const info = web(page).locator('.site-info'), bar = web(page).getByTestId('omnibox').getByRole('textbox')
    const go = async (url: string) => { await bar.click(); await bar.fill(url); await bar.press('Enter') }
    await go(`https://northwind.localhost:${(tls.address() as AddressInfo).port}/`)
    await expect(web(page).locator('.web-fail')).toBeVisible()
    await expect(info).toHaveAccessibleName('Site information: The certificate is not trusted')
    await expect(info).toHaveText('Not secure')
    await shoot(page, 'certificate')
    // A page the owner went on to anyway: it loads, main knows its certificate failed the check, and the bar still says so.
    await env.app.evaluate(({ ipcMain, webContents }, host) => {
      webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().includes(host))!.session.setCertificateVerifyProc((_r, cb) => cb(0))
      ipcMain.removeHandler('web:cert-info'); ipcMain.handle('web:cert-info', (_e, _g, u: string) => (u.includes('southwind') ? { issuer: 'CN=x', subject: 'CN=x', validFrom: '2026-01-01', validTo: '2027-01-01', sha256: 'AA' } : null))
    }, 'northwind.localhost')
    await go(`https://southwind.localhost:${(tls.address() as AddressInfo).port}/`)
    await expect(web(page).locator('.web-fail')).toHaveCount(0)
    await expect(info).toHaveAccessibleName('Site information: The certificate is not trusted')
    await go('https://no-such-site.invalid/')
    await expect(web(page).locator('.web-fail')).toBeVisible()
    await expect(info).toHaveAccessibleName('Site information: This page did not load')
    await expect(info).toHaveText('')
    await go(site('wander'))
    await expect(info).toHaveAccessibleName('Site information: This page is on your own computer')
  } finally { tls.close() }
})

test('History and Bookmarks: long titles shorten, and dates and buttons line up and stay clear', async ({ page, env }) => {
  const long = 'Three days in Lisbon: a guide for first-time visitors with small children, in spring and in autumn'
  const seed = (history: unknown[]) => page.evaluate((h) => (window as any).desktop.chromeOwner.e2eHistory({ history: h, bookmarks: [] }), history)
  await seed([]); await front(page, env); await openNewTab(page)
  await page.keyboard.press('ControlOrMeta+y')
  const d = page.getByRole('dialog', { name: 'History' })
  await expect(d.getByText('No pages yet')).toBeVisible()
  expect(((await d.innerText()).match(/No pages/g) ?? []).length).toBe(1)
  await page.keyboard.press('Escape')
  await seed([{ kind: 'visited', title: long, url: 'https://wander.test/lisbon/three-days?ref=newsletter&utm_source=mail', visits: 3, at: Date.now() }, { kind: 'visited', title: 'Tram 28', url: 'https://trams.test/28', visits: 1, at: Date.now() - 9e6 }])
  await page.keyboard.press('ControlOrMeta+y')
  await expect(d.locator('.history-list li')).toHaveCount(2)
  await shoot(page, 'history')
  const rows = await d.locator('.history-list li').evaluateAll((l) => l.map((li) => [...li.children].map((c) => { const r = c.getBoundingClientRect(); return [r.left, r.right] })))
  for (const r of rows) for (let i = 1; i < r.length; i++) expect(r[i]![0]!, 'nothing in the row covers what follows').toBeGreaterThanOrEqual(r[i - 1]![1]!)
  expect(await d.locator('.history-list').evaluate((l) => l.scrollWidth - l.clientWidth)).toBeLessThanOrEqual(0)
  expect(rows[0]!.at(-1)![1]).toBe(rows[1]!.at(-1)![1])
  await d.getByRole('searchbox').fill('reykjavik'); await expect(d.getByText('No pages match')).toBeVisible()
  await page.keyboard.press('Escape'); if (await d.count()) await page.keyboard.press('Escape')
  await seed([])

  const made: string[] = []
  try {
    for (const [title, url] of [['Mail', 'https://mail.test/'], [long, 'https://wander.test/lisbon/three-days?ref=newsletter']]) made.push((await api(env, 'POST', '/api/bookmarks', { kind: 'url', title, url, parent: 'bar' })).id)
    await page.reload(); await open(page, env, site('wander')); await more(page, 'Bookmarks') // the app reads the server's bookmarks when it starts
    const b = page.getByRole('dialog', { name: 'Bookmarks' })
    await expect(b.locator('.bm-row')).toHaveCount(2)
    await shoot(page, 'bookmarks')
    expect((await box(b.getByRole('searchbox'))).width).toBeGreaterThan(250)
    for (const n of ['up', 'down']) { const x = await b.getByRole('button', { name: new RegExp(`^Move .* ${n}$`) }).evaluateAll((l) => l.map((e) => e.getBoundingClientRect().left)); expect(x[0]).toBe(x[1]) }
    expect(await b.locator('.bm-list').evaluate((l) => l.scrollWidth - l.clientWidth)).toBeLessThanOrEqual(0)
    await page.keyboard.press('Escape')
  } finally { for (const id of made) await api(env, 'DELETE', `/api/bookmarks/${id}`).catch(() => {}) }
})

test('a site that asks for a name and password: the sheet is as tall as its words, in the app\'s theme', async ({ page, env, theme }) => {
  await open(page, env, site('wander'))
  const sheet = env.app.waitForEvent('window', (w) => w.url().startsWith('data:'))
  const bar = web(page).getByTestId('omnibox').getByRole('textbox')
  await bar.click(); await bar.fill(site('staff', '/basic')); await bar.press('Enter')
  const w = await sheet
  await expect(w.getByRole('button', { name: 'Sign in' })).toBeVisible()
  await expect.poll(() => w.evaluate(() => innerHeight - Math.ceil(document.querySelector('button[type=submit]')!.getBoundingClientRect().bottom)), { message: 'the buttons are whole' }).toBeGreaterThanOrEqual(12)
  expect(await w.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe(theme === 'light' ? 'light' : 'dark')
  await w.screenshot({ path: shotPath('design-browser', `sign-in-sheet-${test.info().project.name}.png`) })
  const gone = w.waitForEvent('close'); await w.getByRole('button', { name: 'Cancel' }).click().catch(() => {}); await gone
})

test('a wrong passkey PIN empties the field and leaves the keyboard in it', async ({ page, env }) => {
  await front(page, env)
  await env.app.evaluate(({ ipcMain, BrowserWindow }) => {
    ipcMain.removeHandler('passkeys:answer'); ipcMain.handle('passkeys:answer', (_e, _i, r: { t: string }) => (r.t === 'ok' ? 'That PIN is not right.' : null))
    for (const w of BrowserWindow.getAllWindows()) w.webContents.send('passkeys:ask', { id: 'design', guestId: -1, url: 'https://bank.test/', kind: 'get', site: 'bank.test', accounts: [{ id: '1', name: 'ana@example.test' }], verify: 'pin', weak: false })
  })
  const d = page.getByRole('dialog'), pin = d.locator('input[type=password]')
  await pin.fill('000000'); await d.getByRole('button', { name: 'Sign in' }).click()
  await expect(d.getByText('That PIN is not right.')).toBeVisible()
  await expect(pin).toHaveValue(''); await expect(pin).toBeFocused()
  await d.getByRole('button', { name: 'Cancel' }).click(); await expect(d).toHaveCount(0)
})

test('find, device and pointing bars: whole, in place, one line', async ({ page, env, size }) => {
  await open(page, env, site('wander'))
  await more(page, 'Find in page')
  const find = page.locator('.web-find'), stage = web(page).locator('.web-stage')
  await find.locator('input').fill('Lisbon'); await expect(find.locator('.hint')).toHaveText(/^\d+\/\d+$/)
  await expect.poll(async () => Math.round((await box(find)).y - (await box(stage)).y), { message: 'clear of the toolbar' }).toBe(8)
  expect(await find.locator('input').evaluate((e) => getComputedStyle(e).borderTopWidth)).toBe('0px')
  const [up, x] = [await box(find.getByRole('button', { name: 'Previous match' })), await box(find.getByRole('button', { name: 'Close find' }))]
  expect([x.width, x.height]).toEqual([up.width, up.height]); expect(Math.min(x.width, x.height)).toBeGreaterThanOrEqual(24)
  await shoot(page, 'find'); await find.locator('input').press('Escape')

  await more(page, 'More tools', 'Device toolbar')
  const dev = web(page).locator('.web-device')
  await expect(dev).not.toContainText('Fills the tab')
  const empty = (await box(dev)).height
  await dev.getByRole('combobox').first().click(); await page.getByRole('option').nth(3).click()
  await expect(dev.getByRole('checkbox', { name: 'Lock ratio' })).toBeVisible()
  await shoot(page, 'device')
  expect((await box(dev)).height, 'picking a phone keeps the bar\'s height').toBe(empty)
  expect((await box(dev.getByRole('spinbutton').first())).width).toBeLessThanOrEqual(80)
  const name = dev.getByRole('combobox').first(); expect(await name.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0)
  await dev.getByRole('button', { name: 'Close' }).click()

  await web(page).locator('.wtb-pick').click()
  const bar = page.locator('.pick-bar'), layer = await box(page.locator('.pick-layer'))
  await expect(bar).toHaveCSS('position', 'absolute')
  expect((await box(bar)).width).toBeLessThan(layer.width)
  await bar.getByText('Draw', { exact: true }).click()
  await expect(bar.getByRole('textbox', { name: 'Comment' })).toBeVisible()
  await shoot(page, 'pointing')
  if (size.width >= 1600) { const mid = async (l: Locator) => { const b = await box(l); return Math.round(b.y + b.height / 2) }; expect(Math.abs(await mid(bar.getByRole('textbox', { name: 'Comment' })) - await mid(bar.getByRole('button', { name: 'Cancel' })))).toBeLessThanOrEqual(1) }
  expect(await bar.evaluate((e) => { const c = getComputedStyle(e).backgroundColor, m = /\/ ([\d.]+)\)|rgba\([^)]*, ([\d.]+)\)/.exec(c); return m ? Number(m[1] ?? m[2]) : 1 }), 'the page does not read through the bar').toBeGreaterThanOrEqual(0.8)
  await bar.getByRole('button', { name: 'Cancel' }).click()
})

test('bringing a browser over: the buttons are in view from the start, and each number is said once', async ({ page, env }) => {
  await env.app.evaluate(({ ipcMain }) => {
    const set = (c: string, f: () => unknown) => { ipcMain.removeHandler(c); ipcMain.handle(c, f) }
    set('chromeOwner:sources', () => [{ id: 'chrome', name: 'Chrome', engine: 'chromium' }, { id: 'firefox', name: 'Firefox', engine: 'firefox' }])
    set('chromeOwner:profiles', () => [{ dir: 'Default', name: 'Ana', email: 'ana@example.test' }, { dir: 'Profile 1', name: 'Studio' }])
    set('chromeOwner:run', () => ({ ok: true, counts: { cookies: 2140, sites: 214, passwords: 388, bookmarks: 97, history: 12400 }, skipped: 0 }))
  })
  await open(page, env, site('wander'))
  await more(page, 'Passwords and sign-ins'); await page.getByRole('menuitem', { name: /Import sign-ins/ }).click()
  const d = page.getByRole('dialog'), go = d.getByRole('button', { name: 'Import', exact: true })
  await expect(d.getByRole('combobox', { name: 'Chrome profile' })).toHaveText(/Ana/)
  await shoot(page, 'import')
  for (const b of [d.getByRole('button', { name: 'Cancel' }), go]) { const r = await box(b), f = await box(d); expect(r.y + r.height).toBeLessThan(f.y + f.height); await expect(b).toBeInViewport({ ratio: 1 }) }
  await expect(d.locator('details')).not.toHaveAttribute('open')
  expect(((await d.innerText()).match(/on this computer/g) ?? []).length, 'one line says where it stays').toBe(1)
  await go.click()
  await expect(d.getByRole('button', { name: 'Done' })).toBeVisible()
  expect(((await d.innerText()).match(/214/g) ?? []).length).toBe(1)
  await shoot(page, 'imported'); await d.getByRole('button', { name: 'Done' }).click()
})

test('the sign-in offer: words for this computer, and nothing to press once there is nothing to bring', async ({ page, env }) => {
  await page.evaluate(() => (window as any).desktop.chromeOwner.autofill.e2eSeed([]))
  await env.app.evaluate(({ ipcMain }) => { for (const [c, v] of [['chromeOwner:profiles', [{ dir: 'Default', name: 'Ana' }]], ['chromeOwner:runSite', { ok: true, cookies: 0, passwords: 0 }]] as const) { ipcMain.removeHandler(c); ipcMain.handle(c, () => v) } })
  await open(page, env, site('northwind', '/login'))
  const bar = page.locator('.infobar'), bring = bar.getByRole('button', { name: 'Bring from Chrome' })
  await expect(bring).toBeVisible({ timeout: 15_000 })
  if (process.platform !== 'darwin') await expect(bar).not.toContainText('macOS')
  await shoot(page, 'sign-in-offer')
  await bring.click()
  await expect(bar).toContainText('Chrome has no sign-in saved for this site.')
  await expect(bring).toHaveCount(0)
  await expect(bar.getByRole('button')).toHaveCount(1)
})

test('a blocked permission: the choice in force has the tick, and the rows share one left edge', async ({ page, env }) => {
  const origin = new URL(site('maps')).origin
  await page.evaluate((o) => (window as any).desktop.web.sitePermissions.set(o, 'geolocation', 'block'), origin)
  try {
    await open(page, env, site('maps'))
    const icon = web(page).locator('.wtb-blocked')
    await expect(icon.locator('svg[data-icon="place"]')).toBeVisible()
    await icon.click()
    const menu = page.getByRole('menu')
    await expect(menu.getByRole('menuitemcheckbox', { name: 'Keep blocking' })).toBeChecked()
    await expect(menu.locator('svg[data-icon="check"]')).toHaveCount(1)
    expect(new Set(await menu.locator('.ui-menu-label').evaluateAll((l) => l.map((e) => Math.round(e.getBoundingClientRect().left)))).size).toBe(1)
    await shoot(page, 'blocked'); await page.keyboard.press('Escape')
  } finally { await page.evaluate((o) => (window as any).desktop.web.sitePermissions.forget(o), origin) }
})

test('a Bot\'s computer with no picture: said once in plain words, and Take over is plainly off', async ({ page, env }) => {
  const id = await front(page, env)
  const json = (d: unknown) => ({ contentType: 'application/json', body: JSON.stringify(d) })
  await page.route(`**/api/agents/${id}/box`, (r) => r.fulfill(json({ state: 'running', provider: 'orb', label: 'orb' })))
  await page.route(`**/api/agents/${id}/display`, (r) => r.fulfill(json({ display: 'unavailable', state: 'running', imageHint: 'Build it: pnpm box:build', width: 1280, height: 800, control: false })))
  const pane = await openStagePanel(page, 'Computer')
  await pane.getByTestId('computer-screen-row').dispatchEvent('click') // at 900px the chat, where /screen was typed, still has the window
  const tab = page.locator('.stage-item[data-kind="computer"]:not(.kept)')
  await expect(tab).toContainText(`The screen is not set up yet. ${BOT} can still use the computer without it.`)
  await expect(tab).not.toContainText('pnpm'); await expect(tab.locator('.badge')).toHaveCount(0)
  const take = tab.getByRole('button', { name: 'Take over' })
  await expect(take).toBeDisabled()
  const accent = await page.evaluate(() => { const i = document.createElement('i'); i.style.background = 'var(--accent)'; document.body.append(i); const c = getComputedStyle(i).backgroundColor; i.remove(); return c })
  expect(await take.evaluate((e) => getComputedStyle(e).backgroundColor)).not.toBe(accent)
  await shoot(page, 'computer')
})

test('a Bot\'s page: the toolbar is as tall as your own, and an ask is said once, in the same words', async ({ page, env }) => {
  const id = await front(page, env), before = readFileSync(env.fakeScript, 'utf8')
  const step = (input: Record<string, unknown>) => ({ tool: 'boathouse_browser', input })
  const script = (extra: Record<string, unknown>) => writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), ...extra }))
  const say = (text: string) => api(env, 'POST', '/api/sendPrompt', { agentId: id, messageId: crypto.randomUUID(), text })
  const asks = () => api(env, 'GET', '/api/approvals') as Promise<{ approvalId: string; actionHash: string; agentId: string }[]>
  const settle = (r: 'allow-once' | 'deny') => expect.poll(async () => {
    for (const a of await asks()) if (a.agentId === id) await api(env, 'POST', `/api/approvals/${a.approvalId}/resolve`, { resolution: r, actionHash: a.actionHash }).catch(() => {})
    return (await api(env, 'GET', '/api/agents')).find((b: { id: string }) => b.id === id).status
  }, { timeout: 40_000, intervals: [400] }).toBe('idle')
  await api(env, 'PUT', '/api/plugins/boathouse-browser/enabled', { enabled: true })
  const bot = (await api(env, 'GET', '/api/agents')).find((b: { id: string }) => b.id === id)
  await api(env, 'PATCH', `/api/agents/${id}`, { plugins: [...new Set([...(bot.plugins ?? []), 'boathouse-browser'])] })
  const search = { tool: 'tool_search', input: { query: 'boathouse_browser' } }
  try {
    script({ 'design-open': { match: 'open the lamp page', steps: [search, step({ action: 'tab_new', url: `http://127.0.0.1:${port}/shop` }), step({ action: 'read_page' })] } })
    await open(page, env, site('wander'))
    const own = (await box(web(page).locator('.wtb'))).height
    await say('open the lamp page')
    const tab = page.locator('.bs-tab[data-kind="botweb"]').first()
    await expect.poll(async () => { for (const a of await asks()) if (a.agentId === id) await api(env, 'POST', `/api/approvals/${a.approvalId}/resolve`, { resolution: 'allow-once', actionHash: a.actionHash }).catch(() => {}); return tab.count() }, { timeout: 40_000 }).toBeGreaterThan(0)
    await settle('allow-once')
    await tab.locator('.bs-body').click()
    const view = page.locator('.stage-item[data-kind="botweb"]:not(.kept)')
    await expect(view.locator('.bt-ctl')).toContainText('Done')
    await expect(view.locator('.bt-ctl')).not.toContainText('·')
    expect((await box(view.locator('.bt-toolbar'))).height).toBe(own)
    expect(await contrast(view.locator('.bt-done'))).toBeGreaterThanOrEqual(3)
    await shoot(page, 'bot-tab-done')

    const outs = ((await api(env, 'GET', `/api/agents/${id}/transcript`)).entries as { body: { kind: string; output?: string } }[]).map((e) => e.body.output ?? '')
    const ref = outs.map((o) => /\[(\w+)\] button "Add to cart"/.exec(o)?.[1]).filter(Boolean).at(-1)
    script({ 'design-ask': { match: 'add it to the cart', steps: [search, step({ action: 'read_page' }), step({ action: 'click', ref, snapshotId: '$snapshotId' })] } })
    const line = /wants to click "?Add to cart"? on 127\.0\.0\.1/, toast = page.getByTestId('needs-toast')
    await say('add it to the cart')
    await expect(view.locator('.bt-need')).toContainText(line, { timeout: 30_000 })
    await page.waitForTimeout(4500) // the toast looks for new asks every 4 s
    await expect(toast).toHaveCount(0)
    await shoot(page, 'bot-tab-asks')
    // Another Bot's page in front: now the toast says it, in the same words, with a button that can be read.
    const other = ((await api(env, 'GET', '/api/agents')) as { id: string; name: string }[]).find((b) => b.name === 'Bot 06')!.id
    await page.locator(`.rail .rail-bot[data-id="${other}"]`).first().click()
    await expect(toast).toContainText(line, { timeout: 15_000 })
    expect(await contrast(toast.getByRole('button', { name: 'Open' }))).toBeGreaterThanOrEqual(3)
    await shoot(page, 'toast')
    await settle('deny')
  } finally {
    writeFileSync(env.fakeScript, before)
    await api(env, 'POST', '/api/interrupt', { agentId: id }).catch(() => {})
    await api(env, 'POST', `/api/boathouse-browser/${id}/stop`).catch(() => {})
  }
})
