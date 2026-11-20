import { createServer, type Server } from 'node:http'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { showChat } from '../stage'

// Point at on a Bot's web tab and on a Bot's Preview (the owner looking at them), and what an agent Preview still reaches by name. 127.0.0.1 fixture pages only, a scripted model, no provider key.
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
test.use({ keys: false })
let srv: Server, port = 0
const LEAK = `leak-dns-${Math.random().toString(36).slice(2, 8)}.invalid` // a reserved name: it can never resolve
test.beforeAll(async () => {
  srv = createServer((req, res) => {
    const p = (req.url ?? '/').split('?')[0]!
    res.setHeader('content-type', 'text/html')
    if (p === '/dns') return void res.end(`<!doctype html><title>dns</title><link rel="dns-prefetch" href="//${LEAK}"><script>setTimeout(() => { const l = document.createElement('link'); l.rel = 'dns-prefetch'; l.href = '//dyn-${LEAK}'; document.head.appendChild(l) }, 200)</script>`)
    res.end(`<!doctype html><title>Pick ${p.slice(1)}</title><body style="margin:0;font:20px sans-serif;background:#fff;color:#111">
<h1 style="margin:12px">Pick ${p.slice(1)}</h1>
<button id="go" style="margin:12px;padding:12px 24px;font-size:20px" onclick="window.fired=(window.fired||0)+1">Sign in</button><br>
<input id="pw" type="password" value="hunter2-secret" aria-label="Password" style="margin:12px;width:300px;height:36px;font-size:20px"><br>
<div id="hid" style="margin:12px;padding:30px;background:#eee"><span style="display:none">HIDDENSPANMARK</span><textarea style="display:none">TEXTAREAMARK</textarea></div>
<script>window.seen=[];window.fired=0;for (const t of ['pointerdown','mousedown','pointerup','mouseup','click']) window.addEventListener(t,()=>seen.push(t),true)</script>`)
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })
let before = ''
test.beforeEach(async ({ env }) => { before = readFileSync(env.fakeScript, 'utf8') })
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

type Env = { url: string; token: string; fakeScript: string; app: import('@playwright/test').ElectronApplication }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const step = (input: Record<string, unknown>) => ({ tool: 'boathouse_browser', input })
const call = async (env: Env, method: string, path: string, body?: unknown): Promise<any> => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path} ${r.status} ${await r.text()}`)
  return r.json()
}
/** The Bot's web tab or its Preview, by the session it lives in (`persist:bot-<id>` / `agentpreview:<id>`) and an address fragment. */
const guestOf = (env: Env, partition: string, frag: string) => env.app.evaluate(({ webContents, session }, [part, f]) => webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.session === session.fromPartition(part as string) && w.getURL().includes(f as string))?.id ?? null, [partition, frag] as const)
const inGuest = <T,>(env: Env, id: number, js: string) => env.app.evaluate(({ webContents }, [i, code]) => webContents.fromId(i as number)!.executeJavaScript(code as string) as Promise<T>, [id, js] as const)

/** Runs a scripted turn of Bot 05 and approves every card it raises (the preview port). */
async function runTurn(env: Env, botId: string, text: string) {
  const auto = setInterval(() => { void call(env, 'GET', '/api/approvals').then((l: { approvalId: string; actionHash: string }[]) => l.forEach((ap) => call(env, 'POST', `/api/approvals/${ap.approvalId}/resolve`, { resolution: 'allow-once', actionHash: ap.actionHash }).catch(() => {}))).catch(() => {}) }, 400)
  try {
    await call(env, 'POST', '/api/sendPrompt', { agentId: botId, messageId: crypto.randomUUID(), text })
    for (let i = 0; i < 300; i++) { if ((await call(env, 'GET', '/api/agents')).find((b: { id: string }) => b.id === botId).status === 'idle' && i > 4) break; await sleep(400) }
    await sleep(1200)
  } finally { clearInterval(auto) }
}

/** Point at the "Sign in" button of a page shown in the Stage tab titled `title`: the layer is drawn above the webview, the click never reaches the page, the chip carries the element. */
async function pickViaUi(page: Page, env: Env, guest: number, title: string) {
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press(`${MOD}+i`)
  const tab = page.locator('.bs-tab[data-kind="botweb"]').filter({ hasText: title })
  await expect(tab).toHaveCount(1, { timeout: 20_000 })
  await tab.locator('[role="tab"]').first().click()
  const pick = page.locator('.bt-toolbar').getByRole('button', { name: 'Point at an element' })
  await expect(pick).toBeEnabled({ timeout: 10_000 })
  await pick.click()
  await expect(page.locator('.bw-pick .pick-layer')).toBeVisible()
  const r = JSON.parse(await inGuest<string>(env, guest, 'JSON.stringify(document.querySelector("#go").getBoundingClientRect())')) as { x: number; y: number; width: number; height: number }
  const b = (await page.locator('.bw-pick').boundingBox())! // the layer sits exactly over the page
  const x = b.x + r.x + r.width / 2, y = b.y + r.y + r.height / 2
  await page.mouse.move(x - 4, y); await page.mouse.move(x, y)
  await expect(page.locator('.bw-pick .pick-hit .pick-tag')).toHaveText('button')
  await page.mouse.click(x, y)
  await expect(page.locator('.bw-pick')).toHaveCount(0)
  await showChat(page)
  await expect(page.locator('.page-chip-el')).toHaveText(/button · "Sign in"/)
  expect(await inGuest<string>(env, guest, 'JSON.stringify({ seen, fired })'), 'the picking click never reached the page').toBe('{"seen":[],"fired":0}')
  await page.getByRole('button', { name: 'Remove page context' }).click()
}

test('point at on a Bot web tab and on a Bot Preview: visible text only, the page gets no click, the Bot gets nothing new', async ({ page, env }) => {
  test.setTimeout(600_000)
  await page.locator('.rail').waitFor()
  const botId = ((await call(env, 'GET', '/api/agents')) as { id: string; name: string }[]).find((b) => b.name === 'Bot 05')!.id
  writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before),
    'pk-web': { match: 'pk web', steps: [step({ action: 'navigate', url: `http://127.0.0.1:${port}/webtab` })] },
    'pk-prev': { match: 'pk prev', steps: [step({ action: 'preview_open', url: `http://127.0.0.1:${port}/prevtab` })] },
  }))
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator(`.rail [data-id="${botId}"]`).first().click()
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
  await runTurn(env, botId, 'pk web')
  await runTurn(env, botId, 'pk prev')
  await expect.poll(() => guestOf(env, `persist:bot-${botId}`, `:${port}/webtab`), { timeout: 20_000 }).not.toBeNull()
  await expect.poll(() => guestOf(env, `agentpreview:${botId}`, `:${port}/prevtab`), { timeout: 20_000 }).not.toBeNull()
  const web = (await guestOf(env, `persist:bot-${botId}`, `:${port}/webtab`))!, prev = (await guestOf(env, `agentpreview:${botId}`, `:${port}/prevtab`))!

  // main: each kind of page answers a pick with bounded visible text only; a hidden node, a password value and an unknown guest say nothing
  for (const g of [web, prev]) {
    const at = async (sel: string) => {
      const r = JSON.parse(await inGuest<string>(env, g, `JSON.stringify(document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect())`)) as { x: number; y: number; width: number; height: number }
      return page.evaluate(([gid, x, y]) => window.desktop.web!.pick(gid as number, x as number, y as number, true), [g, r.x + r.width / 2, r.y + r.height / 2] as const)
    }
    const go = await at('#go'); if (!go.ok || !go.element) throw new Error('no pick')
    expect(go.element).toMatchObject({ tag: 'button', role: 'button', name: 'Sign in', selector: '#go' })
    expect(go.element.text).toBe('Sign in')
    const pw = await at('#pw'); if (!pw.ok || !pw.element) throw new Error('no pick')
    expect(JSON.stringify(pw.element)).not.toContain('hunter2')
    const hid = await at('#hid'); if (!hid.ok || !hid.element) throw new Error('no pick')
    for (const m of ['HIDDENSPANMARK', 'TEXTAREAMARK']) expect(JSON.stringify(hid.element)).not.toContain(m)
  }
  expect((await page.evaluate(() => window.desktop.web!.pick(999999, 5, 5, true))).ok, 'an unknown guest').toBe(false)
  // the page cannot start a pick or reach the bridge
  expect(await inGuest<string>(env, prev, 'typeof window.desktop + typeof require')).toBe('undefinedundefined')

  // UI: the toolbar button, the layer, the chip, on both
  await pickViaUi(page, env, web, 'Pick webtab')
  await pickViaUi(page, env, prev, 'Pick prevtab')
  // a Bot's page change ends the mode
  if (await page.locator('.chat-stage[data-narrow][data-stage="off"]').count()) await page.locator('.top-rail [data-layout-btn]').click() // 900px: the chat took the window to show the chip; the tab strip is the Stage's
  await page.locator('.bs-tab[data-kind="botweb"]').filter({ hasText: 'Pick prevtab' }).locator('[role="tab"]').first().click()
  await page.locator('.bt-toolbar').getByRole('button', { name: 'Point at an element' }).click()
  await expect(page.locator('.bw-pick')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.bw-pick')).toHaveCount(0)
})

test('an agent Preview: WebRTC gathers no host or server-reflexive candidate, and a dns-prefetch link (markup or script) resolves no name', async ({ page, env }) => {
  test.setTimeout(600_000)
  await page.locator('.rail').waitFor()
  const botId = ((await call(env, 'GET', '/api/agents')) as { id: string; name: string }[]).find((b) => b.name === 'Bot 05')!.id
  writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before),
    'pn-open': { match: 'pn open', steps: [step({ action: 'preview_open', url: `http://127.0.0.1:${port}/rtc` })] },
    'pn-dns': { match: 'pn dns', steps: [step({ action: 'preview_open', url: `http://127.0.0.1:${port}/dns` })] },
  }))
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator(`.rail [data-id="${botId}"]`).first().click()
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
  const dir = mkdtempSync(join(tmpdir(), 'bl-netlog-')), netlog = join(dir, 'net.json')
  try {
    await env.app.evaluate(({ netLog }, f) => netLog.startLogging(f as string, { captureMode: 'default' }), netlog)
    await runTurn(env, botId, 'pn open')
    const g = (await guestOf(env, `agentpreview:${botId}`, `:${port}/rtc`))!
    expect(g).toBeTruthy()
    const cands = await inGuest<string[] | string>(env, g, `new Promise((res) => { const c = []; const p = new RTCPeerConnection(); p.createDataChannel('x'); p.onicecandidate = (e) => { if (e.candidate) c.push(e.candidate.candidate); else res(c) }; p.createOffer().then((o) => p.setLocalDescription(o)); setTimeout(() => res(c), 8000) })`)
    test.info().annotations.push({ type: 'ice-candidates', description: JSON.stringify(cands) })
    expect(cands, 'no host, srflx or any other candidate leaves the preview: nothing is gathered off the dead proxy').toEqual([])
    await runTurn(env, botId, 'pn dns')
    await sleep(2500)
    await env.app.evaluate(({ netLog }) => netLog.stopLogging())
    const log = JSON.parse(readFileSync(netlog, 'utf8')) as { constants: { logEventTypes: Record<string, number> }; events: { type: number; params?: unknown }[] }
    const types = new Set(['HOST_RESOLVER_MANAGER_JOB', 'HOST_RESOLVER_MANAGER_REQUEST', 'DNS_TRANSACTION'].map((n) => log.constants.logEventTypes[n]))
    const looked = (n: string) => log.events.filter((e) => types.has(e.type) && JSON.stringify(e.params ?? {}).includes(n)).length
    test.info().annotations.push({ type: 'name-lookups', description: JSON.stringify({ markup: looked(LEAK), script: looked(`dyn-${LEAK}`) }) })
    expect(looked(LEAK), 'the dns-prefetch link in the markup').toBe(0)
    expect(looked(`dyn-${LEAK}`), 'the one a script adds later').toBe(0)
  } finally {
    await env.app.evaluate(({ netLog }) => netLog.stopLogging()).catch(() => {})
    rmSync(dir, { recursive: true, force: true })
  }
})
