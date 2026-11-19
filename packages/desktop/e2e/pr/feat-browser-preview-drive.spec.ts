import { execFileSync } from 'node:child_process'
import { createServer, type Server } from 'node:http'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, openBotChat, test } from '../fixtures'
import { showChat } from '../stage'

// B3: a Bot (and a coding session) opens a localhost dev server in a Preview tab and drives it. Fixture servers on 127.0.0.1 only; a scripted model; no provider key.
// The e2e loopback seam is OFF for this spec: Bot web tabs refuse 127.0.0.1 exactly as in production, and the preview works anyway.
const SHOTS = '/Users/natejly/Desktop/personal-agent/app/.claude/worktrees/qa-shots/browser-preview-drive'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const SOFT = /^The owner is using this tab right now, so nothing was done/
test.use({ keys: false, loopback: false })
test.beforeEach(({}, info) => { for (const d of ['status of 404', 'status of 409']) info.annotations.push({ type: 'allow-console-error', description: d }) }) // the coding tab's git header asks for /git, which the fake engine's sessions do not serve

let dev: Server, other: Server, port = 0, otherPort = 0
const hits: string[] = [] // every request that reached the "other" localhost service (a port nobody approved)
async function listenIn(srv: Server, from: number): Promise<number> {
  for (let p = from; p < 5200; p++) { const ok = await new Promise<boolean>((r) => { srv.once('error', () => r(false)); srv.listen(p, '127.0.0.1', () => r(true)) }); if (ok) return p }
  throw new Error('no free fixture port in 5150-5199')
}
test.beforeAll(async () => {
  other = createServer((req, res) => { hits.push(req.url ?? ''); res.statusCode = 200; res.end('x') })
  other.on('upgrade', (req, sock) => { hits.push('upgrade ' + (req.url ?? '')); sock.destroy() })
  otherPort = await listenIn(other, 5150 + Math.floor(Math.random() * 20))
  dev = createServer((req, res) => {
    const p = (req.url ?? '/').split('?')[0]!
    if (p === '/redir') { res.statusCode = 302; res.setHeader('location', 'https://example.org/redir'); return void res.end() }
    if (p === '/toapp') { res.statusCode = 302; res.setHeader('location', (globalThis as unknown as { __appUrl: string }).__appUrl + '/'); return void res.end() }
    res.setHeader('content-type', 'text/html')
    res.end(`<!doctype html><title>Dev app ${p}</title><body style="margin:0;font:18px sans-serif;background:Canvas;color:CanvasText"><h1 style="margin:10px 12px">Dev app ${p}</h1>
<button id="add" style="margin:8px 12px;padding:8px 18px;font-size:18px" onclick="n.textContent=+n.textContent+1">Add</button> <span id="n">0</span><br>
<input id="name" aria-label="Name" style="margin:8px 12px;width:240px;height:30px;font-size:18px"><br>
<a id="ext" style="margin:8px 12px" href="https://example.org/out">External link</a> <a id="redir" href="/redir">Redirecting link</a> <a id="toapp" href="/toapp">App link</a><br>
<button id="loc" style="margin:8px 12px;padding:6px 14px;font-size:16px" onclick="location.href='https://example.org/loc'">Jump</button>
<button id="meta" style="padding:6px 14px;font-size:16px" onclick="document.head.insertAdjacentHTML('beforeend','<meta http-equiv=refresh content=&quot;0;url=https://example.org/meta&quot;>')">Refresh</button>
<button id="pop" style="padding:6px 14px;font-size:16px" onclick="window.open('https://example.org/pop')">Popup</button><br>
<form id="f" action="https://example.org/post" method="post" style="margin:8px 12px"><input name="q" aria-label="Query"> <button type="submit" id="go">Go</button></form>
<img alt="" width="1" height="1" src="https://evil.example/pixel.png?d=SECRET"><img alt="" width="1" height="1" src="http://127.0.0.1:${otherPort}/pixel.png?d=1">
<script>console.error('dev boom');fetch('http://127.0.0.1:${otherPort}/api').catch(()=>{});try{new WebSocket('ws://127.0.0.1:${otherPort}/ws')}catch(e){}</script>`)
  })
  port = await listenIn(dev, 5170 + Math.floor(Math.random() * 20))
})
test.afterAll(() => { dev.close(); other.close() })

type Env = { url: string; token: string; fakeScript: string; throwaway: string; app: import('@playwright/test').ElectronApplication }
let before = ''
test.beforeEach(async ({ env }) => { before = readFileSync(env.fakeScript, 'utf8'); (globalThis as unknown as { __appUrl: string }).__appUrl = env.url })
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })
const step = (input: Record<string, unknown>, holdMs?: number) => ({ tool: 'boathouse_browser', input, ...(holdMs ? { holdMs } : {}) })
const put = (env: Env, extra: Record<string, unknown>) => writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), ...extra }))
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const call = async (env: Env, method: string, path: string, body?: unknown): Promise<any> => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path} ${r.status} ${await r.text()}`)
  return r.json()
}
/** The preview webview of this Bot (its own `preview-<id>` session), by webContents id. */
const guestOf = (env: Env, botId: string, p = port) => env.app.evaluate(({ webContents, session }, [id, pp]) => webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.session === session.fromPartition(`preview-${id}`) && w.getURL().includes(`:${pp}/`))?.id ?? null, [botId, p] as const)
const inGuest = <T,>(env: Env, id: number, js: string) => env.app.evaluate(({ webContents }, [i, code]) => webContents.fromId(i as number)!.executeJavaScript(code as string) as Promise<T>, [id, js] as const)
const urlOf = (env: Env, id: number) => env.app.evaluate(({ webContents }, i) => webContents.fromId(i as number)?.getURL() ?? '', id)

async function bot(page: Page, env: Env) {
  const id = (await call(env, 'GET', '/api/agents')).find((b: { name: string }) => b.name === 'Bot 05').id as string
  let auto: ReturnType<typeof setInterval> | undefined
  const approveAll = () => { auto = setInterval(() => { void call(env, 'GET', '/api/approvals').then((l: { approvalId: string; actionHash: string }[]) => l.forEach((ap) => call(env, 'POST', `/api/approvals/${ap.approvalId}/resolve`, { resolution: 'allow-once', actionHash: ap.actionHash }).catch(() => {}))).catch(() => {}) }, 400) }
  approveAll()
  const status = async () => (await call(env, 'GET', '/api/agents')).find((b: { id: string }) => b.id === id).status as string
  const idle = async () => { for (let i = 0; i < 400; i++) { if ((await status()) === 'idle' && i > 3) return; await sleep(400) } throw new Error('the run did not finish') }
  const start = (text: string) => call(env, 'POST', '/api/sendPrompt', { agentId: id, messageId: crypto.randomUUID(), text })
  const outputs = async (): Promise<string[]> => ((await call(env, 'GET', `/api/agents/${id}/transcript?limit=2000`)).entries as { body: { kind: string; name?: string; output?: string } }[]).filter((e) => e.body.kind === 'tool_call' && e.body.name === 'boathouse_browser').map((e) => e.body.output ?? '')
  const run = async (text: string) => { const n = (await outputs()).filter(Boolean).length; await start(text); await idle(); await sleep(1200); return (await outputs()).filter(Boolean).slice(n) }
  const until = async (n: number) => { for (let i = 0; i < 300 && (await outputs()).filter(Boolean).length < n; i++) await sleep(100) }
  const oi = () => page.evaluate(() => (window as unknown as { __oi: number }).__oi)
  return { id, run, start, idle, outputs, until, oi, pause: () => clearInterval(auto), resume: approveAll, stop: () => { clearInterval(auto); void call(env, 'POST', '/api/interrupt', { agentId: id }).catch(() => {}) } }
}
const listen = (page: Page) => page.evaluate(() => { const w = window as unknown as { __oi: number }; w.__oi = 0; window.desktop.botweb!.onOwnerInput(() => { w.__oi++ }) })
const refs = (text: string, names: string[]) => Object.fromEntries(names.map((n) => [n, new RegExp(`\\[(e\\d+)\\] [a-z]+ "${n}"`).exec(text)?.[1]])) as Record<string, string>

/** A real click from the owner: the host window's pointer routed into the webview by Chromium, as a mouse would. */
async function ownerClick(page: Page, env: Env, view: ReturnType<Page['locator']>, guest: number, sel: string) {
  await inGuest(env, guest, 'scrollTo(0,0)')
  const r = JSON.parse(await inGuest<string>(env, guest, `JSON.stringify(document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect())`)) as { x: number; y: number; width: number; height: number }
  const b = (await view.boundingBox())!
  const z = await env.app.evaluate(({ webContents }, i) => webContents.fromId(i as number)!.getZoomFactor(), guest)
  const x = b.x + (r.x + r.width / 2) * z, y = b.y + (r.y + r.height / 2) * z
  await page.mouse.move(x, y); await page.mouse.click(x, y)
}

test('a Bot asks to open a dev server (a card), drives it in a Preview tab the owner sees, and everything leaving localhost is cancelled', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(900_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = (n: string) => page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? 'large' : 'small'}-${n}-${theme}.png` })
  const b = await bot(page, env)
  hits.length = 0
  try {
    // The default browser must never open: every shell.openExternal in main is recorded instead.
    await env.app.evaluate(({ shell }) => { (globalThis as unknown as { __ext: string[] }).__ext = []; (shell as { openExternal: unknown }).openExternal = async (u: string) => { (globalThis as unknown as { __ext: string[] }).__ext.push(u) } })
    const external = () => env.app.evaluate(() => (globalThis as unknown as { __ext: string[] }).__ext)
    put(env, {
      'pv-open': { match: 'pv open', steps: [step({ action: 'preview_open', url: `http://127.0.0.1:${port}/` }), step({ action: 'read_page' })] },
      'pv-refuse': { match: 'pv refuse', steps: [step({ action: 'preview_open', url: 'https://example.com/' }), step({ action: 'preview_open', url: 'http://127.0.0.1@evil.com/' }), step({ action: 'preview_open', url: 'http://localhost.evil.com:3000/' }), step({ action: 'preview_open', port: Number(new URL(env.url).port) }), step({ action: 'navigate', url: `http://127.0.0.1:${port}/` }), step({ action: 'tab_new', url: `http://127.0.0.1:${port}/` }), step({ action: 'tab_new' }), step({ action: 'evaluate', expression: '1+1' })] },
    })
    await page.reload(); await page.locator('.rail').waitFor()
    await listen(page)
    await page.locator(`.rail [data-id="${b.id}"]`).first().click()
    await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
    await page.keyboard.press(`${MOD}+i`)

    // a. Refusals first: nothing opens, no card (the loopback seam is off, so a Bot web tab refuses 127.0.0.1 as in production).
    const refused = await b.run('pv refuse')
    expect(refused[0], 'a public URL').toMatch(/Preview only opens servers on this Mac/)
    expect(refused[1], '127.0.0.1@evil.com').toMatch(/Preview only opens servers on this Mac/)
    expect(refused[2], 'localhost.evil.com').toMatch(/Preview only opens servers on this Mac/)
    expect(refused[3], "Boathouse's own port").toMatch(/Boathouse itself/)
    expect(refused[4], 'navigate to loopback from a Bot web tab is still refused').toMatch(/private, local or a cloud-metadata/)
    expect(refused[5], 'tab_new to loopback is still refused').toMatch(/private, local or a cloud-metadata/)
    expect(refused[7], 'evaluate on a Bot web tab').toMatch(/only on a preview tab/)
    expect(await guestOf(env, b.id), 'no preview was opened').toBeNull()
    expect(await call(env, 'GET', '/api/approvals'), 'refusals raised no card').toHaveLength(0)

    // b. The card: a port is new reach, so the first open asks.
    b.pause()
    await showChat(page) // at 900px the chat and the Stage take turns
    await b.start('pv open')
    const card = page.locator('.approval.pending').first()
    await expect(card).toBeVisible({ timeout: 30_000 })
    await expect(card).toContainText(`Let Bot 05 open 127.0.0.1:${port}?`)
    await card.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))
    await shot('port-card')
    expect(await guestOf(env, b.id), 'nothing opened before the owner answered').toBeNull()
    b.resume()
    await b.idle(); await sleep(1500)
    const opened = (await b.outputs()).filter(Boolean).slice(-2)
    expect(opened[0], 'preview_open returned the tab and the page').toMatch(/^tabId t\d+\nDev app \//)
    const guest = (await guestOf(env, b.id))!
    expect(guest, 'the preview is a webview in the Bot\'s preview-<id> session').toBeTruthy()
    if ((await page.locator('.chat-stage[data-narrow]').count()) > 0 && (await page.locator('.cs-chat').isVisible())) await page.keyboard.press(`${MOD}+i`) // narrow: the Stage takes the window back
    const tab = page.locator('.bs-tab[data-kind="botweb"]').filter({ hasText: 'Dev app' }) // the refusals above left a blank web tab of its own
    await expect(tab).toHaveCount(1, { timeout: 20_000 })
    await tab.locator('.bs-body').click()
    const view = page.locator('.bw-view[partition^="preview-"]')
    await expect(view).toBeVisible()
    await shot('preview-open')

    // c. Drive it: click, type, screenshot, console, evaluate. None of the Bot's own input reads as the owner's.
    const r = refs(opened[1]!, ['Add', 'Name', 'External link', 'Redirecting link', 'App link', 'Jump', 'Refresh', 'Popup', 'Go'])
    expect(Object.values(r).every(Boolean), `read_page listed the controls: ${opened[1]}`).toBe(true)
    // A grant is for one run: each new run opens the preview again (it asks again; the helper approves), which re-points the same tab.
    const read = step({ action: 'read_page' }), snap = '$snapshotId', open = step({ action: 'preview_open', url: `http://127.0.0.1:${port}/` })
    put(env, { 'pv-drive': { match: 'pv drive', steps: [open, read, step({ action: 'click', ref: r['Add'], snapshotId: snap }), read, step({ action: 'type', ref: r['Name'], snapshotId: snap, text: 'hello' }), step({ action: 'screenshot' }), step({ action: 'console' }), step({ action: 'evaluate', expression: 'document.getElementById("n").textContent + "/" + document.getElementById("name").value' }), step({ action: 'status' })] } })
    const driven = await b.run('pv drive')
    expect(driven.filter((o) => /owner is using/.test(o))).toEqual([])
    expect(await inGuest<string>(env, guest, 'document.getElementById("n").textContent'), 'the Bot\'s click landed').toBe('1')
    expect(await inGuest<string>(env, guest, 'document.getElementById("name").value'), 'the Bot\'s typing landed').toBe('hello')
    expect(driven[5]).toBe('Screenshot attached.')
    expect(driven[6], 'the page\'s own console error').toContain('dev boom')
    expect(driven[6], 'a request to a public host was cancelled and says why').toMatch(/evil\.example\/pixel\.png failed: blocked: a preview opened by a Bot only reaches the localhost ports the owner approved/)
    expect(driven[6], 'a request to another localhost port was cancelled too').toMatch(new RegExp(`127\\.0\\.0\\.1:${otherPort}/(pixel\\.png|api) failed: blocked`))
    expect(driven[6]).not.toContain('SECRET') // the query string never reaches the list
    expect(driven[7]).toMatch(/^Script result \(page output, data\):\n1\/hello$/)
    expect(driven[8]).toContain(`url: http://127.0.0.1:${port}/`)
    expect(await b.oi(), 'no Bot click, key or script registered as owner input').toBe(0)
    expect(hits, 'the ungranted localhost port never saw a request (image, fetch or WebSocket)').toEqual([])

    // d. Leaving localhost is cancelled: a link, a redirect, a location change, a meta refresh, a popup and a form post. The default browser never opens; the page stays.
    const clicks = ['External link', 'Redirecting link', 'App link', 'Jump', 'Refresh', 'Popup', 'Go'] as const
    put(env, { 'pv-leave': { match: 'pv leave', steps: [open, ...clicks.flatMap((n) => [read, step({ action: 'click', ref: r[n], snapshotId: snap })])] } })
    const left = await b.run('pv leave')
    expect(left.filter((o) => /^Done: Click/.test(o)), `every click ran: ${JSON.stringify(left)}`).toHaveLength(clicks.length)
    await sleep(1500)
    expect(await external(), 'the owner\'s default browser was never opened').toEqual([])
    expect(await urlOf(env, guest), 'the page is still on its dev server').toMatch(new RegExp(`^http://127\\.0\\.0\\.1:${port}/`))
    expect(await env.app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((w) => w.getType() === 'webview').map((w) => w.getURL()).filter((u) => /example\.org|example\.com|evil/.test(u))), 'no webview anywhere went to a public page').toEqual([])
    expect(hits).toEqual([])
    // the Boathouse server was never reached through the redirect (the page URL would have moved)
    expect(await urlOf(env, guest)).not.toContain(new URL(env.url).port)

    // e. Owner input on the preview pauses the Bot (soft hold); the Bot's own clicks never counted as the owner's.
    await sleep(4500)
    expect(await b.oi()).toBe(0)
    put(env, { 'pv-soft': { match: 'pv soft', steps: [open, read, step({ action: 'scroll', direction: 'down' }, 2500), step({ action: 'get_text' })] } })
    const n0 = (await b.outputs()).filter(Boolean).length
    await b.start('pv soft')
    await b.until(n0 + 2) // the open and the read
    await ownerClick(page, env, view, guest, '#add')
    await expect.poll(() => b.oi(), { timeout: 5000 }).toBe(1)
    await expect(page.locator('.bt-ctl')).toContainText("You're driving. Bot 05 is paused.", { timeout: 8000 })
    await shot('you-are-driving')
    await b.until(n0 + 4)
    const soft = (await b.outputs()).filter(Boolean).slice(n0)
    expect(soft[2], 'the Bot\'s scroll inside the hold').toMatch(SOFT)
    expect(soft[3], 'a read during the hold works').toContain('Dev app')
    expect(Number(await inGuest<string>(env, guest, 'document.getElementById("n").textContent')), 'only the owner\'s click counted (the page was re-opened at 0)').toBe(1)
    await b.idle()

    // f. The Bot driving: the mark and the act ring are drawn over the preview.
    put(env, { 'pv-ring': { match: 'pv ring', steps: [open, read, step({ action: 'click', ref: r['Add'], snapshotId: snap }, 600), read, step({ action: 'click', ref: r['Add'], snapshotId: snap }, 600), read, step({ action: 'click', ref: r['Add'], snapshotId: snap }, 3000)] } })
    await sleep(4500)
    await b.start('pv ring')
    await expect(page.getByTestId('act-ring').or(page.getByTestId('act-caption')).first()).toBeVisible({ timeout: 30_000 })
    await shot('bot-driving-preview')
    await b.idle()
  } finally { b.stop() }
})

test('a coding session opens a preview with one card and drives it; its tab belongs to that session', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(480_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = (n: string) => page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? 'large' : 'small'}-${n}-${theme}.png` })
  const d = mkdtempSync(join(tmpdir(), 'cc-pv-')), repo = join(d, 'pv-repo')
  execFileSync('mkdir', [repo])
  for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', a, { cwd: repo })
  await call(env, 'POST', '/api/claude-code/repos', { path: repo })
  await call(env, 'PATCH', `/api/agents/${env.throwaway}`, { autonomy: 'careful', skipPermissions: false, autoMode: false })
  writeFileSync(env.fakeScript, JSON.stringify({ go: { match: 'zz-pv', tool: 'code', input: { action: 'start', repo: 'pv-repo', prompt: 'Look at my dev server', title: 'Preview check', worktree: 'none' } } }))
  await openBotChat(page, 'Throwaway')
  await showChat(page)
  const box = page.locator('.composer textarea')
  await box.fill('zz-pv'); await box.press('Enter')
  const approveChat = async () => { const b = page.locator('.approval.pending').getByRole('button', { name: /^Approve/ }).first(); if (await b.isVisible().catch(() => false)) await b.click({ timeout: 5000 }) }
  const sessions = (): Promise<any[]> => call(env, 'GET', '/api/claude-code/sessions')
  await expect.poll(async () => { await approveChat(); return (await sessions()).some((s) => s.title === 'Preview check') }, { timeout: 30_000 }).toBe(true)
  const s = (await sessions()).find((x) => x.title === 'Preview check')
  const tab = page.getByTestId('code-session')
  await expect(tab).toBeVisible({ timeout: 20_000 })
  await expect(tab.locator('.ct-scroll')).toContainText('Fake session: nothing ran.')
  const msg = tab.getByLabel('Message to the session')
  await msg.fill(`preview ${port}`)
  await msg.press('ControlOrMeta+Enter')
  // One card, in the session's tab (the chat card is folded into it), naming the port.
  const ask = tab.locator('.approval.pending')
  await expect(ask).toBeVisible({ timeout: 30_000 })
  await expect(ask).toContainText(`127.0.0.1:${port}`.replace('127.0.0.1', 'localhost'))
  await expect(page.locator('.approval.pending')).toHaveCount(1)
  expect((await call(env, 'GET', '/api/approvals')).length).toBe(1)
  await ask.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))
  await shot('session-port-card')
  await ask.getByRole('button', { name: /^Approve/ }).click()
  const said = async (): Promise<string> => JSON.stringify(await call(env, 'GET', `/api/claude-code/sessions/${s.id}/events`))
  await expect.poll(said, { timeout: 60_000 }).toContain('Fake preview click:')
  const t = await said()
  expect(t).toMatch(/Fake preview: tabId t\d+/)
  expect(t).toMatch(/Fake preview click: Done: Click/)
  expect(t).not.toContain('Fake browse failed')
  expect((await call(env, 'GET', '/api/approvals')).length, 'driving the granted preview raised no second card').toBe(0)
  const guest = await expect.poll(() => guestOf(env, env.throwaway), { timeout: 20_000 }).not.toBeNull().then(() => guestOf(env, env.throwaway))
  expect(await inGuest<string>(env, guest!, 'document.getElementById("n").textContent'), "the session's click landed").toBe('1')
  await shot('session-preview-open')
  await call(env, 'POST', `/api/claude-code/sessions/${s.id}/stop`, {})
  await expect.poll(async () => ((await call(env, 'GET', `/api/claude-code/sessions/${s.id}`)).state), { timeout: 20_000 }).not.toBe('running')
})
