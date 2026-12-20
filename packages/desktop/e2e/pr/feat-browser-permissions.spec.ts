import { expect, test, SHOWN_CHAT } from '../fixtures'
import type { Page } from '@playwright/test'
import { createServer, type Server } from 'node:http'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { openSettingsPage } from '../settingsNav'
import { gotoUrl } from '../stage'

// Per-site permissions in the Browser tab. Owner tab: a prompt as a bar under the toolbar (Allow/Block remembered per site, Settings lists and changes them). Bot tab: camera, microphone and
// location only through an approval card in that Bot's chat, allow-once; notifications and the clipboard refused. Geolocation is the end-to-end path (camera/mic need the OS); fixture pages on 127.0.0.1 / localhost.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/browser-permissions'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
let srv: Server, port = 0
const PAGE = `<!doctype html><meta charset=utf-8><title>Perm Fixture</title><body style="margin:0;font:16px sans-serif"><h1>Perm fixture</h1>
<button id=cp style="position:fixed;left:10px;top:80px;width:140px;height:40px" onclick="navigator.clipboard.writeText('PERM-CLIP').then(()=>{__r.cb='ok'},e=>{__r.cb='ERR '+e.name})">copy</button>
<script>window.__r={};
window.__geo=()=>new Promise(res=>navigator.geolocation.getCurrentPosition(()=>res({ok:1}),e=>res({code:e.code}),{timeout:6000}));
window.__q=n=>navigator.permissions.query({name:n}).then(r=>r.state,e=>'ERR '+e.name);
window.__notif=()=>Notification.requestPermission().then(r=>r,e=>'ERR '+e.name);
window.__cliprd=()=>navigator.clipboard.readText().then(()=>'ok',e=>'ERR '+e.name);
window.__clipwr=()=>navigator.clipboard.writeText('x').then(()=>'ok',e=>'ERR '+e.name);</script>`
test.beforeAll(() => {
  mkdirSync(SHOTS, { recursive: true })
  return new Promise<void>((r) => {
    srv = createServer((req, res) => {
      res.setHeader('content-type', 'text/html')
      const u = new URL(req.url ?? '/', 'http://x')
      // /embed?src=...: a page that frames another origin and delegates location to it (allow="geolocation").
      res.end(u.pathname === '/embed' ? `${PAGE}<iframe id=f src="${u.searchParams.get('src')}" allow="geolocation; camera; microphone" style="width:400px;height:200px"></iframe>` : PAGE)
    })
    srv.listen(0, '127.0.0.1', () => { port = (srv.address() as AddressInfo).port; r() })
  })
})
test.afterAll(() => { srv.close() })
let before = ''
test.beforeEach(async ({ env, page }) => {
  before = readFileSync(env.fakeScript, 'utf8')
  await page.evaluate(async () => { const w = (window as any).desktop.web.sitePermissions; for (const o of Object.keys(await w.get())) await w.forget(o) }) // desktop settings outlive the test within the worker
})
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

/** Enter in the toolbar's address bar moves focus into the page (as Chrome), and a key pressed there goes to the page, not the bar. Take focus back to the app, then Escape. */
const escape = async (page: Page): Promise<void> => { await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()); await page.keyboard.press('Escape') }

const guestOf = (env: { app: any }, part: string, ses = ''): Promise<number> => (async () => {
  for (let t = 0; t < 25_000; t += 300) {
    const id = await env.app.evaluate(({ webContents }: any, a: { p: string; s: string }) => webContents.getAllWebContents().find((w: any) => w.getType() === 'webview' && !w.isDestroyed() && w.getURL().includes(a.p) && (!a.s || String(w.session.storagePath).endsWith(a.s)))?.id ?? 0, { p: part, s: ses })
    if (id) return id
    await sleep(300)
  }
  return 0
})()

test('owner tab: prompt as a bar under the toolbar, Block and Allow are remembered per site, Settings lists and changes them, clipboard write works', async ({ page, env, theme }) => {
  test.setTimeout(240_000)
  const shot = (name: string) => page.screenshot({ path: `${SHOTS}/${name}-${theme}.png` })
  const A = `http://127.0.0.1:${port}`, B = `http://localhost:${port}`
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const botId = ((await (await fetch(env.url + '/api/agents', { headers: auth })).json()) as { id: string; name: string }[]).find((b) => b.name === 'Bot 05')!.id
  await page.locator(`.rail [data-id="${botId}"]`).first().click()
  await page.locator('.cs-chat').waitFor()
  await page.keyboard.press(`${MOD}+i`)
  await page.keyboard.press(`${MOD}+t`)
  await gotoUrl(page, `${A}/p`)
  const g = await guestOf(env, `${A}/p`)
  expect(g, 'owner guest exists').toBeGreaterThan(0)
  const ev = (code: string): Promise<any> => env.app.evaluate(({ webContents }, a: { id: number; code: string }) => webContents.fromId(a.id)!.executeJavaScript(a.code, true), { id: g, code })
  const pop = page.locator('.web-perm-bar')

  // 1. A geolocation request shows the popover naming the site; Block answers code 1 and is remembered.
  void ev('window.__p1 = __geo(); 0')
  await expect(pop).toBeVisible()
  await expect(pop).toContainText(`${A} wants to use your location`)
  await expect(pop.locator('strong')).toHaveText(`127.0.0.1:${port}`) // the host is bold
  await expect(pop.getByRole('button', { name: 'Allow' }), 'the buttons ignore input for the first half second').toBeDisabled()
  await shot('popover')
  await pop.getByRole('button', { name: 'Block' }).click() // Playwright waits for the button to arm
  await expect(pop).toBeHidden()
  expect(await ev('__p1')).toEqual({ code: 1 })
  expect(await ev('__geo()')).toEqual({ code: 1 }) // remembered: no popover, still denied
  await expect(pop).toBeHidden()
  expect(await ev("__q('geolocation')")).toBe('denied')

  // 2. Closing the popover (Escape) denies this once and is not remembered: another origin, asked twice.
  await gotoUrl(page, `${B}/p`)
  expect(await guestOf(env, `${B}/p`)).toBe(g)
  await expect.poll(() => ev('location.origin')).toBe(B)
  void ev('window.__p2 = __geo(); 0')
  await expect(pop).toBeVisible()
  await escape(page)
  await expect(pop).toBeHidden()
  expect(await ev('__p2')).toEqual({ code: 1 })
  void ev('window.__p3 = __geo(); 0')
  await expect(pop, 'not remembered, so it asks again').toBeVisible()

  // 3. Allow on this origin: granted (not denied) and permissions.query says granted.
  await pop.getByRole('button', { name: 'Allow' }).click()
  const r3 = await ev('__p3')
  expect(r3.code, 'granted, so the error (if any) is not PERMISSION_DENIED').not.toBe(1)
  expect(await ev("__q('geolocation')")).toBe('granted')
  expect(await ev('__geo()')).not.toEqual({ code: 1 })
  await expect(pop).toBeHidden()

  // 4. The prompt goes away when the page navigates: the request is denied and nothing is stored.
  await gotoUrl(page, `${A}/p?again=1`)
  await expect.poll(() => ev('location.search')).toBe('?again=1')
  expect(await ev("__q('notifications')")).toBe('denied')
  void ev('window.__p4 = __geo(); 0') // 127.0.0.1 is blocked: denied at once, no prompt
  await expect(pop).toBeHidden()

  // 5. Clipboard: writeText with a real gesture succeeds without a prompt; clipboard-read is prompted (here: Escape denies once); a non-prompted write by script also works.
  await env.app.evaluate(async ({ webContents }, id: number) => { const wc = webContents.fromId(id)!; wc.focus(); for (const type of ['mouseMove', 'mouseDown', 'mouseUp'] as const) { wc.sendInputEvent({ type, x: 60, y: 100, button: 'left', clickCount: 1 } as any); await new Promise((r) => setTimeout(r, 60)) } }, g)
  await expect.poll(() => ev('__r.cb')).toBe('ok')
  await expect(pop).toBeHidden()
  void ev('window.__p5 = __cliprd(); 0')
  await expect(pop).toContainText('wants to read your clipboard')
  await escape(page)
  expect(await ev('__p5')).toBe('ERR NotAllowedError')

  // 6. Settings > General > Browser: one row per site with a Select per stored permission and Remove; Ask removes the key (and the row once empty).
  await openSettingsPage(page, 'General')
  const block = page.locator('[data-setting="general.browser-sites"]')
  await block.scrollIntoViewIfNeeded()
  await expect(block.locator('.bset-site')).toHaveCount(2)
  const rowA = block.locator('.bset-site', { hasText: A })
  const rowB = block.locator('.bset-site', { hasText: B })
  await expect(rowA.getByRole('combobox', { name: `Location for ${A}` })).toContainText('Block')
  await expect(rowB.getByRole('combobox', { name: `Location for ${B}` })).toContainText('Allow')
  await shot('settings-rows')
  await rowB.getByRole('combobox', { name: `Location for ${B}` }).click()
  await page.getByRole('option', { name: 'Ask', exact: true }).click()
  await expect(block.locator('.bset-site')).toHaveCount(1) // Ask deleted the only key of that site, so the row is gone
  await rowA.getByRole('combobox', { name: `Location for ${A}` }).click()
  await page.getByRole('option', { name: 'Allow', exact: true }).click()
  await expect(rowA.getByRole('combobox')).toContainText('Allow')
  expect(await page.evaluate(() => (window as any).desktop.web.sitePermissions.get())).toEqual({ [A]: { geolocation: 'allow' } })
  await rowA.getByRole('button', { name: `Forget ${A}` }).click()
  await expect(block.locator('.bset-site')).toHaveCount(0)
  await expect(block).toContainText('None yet')
  await shot('settings-empty')
})

test('Bot tab: location asks an approval card in the Bot chat (allow-once or deny, never remembered); notifications and clipboard are refused with no card', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(240_000)
  const shot = (name: string) => page.screenshot({ path: `${SHOTS}/${name}-${vp.width > 1000 ? 'large' : 'small'}-${theme}.png` })
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const call = async (m: string, p: string, body?: unknown) => { const r = await fetch(env.url + p, { method: m, headers: auth, body: body === undefined ? undefined : JSON.stringify(body) }); if (!r.ok) throw new Error(`${m} ${p} ${r.status} ${await r.text()}`); return r.json() as Promise<any> }
  const bot = (await call('GET', '/api/agents')).find((b: { name: string }) => b.name === 'Bot 05')
  const id = bot.id
  await call('PUT', '/api/plugins/boathouse-browser/enabled', { enabled: true })
  await call('PATCH', `/api/agents/${id}`, { plugins: [...new Set([...(bot.plugins ?? []), 'boathouse-browser'])] })
  const A = `http://127.0.0.1:${port}`
  const script = JSON.parse(readFileSync(env.fakeScript, 'utf8'))
  writeFileSync(env.fakeScript, JSON.stringify({ ...script, 'bp-open': { match: 'bp open the page', steps: [{ tool: 'boathouse_browser', input: { action: 'tab_new', url: `${A}/bot` } }] } }))
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator(`.rail [data-id="${id}"]`).first().click()
  await page.locator('.cs-chat').waitFor()
  // The run's own card (a loopback address is never pre-trusted) is approved here; the permission cards below are never touched by this loop.
  await call('POST', '/api/sendPrompt', { agentId: id, messageId: crypto.randomUUID(), text: 'bp open the page' })
  for (let t = 0; t < 40_000; t += 400) {
    for (const ap of await call('GET', '/api/approvals')) if (!/wants to use/.test(ap.title)) await call('POST', `/api/approvals/${ap.approvalId}/resolve`, { resolution: 'allow-once', actionHash: ap.actionHash }).catch(() => {})
    if ((await call('GET', '/api/agents')).find((b: { id: string }) => b.id === id).status === 'idle' && t > 1500) break
    await sleep(400)
  }
  const g = await guestOf(env, `${A}/bot`, `bot-${id}`)
  expect(g, "the Bot's tab is a webview in the Bot's own session").toBeGreaterThan(0)
  const ev = (code: string): Promise<any> => env.app.evaluate(({ webContents }, a: { id: number; code: string }) => webContents.fromId(a.id)!.executeJavaScript(a.code, true), { id: g, code })
  const pending = async () => (await call('GET', '/api/approvals')).filter((a: { title: string }) => /wants to use/.test(a.title))
  const waitCard = async () => { for (let t = 0; t < 15_000; t += 200) { const p = await pending(); if (p.length) return p[0]; await sleep(200) } throw new Error('no permission card') }

  // 1. Deny: the page gets PERMISSION_DENIED; the card is in the Bot's chat, naming the Bot, the site and the device.
  void ev('window.__a = __geo(); 0')
  const c1 = await waitCard()
  expect(c1.title).toBe(`Bot 05 wants to use your location on ${A}`)
  const card = page.locator(`${SHOWN_CHAT} .approval`, { hasText: 'wants to use your location' })
  await expect(card).toBeVisible()
  await expect(card.getByRole('button', { name: /^Approve/ })).toBeVisible()
  await expect(card.getByRole('button', { name: 'Allow for this chat' })).toHaveCount(0) // allow once or deny only: no rule, no Always
  await expect(card.getByRole('button', { name: 'More options' })).toHaveCount(0)
  await shot('bot-card')
  await call('POST', `/api/approvals/${c1.approvalId}/resolve`, { resolution: 'deny', actionHash: c1.actionHash })
  expect(await ev('__a')).toEqual({ code: 1 })

  // 2. Allow once (clicked on the card): granted for that request; the next request asks again (nothing remembered), and the check stays denied.
  void ev('window.__b = __geo(); 0')
  await waitCard()
  await page.locator(`${SHOWN_CHAT} .approval`, { hasText: 'wants to use your location' }).last().getByRole('button', { name: /^Approve/ }).click()
  expect((await ev('__b')).code, 'granted').not.toBe(1)
  expect(await ev("__q('geolocation')"), 'a Bot has no remembered grant').toBe('denied')
  void ev('window.__c = __geo(); 0')
  const c3 = await waitCard()
  expect(c3.approvalId).not.toBe(c1.approvalId)
  await call('POST', `/api/approvals/${c3.approvalId}/resolve`, { resolution: 'deny', actionHash: c3.actionHash })
  expect(await ev('__c')).toEqual({ code: 1 })
  expect(await call('GET', '/api/approvals').then((a: unknown[]) => a.length)).toBe(0)

  // 3. Notifications and the clipboard are refused for a Bot: no card, no prompt.
  expect(await ev('__notif()')).toBe('denied')
  expect(await ev('__cliprd()')).toBe('ERR NotAllowedError')
  expect(await ev('__clipwr()')).toBe('ERR NotAllowedError')
  await sleep(500)
  expect(await call('GET', '/api/approvals')).toEqual([])
  expect(await page.locator('.web-perm-bar').count(), 'a Bot page never prompts in the owner UI').toBe(0)
  await shot('bot-after')
})

test('owner tab: decisions follow the address bar; a cross-origin iframe is denied with no prompt (even when either origin has an Allow); three dismissals stop the prompts', async ({ page, env }) => {
  test.setTimeout(240_000)
  const A = `http://127.0.0.1:${port}`, B = `http://localhost:${port}`
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const botId = ((await (await fetch(env.url + '/api/agents', { headers: auth })).json()) as { id: string; name: string }[]).find((b) => b.name === 'Bot 05')!.id
  await page.locator(`.rail [data-id="${botId}"]`).first().click()
  await page.locator('.cs-chat').waitFor()
  await page.keyboard.press(`${MOD}+i`)
  await page.keyboard.press(`${MOD}+t`)
  await gotoUrl(page, `${A}/embed?src=${encodeURIComponent(`${B}/p`)}`)
  const g = await guestOf(env, `${A}/embed`)
  expect(g).toBeGreaterThan(0)
  const inFrame = (code: string, origin: string): Promise<any> => env.app.evaluate(async ({ webContents }, a: { id: number; code: string; origin: string }) => {
    const wc = webContents.fromId(a.id)!
    for (let i = 0; i < 50; i++) { const f = wc.mainFrame.frames.find((x) => x.url.startsWith(a.origin)); if (f && (await f.executeJavaScript('typeof __geo').catch(() => '')) === 'function') break; await new Promise((r) => setTimeout(r, 200)) }
    return wc.mainFrame.frames.find((f) => f.url.startsWith(a.origin))!.executeJavaScript(a.code, true)
  }, { id: g, code, origin })
  const top = (code: string): Promise<any> => env.app.evaluate(({ webContents }, a: { id: number; code: string }) => webContents.fromId(a.id)!.mainFrame.executeJavaScript(a.code, true), { id: g, code })
  const pop = page.locator('.web-perm-bar')
  const set = (o: string, v: string) => page.evaluate(([x, y]) => (window as any).desktop.web.sitePermissions.set(x, 'geolocation', y), [o, v])

  // 1. Nothing stored: a localhost frame inside a 127.0.0.1 page asks for location: denied at once, no popover.
  expect(await inFrame('__geo()', B)).toEqual({ code: 1 })
  await expect(pop).toBeHidden()
  // 2. The top origin has Allow: a cross-origin frame is still denied; the page's own request is allowed.
  await set(A, 'allow')
  expect(await inFrame('__geo()', B)).toEqual({ code: 1 })
  expect(await inFrame("__q('geolocation')", B)).toBe('denied')
  expect((await top('__geo()')).code).not.toBe(1)
  // 3. The frame's own origin has Allow but the top does not: denied (the key is the address bar's origin).
  await set(A, 'ask'); await set(B, 'allow')
  expect(await inFrame('__geo()', B)).toEqual({ code: 1 })
  await expect(pop).toBeHidden()

  // 4. Three dismissals of one origin and permission: the fourth request is denied without a prompt.
  await gotoUrl(page, `${A}/p`)
  await expect.poll(() => top('location.pathname')).toBe('/p')
  for (let i = 0; i < 3; i++) {
    void top('window.__n = __notif(); 0')
    await expect(pop).toBeVisible()
    await escape(page)
    await expect(pop).toBeHidden()
    expect(await top('__n')).toBe('denied')
  }
  expect(await top('__notif()')).toBe('denied')
  await expect(pop, 'no fourth prompt').toBeHidden()
})
