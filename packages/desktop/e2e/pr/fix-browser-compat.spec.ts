import { expect, test } from '../fixtures'
import { createServer, type Server } from 'node:http'
import { execFile, execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Page } from '@playwright/test'
import { dismissAddress, gotoUrl } from '../stage'

// Browser-compat matrix: what behaves like a normal Chrome tab in Boathouse's webviews (owner tab = persist:boathouse-web, Bot tab = persist:bot-<id>) and what does not.
// fix/browser-compat: the first test asserts this PR's fixes on an owner tab (find, UA, zoom, fullscreen, popups, target=_blank; results in after-A-fixes.json). The matrix and real-site tests below only record (after-A.json, sites*.json). Local fixture pages; real sites only with REAL_SITES=1.
const here = dirname(fileURLToPath(import.meta.url))
const OUT = process.env.COMPAT_OUT ?? '/Users/natejly/Desktop/personal-agent/qa-shots/browser-compat'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

type S = 'pass' | 'fail' | 'partial' | 'n/a' | 'timeout' | 'manual'
type Cell = [S, string] | undefined
type Who = 'owner' | 'bot'
type Res = { v?: any; err?: string; timeout?: boolean }
interface Row { id: string; area: string; owner: S; bot: S; detail: string; ownerDetail: string; botDetail: string }
const rows: Row[] = []
let pageRef: Page | undefined
const notes: Record<string, unknown> = {}
const clip = (s: unknown, n = 700) => { const t = typeof s === 'string' ? s : JSON.stringify(s); return t && t.length > n ? t.slice(0, n) + '…' : String(t) }
function rec(id: string, area: string, owner: Cell, bot: Cell): void {
  if (pageRef?.isClosed() && !notes.mainPageClosedBy) notes.mainPageClosedBy = id
  const o = owner ?? ['n/a', ''], b = bot ?? ['n/a', '']
  rows.push({ id, area, owner: o[0], bot: b[0], ownerDetail: o[1], botDetail: b[1], detail: `owner: ${o[1] || '-'} | bot: ${b[1] || '-'}` })
  save()
}
const save = () => writeFileSync(`${OUT}/after-A.json`, JSON.stringify({ at: new Date().toISOString(), notes, rows }, null, 2))
const R = (res: Res, f: (v: any) => Cell): Cell => res.timeout ? ['timeout', 'probe timed out'] : res.err ? ['fail', 'error: ' + clip(res.err)] : f(res.v)

// ---------------- fixture server ----------------
let srv: Server, port = 0
const hits: Record<string, number> = {}
const PAGE = `<!doctype html><meta charset=utf-8><title>Compat P</title><body style="margin:0;font:16px sans-serif">
<p id=lorem>lorem ipsum lorem ipsum lorem ipsum lorem ipsum lorem</p>
<textarea id=t rows=3 cols=40>hello world</textarea><br><input id=f type=file>
<button id=fsbtn style="position:fixed;left:400px;top:10px;width:120px;height:40px" onclick="document.documentElement.requestFullscreen().then(()=>{__r.fs='resolved'},e=>{__r.fs=e.name+': '+e.message})">fs</button><button id=cpbtn style="position:fixed;left:540px;top:10px;width:120px;height:40px" onclick="__r.hasFocus=document.hasFocus();navigator.clipboard.writeText('REALCLICK-WRITE').then(()=>{__r.cb='ok'},e=>{__r.cb='ERR '+e.name+': '+e.message})">cp</button>
<div style="position:fixed;left:0;right:0;top:140px;bottom:0;background:#eef" id=dz>drop here</div>
<script type=module>import {hello} from '/mod.js'; window.__esm=hello</script>
<script>window.__r={};window.__msgs=[];addEventListener('message',e=>window.__msgs.push({o:e.origin,d:e.data}));window.__drop=null;
addEventListener('dragover',e=>e.preventDefault());addEventListener('drop',e=>{e.preventDefault();window.__drop={files:[...e.dataTransfer.files].map(f=>f.name+':'+f.size),types:[...e.dataTransfer.types]}})</script></body>`
const SW = `self.addEventListener('install',()=>self.skipWaiting());self.addEventListener('activate',e=>e.waitUntil(clients.claim()));self.addEventListener('fetch',e=>{if(new URL(e.request.url).pathname==='/sw-ping')e.respondWith(new Response('from-sw'))})`
function makePdf(): Buffer {
  const stream = 'BT /F1 24 Tf 20 100 Td (Tabs PDF) Tj ET'
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>', `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
  let s = '%PDF-1.4\n'; const off: number[] = []
  objs.forEach((o, i) => { off.push(s.length); s += `${i + 1} 0 obj\n${o}\nendobj\n` })
  const x = s.length
  s += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + off.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`
  return Buffer.from(s)
}
test.beforeAll(async () => {
  mkdirSync(OUT, { recursive: true })
  const { WebSocketServer } = createRequire(join(here, '../../../server/package.json'))('ws')
  const wss = new WebSocketServer({ noServer: true })
  srv = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x'), p = u.pathname
    hits[p + u.search] = (hits[p + u.search] ?? 0) + 1
    const send = (type: string, body: string | Buffer, extra: Record<string, string | string[]> = {}) => { res.writeHead(200, { 'content-type': type, ...extra }); res.end(body) }
    if (p === '/mod.js') return send('text/javascript', 'export const hello = "esm-ok"')
    if (p === '/data.json') return send('application/json', '{"ok":"fetch-ok"}')
    if (p === '/sw.js') return send('text/javascript', SW, { 'service-worker-allowed': '/' })
    if (p === '/sw-ping') return send('text/plain', 'from-net')
    if (p === '/dl') return send('application/octet-stream', 'server-download-body', { 'content-disposition': 'attachment; filename="srv-dl.bin"' })
    if (p === '/dl.txt') return send('text/plain', 'plain-download-body')
    if (p === '/cookie') return send('text/html', '<title>cookie</title>cookie set<script>localStorage.setItem("bhcompat_ls","persist-me-123")</script>', { 'set-cookie': ['bhcompat_c=persist-me-123; Max-Age=86400; Path=/'] })
    if (p === '/x.pdf') return send('application/pdf', makePdf())
    if (p === '/hdr') return send('application/json', JSON.stringify(Object.fromEntries(Object.entries(req.headers).filter(([k]) => /^(user-agent|sec-ch)/.test(k)))))
    if (p === '/popupB') return send('text/html', '<title>popupB</title><script>window.opener&&window.opener.postMessage({from:"B"},"*");document.title="B opener="+(!!window.opener)+" name="+window.name+" origin="+location.origin</script>popup B')
    if (p === '/link') return send('text/html', `<title>link</title><body style="margin:0"><script>const a=document.createElement("a");a.id="l";a.href="/popupB?k=pop&n=${u.searchParams.get('n')}";a.target="_blank";const r=new URLSearchParams(location.search).get("rel");if(r)a.rel=r;a.textContent="open";a.style.cssText="position:fixed;left:10px;top:10px;width:300px;height:60px;display:block;background:#fdd";document.body.append(a)</script>`)
    if (p === '/spa/page') return send('text/html', '<title>spa</title>spa')
    send('text/html', PAGE)
  })
  srv.on('upgrade', (req, sock, head) => { if (req.url?.startsWith('/ws')) wss.handleUpgrade(req, sock, head, (ws: any) => ws.on('message', (m: any) => ws.send('echo:' + m))); else sock.destroy() })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })

let before = ''
test.beforeEach(async ({ env }) => { before = readFileSync(env.fakeScript, 'utf8') })
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

// ---------------------------------------------------------------------------------------------
// This PR's hard assertions (owner tab): find in page, Chrome user agent, zoom keys, fullscreen, popups, target=_blank.
// ---------------------------------------------------------------------------------------------
test('owner tab: find, user agent, zoom, fullscreen, popups, target=_blank', async ({ page, env }) => {
  test.setTimeout(240_000)
  const B = `http://127.0.0.1:${port}`, B2 = `http://localhost:${port}`
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const botId = ((await (await fetch(env.url + '/api/agents', { headers: auth })).json()) as { id: string; name: string }[]).find((b) => b.name === 'Bot 05')!.id
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator(`.rail [data-id="${botId}"]`).first().click()
  await page.locator('.cs-chat').waitFor()
  await page.keyboard.press(`${MOD}+i`)
  await page.keyboard.press(`${MOD}+t`)
  await gotoUrl(page, `${B}/p?k=fx`)
  const guestId = async (part: string): Promise<number> => { for (let t = 0; t < 20_000; t += 300) { const id = await env.app.evaluate(({ webContents }, p: string) => webContents.getAllWebContents().find((w) => w.getType() === 'webview' && !w.isDestroyed() && w.getURL().includes(p))?.id ?? 0, part); if (id) return id; await sleep(300) } return 0 }
  const g = await guestId('k=fx')
  expect(g, 'owner guest exists').toBeGreaterThan(0)
  const ev = (id: number, code: string): Promise<any> => env.app.evaluate(({ webContents }, a: { id: number; code: string }) => webContents.fromId(a.id)!.executeJavaScript(a.code, true), { id, code })
  const tap = (id: number) => env.app.evaluate(({ webContents }, i: number) => { const w = webContents.fromId(i)!; w.sendInputEvent({ type: 'mouseDown', x: 2, y: 2, button: 'left', clickCount: 1 } as never); w.sendInputEvent({ type: 'mouseUp', x: 2, y: 2, button: 'left', clickCount: 1 } as never) }, id)
  const out: Record<string, unknown> = {}
  const shot = (name: string) => page.screenshot({ path: `${OUT}/${name}.png` }).catch(() => {})
  const focusGuest = () => env.app.evaluate(({ webContents, BrowserWindow, app }, id: number) => { const wc = webContents.fromId(id)!; app.focus({ steal: true }); const h = wc.hostWebContents; if (h) BrowserWindow.fromWebContents(h)?.focus(); wc.focus() }, g)

  // user agent
  const id = await ev(g, `({ua:navigator.userAgent,brands:navigator.userAgentData&&navigator.userAgentData.brands.map(b=>b.brand+'/'+b.version)})`)
  out.identity = id
  out.headers = await env.app.evaluate(async ({ webContents }, i: number) => { const wc = webContents.fromId(i)!; return wc.executeJavaScript(`fetch('/hdr').then(r=>r.json())`) }, g)
  expect(id.ua).toMatch(/Electron\//) // the browser says what it is: the plain Chrome string made Cloudflare's check fail (main/webGuard.ts PLAIN_UA_HOSTS)
  expect(id.ua).toMatch(/Chrome\/\d+/)

  // find in page: ⌘F typed in the page leaves through the guest's before-input-event to the app (a real OS keystroke is not available from automation: wc.sendInputEvent drives the same path)
  const key = (keyCode: string) => env.app.evaluate(({ webContents }, a: { id: number; keyCode: string }) => { const wc = webContents.fromId(a.id)!; const modifiers = [process.platform === 'darwin' ? 'meta' : 'control'] as any; wc.sendInputEvent({ type: 'keyDown', keyCode: a.keyCode, modifiers }); wc.sendInputEvent({ type: 'keyUp', keyCode: a.keyCode, modifiers }) }, { id: g, keyCode })
  await focusGuest()
  await key('f')
  await page.getByRole('textbox', { name: 'Find in page' }).fill('lorem')
  await expect(page.locator('.web-find .hint')).toHaveText(/^\d+ of [1-9]\d*$/, { timeout: 8000 })
  out.find = await page.locator('.web-find .hint').textContent()
  await page.getByRole('button', { name: 'Close find' }).click()

  // zoom keys through the guest's before-input-event (a real OS keystroke is not available from automation: wc.sendInputEvent drives the same path)
  await focusGuest()
  const zoom = () => env.app.evaluate(({ webContents, BrowserWindow }, i: number) => ({ guest: +webContents.fromId(i)!.getZoomLevel().toFixed(2), host: BrowserWindow.getAllWindows().map((w) => +w.webContents.getZoomLevel().toFixed(2)) }), g)
  const z0 = await zoom()
  await key('='); await key('='); await sleep(300)
  const z1 = await zoom()
  await key('-'); await sleep(300)
  const z2 = await zoom()
  await key('0'); await sleep(300)
  const z3 = await zoom()
  out.zoom = { z0, z1, z2, z3 }
  expect(z0.guest).toBe(0); expect(z1.guest).toBe(1); expect(z2.guest).toBe(0.5); expect(z3.guest).toBe(0)
  expect(z1.host.every((h) => h === 0), 'app chrome not zoomed').toBe(true)

  // fullscreen
  await focusGuest()
  await shot('fix-fullscreen-before')
  await ev(g, `window.__fs='pending';document.documentElement.requestFullscreen().then(()=>{window.__fs='resolved'},e=>{window.__fs=e.name+': '+e.message});1`)
  await sleep(1500)
  const fs = await ev(g, `({fs:window.__fs,el:document.fullscreenElement&&document.fullscreenElement.tagName,iw:innerWidth,ih:innerHeight})`)
  const win = (await env.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.getContentBounds()))).sort((a, b) => b.width * b.height - a.width * a.height) // the main window is the largest (a small status window may exist)
  out.fullscreen = { fs, win }
  await shot('fix-fullscreen-after')
  expect(fs.fs).toBe('resolved')
  expect(fs.iw, 'the page fills the window width').toBeGreaterThanOrEqual(win[0].width - 2); expect(fs.ih, 'and its height').toBeGreaterThanOrEqual(win[0].height - 2)
  // Leaving: a navigation ends HTML fullscreen. Pressing Escape or exitFullscreen() stalled the automation's main-process calls on this loaded, multi-app machine (macOS animates the exit), so Esc is not asserted here.
  await env.app.evaluate(({ webContents }, i: number) => { void webContents.fromId(i)!.loadURL(`${new URL(webContents.fromId(i)!.getURL()).origin}/p?k=fx`).catch(() => 0) }, g)
  await expect.poll(() => Promise.race([ev(g, `document.fullscreenElement===null`), sleep(2500).then(() => 'slow')]), { timeout: 30_000 }).toBe(true)

  // popups: window.open with features returns a Window and the opener hears the popup, same-origin and cross-origin
  const popups: Record<string, unknown> = {}
  for (const [name, base] of [['same', B], ['cross', B2]] as const) {
    await ev(g, `location.href='${B}/p?k=fx'`); await sleep(1200); await ev(g, `window.__msgs.length=0;1`)
    await tap(g) // a popup needs a real click behind it (main/popups.ts); executeJavaScript's userGesture is not one
    const opened = await ev(g, `(()=>{window.__w=window.open('${base}/popupB?k=pop&n=${name}','bhpop','width=480,height=600');return window.__w===null?'null':typeof window.__w})()`)
    expect(opened, `window.open (${name}) returns a Window`).toBe('object')
    let msgs: unknown[] = []
    for (let t = 0; t < 8000 && !msgs.length; t += 300) { await sleep(300); msgs = await ev(g, `window.__msgs.slice()`) }
    const child = await env.app.evaluate(({ webContents, BrowserWindow, session }, n: string) => {
      const w = webContents.getAllWebContents().find((x) => x.getType() !== 'webview' && x.getURL().includes(`n=${n}`))
      if (!w) return null
      const bw = BrowserWindow.fromWebContents(w)
      return { ownerSession: w.session === session.fromPartition('persist:boathouse-web'), title: bw?.getTitle(), bounds: bw?.getContentBounds(), parent: !!bw?.getParentWindow(), menu: bw?.isMenuBarVisible() }
    }, name)
    popups[name] = { opened, msgs, child }
    expect(msgs, `opener receives postMessage (${name})`).toEqual([expect.objectContaining({ d: { from: 'B' } })])
    expect(child?.ownerSession, `popup uses the owner session (${name})`).toBe(true)
    expect(child?.title).toMatch(/^(127\.0\.0\.1|localhost)(:\d+)? — /)
    if (name === 'same') { // a link / window.open from inside the popup opens a Browser tab in the opener's window
      const t = await page.locator('.bs-tab').count()
      await env.app.evaluate(({ webContents }, a: { n: string; u: string }) => { const w = webContents.getAllWebContents().find((x) => x.getType() !== 'webview' && x.getURL().includes(`n=${a.n}`))!; w.sendInputEvent({ type: 'mouseDown', x: 2, y: 2, button: 'left', clickCount: 1 } as never); w.sendInputEvent({ type: 'mouseUp', x: 2, y: 2, button: 'left', clickCount: 1 } as never); void w.executeJavaScript(`window.open('${a.u}','_blank');1`, true) }, { n: name, u: `${B}/p?k=nested` })
      await expect(page.locator('.bs-tab')).toHaveCount(t + 1, { timeout: 8000 })
      popups.nested = { tabs: [t, t + 1] }
    }
    await ev(g, `window.__w.close();1`); await sleep(500)
  }
  out.popups = popups

  // target=_blank: a real click opens a new Browser tab
  await ev(g, `location.href='${B}/link?n=tbfix'`); await sleep(1200)
  const t0 = await page.locator('.bs-tab').count()
  await env.app.evaluate(async ({ webContents }, i: number) => { const wc = webContents.fromId(i)!; wc.focus(); for (const type of ['mouseMove', 'mouseDown', 'mouseUp'] as const) { wc.sendInputEvent({ type, x: 60, y: 40, button: 'left', clickCount: 1 } as any); await new Promise((r) => setTimeout(r, 60)) } }, g)
  await expect(page.locator('.bs-tab')).toHaveCount(t0 + 1, { timeout: 8000 })
  await expect(page.locator('.stage-divider.stage-half')).toHaveCount(0) // a new tab in the strip, not a split view
  await expect(page.locator('.stage-item.split')).toHaveCount(0)
  out.targetBlank = { tabs: [t0, await page.locator('.bs-tab').count()] }

  writeFileSync(`${OUT}/after-A-fixes.json`, JSON.stringify({ at: new Date().toISOString(), fixes: out }, null, 2))
})

test('browser compat matrix (records only)', async ({ page, env }) => {
  test.skip(process.env.BROWSER_MATRIX !== '1', 'BROWSER_MATRIX=1 to run (25 min, records only)')
  test.setTimeout(1_500_000)
  pageRef = page
  const B = `http://127.0.0.1:${port}`, B2 = `http://localhost:${port}`
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const call = async (m: string, p: string, body?: unknown) => { const r = await fetch(env.url + p, { method: m, headers: auth, body: body === undefined ? undefined : JSON.stringify(body) }); if (!r.ok) throw new Error(`${m} ${p} ${r.status} ${await r.text()}`); return r.json() as Promise<any> }
  const downloads = mkdtempSync(join(tmpdir(), 'bh-compat-dl-'))
  const dirs = { owner: join(downloads, 'owner'), bot: join(downloads, 'bot') }
  mkdirSync(dirs.owner); mkdirSync(dirs.bot)
  const gid: Record<Who, number> = { owner: 0, bot: 0 }
  const fixtureFile = join(downloads, 'upload-me.txt'); writeFileSync(fixtureFile, 'hello upload')

  // ---------- helpers: main-process probes against a guest webContents ----------
  const ev = (who: Who | number, code: string, o: { gesture?: boolean; ms?: number } = {}): Promise<Res> =>
    env.app.evaluate(async ({ webContents }, a: any) => {
      const wc = webContents.fromId(a.id)
      if (!wc || wc.isDestroyed()) return { err: 'no guest ' + a.id }
      const to = new Promise<any>((r) => setTimeout(() => r({ timeout: true }), a.ms))
      const run = wc.executeJavaScript(a.code, a.gesture).then((v: any) => ({ v }), (e: any) => ({ err: String(e) }))
      return Promise.race([run, to])
    }, { id: typeof who === 'number' ? who : gid[who], code, gesture: o.gesture ?? true, ms: o.ms ?? 15_000 }) as Promise<Res>
  const fn = (f: Function, arg?: unknown) => `(${f.toString()})(${arg === undefined ? '' : JSON.stringify(arg)})`
  const url = (who: Who, path: string, base = B) => `${base}${path}${path.includes('?') ? '&' : '?'}k=${who}`
  const load = (who: Who | number, u: string, ms = 15_000): Promise<string> =>
    env.app.evaluate(async ({ webContents }, a: any) => {
      const wc = webContents.fromId(a.id)!
      await new Promise<void>((res) => { let d = false; const f = () => { if (!d) { d = true; res() } }; wc.once('did-stop-loading', f); wc.loadURL(a.u).catch(f); setTimeout(f, a.ms) })
      return wc.getURL()
    }, { id: typeof who === 'number' ? who : gid[who], u, ms })
  const findGuest = (part: string): Promise<number> => env.app.evaluate(({ webContents }, p: string) => webContents.getAllWebContents().find((w) => w.getType() === 'webview' && !w.isDestroyed() && w.getURL().includes(p))?.id ?? 0, part)
  const waitGuest = async (part: string, ms = 12_000): Promise<number> => { for (let t = 0; t < ms; t += 300) { const id = await findGuest(part); if (id) return id; await sleep(300) } return 0 }
  const settle = (ms = 400) => sleep(ms)
  const pid = env.app.process().pid
  let osKeys = false
  const osa = (script: string, ms = 15_000): string => { try { return execFileSync('osascript', ['-e', script], { encoding: 'utf8', timeout: ms }).trim() } catch (e) { return 'ERR ' + String(e).replace(/\s+/g, ' ').slice(0, 140) } }
  /** A real OS keystroke into the e2e Electron app (NSMenu key equivalents included). Checks the app is frontmost first; never sends elsewhere. */
  const osaKey = (code: number, mods: string): string => osa(`tell application "System Events"\nset p to first process whose unix id is ${pid}\nset frontmost of p to true\ndelay 0.5\nif (unix id of first process whose frontmost is true) is ${pid} then\nkey code ${code} using {${mods}}\nreturn "sent"\nelse\nreturn "electron not frontmost"\nend if\nend tell`)
  const sheetSampler = (): Promise<string> => new Promise((res) => execFile('osascript', ['-e', `tell application "System Events"\nset p to first process whose unix id is ${pid}\nset out to ""\nrepeat 16 times\nset n to 0\nset wc to 0\ntry\nset wc to count of windows of p\nrepeat with w in windows of p\nset n to n + (count of sheets of w)\nend repeat\nend try\nset out to out & wc & "w/" & n & "s "\ndelay 0.05\nend repeat\nreturn out\nend tell`], { timeout: 20_000 }, (err, out) => res(err ? 'ERR ' + String(err).replace(/\s+/g, ' ').slice(0, 120) : out.trim())))
  const click = (who: Who | number, x: number, y: number, button: 'left' | 'right' = 'left') => env.app.evaluate(async ({ webContents }, a: any) => { const wc = webContents.fromId(a.id)!; wc.focus(); for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) { wc.sendInputEvent({ type, x: a.x, y: a.y, button: a.button, clickCount: 1 } as any); await new Promise((r) => setTimeout(r, 60)) } }, { id: typeof who === 'number' ? who : gid[who], x, y, button })
  const zf = (id: number) => env.app.evaluate(({ webContents }, i: number) => webContents.fromId(i)!.getZoomFactor(), id)
  const hostZoom = () => env.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => +w.webContents.getZoomFactor().toFixed(3)))
  const focusGuest = (who: Who | number) => env.app.evaluate(({ webContents, BrowserWindow, app }, id: number) => { const wc = webContents.fromId(id)!; const h = wc.hostWebContents; app.focus({ steal: true }); if (h) { const w = BrowserWindow.fromWebContents(h); w?.show(); w?.focus() } wc.focus(); return { focused: wc.isFocused(), hostFocused: h?.isFocused() } }, typeof who === 'number' ? who : gid[who])
  const tabs = () => page.locator('.bs-tab').count()
  const showTab = async (who: Who) => { try { await page.locator(who === 'bot' ? '.bs-tab[data-kind="botweb"] .bs-body' : '.bs-tab[data-kind="web"] .bs-body').first().click({ timeout: 4000 }) } catch { /* already shown */ } await settle(300) }
  const shot = async (name: string) => { try { await page.screenshot({ path: `${OUT}/${name}.png` }) } catch { /* */ } }
  const screen = (name: string): string => { try { execFileSync('screencapture', ['-x', `${OUT}/${name}.png`]); return 'screencapture ok' } catch (e) { return 'screencapture failed: ' + String(e).slice(0, 80) } }
  /** Run a probe for both tabs; fn returns that tab's cell. */
  const both = async (id: string, area: string, f: (w: Who) => Promise<Cell>, only?: Who): Promise<void> => {
    const c: Record<Who, Cell> = { owner: undefined, bot: undefined }
    for (const w of ['owner', 'bot'] as Who[]) {
      if (only && w !== only) continue
      try { await showTab(w); c[w] = await f(w) } catch (e) { c[w] = ['fail', 'spec error: ' + clip(String(e), 300)] }
    }
    rec(id, area, c.owner, c.bot)
  }
  // a CDP session on a guest: reuses the Bot relay's attachment when there is one; never leaves ours behind
  const cdp = (id: number, steps: any[], o: { settleMs?: number } = {}): Promise<any> => env.app.evaluate(async ({ webContents }, a: any) => {
    const wc = webContents.fromId(a.id)!, d = wc.debugger, log: any[] = []
    let mine = false
    try { if (!d.isAttached()) { d.attach('1.3'); mine = true } } catch (e: any) { return { err: 'attach: ' + e.message } }
    const onMsg = (_e: unknown, m: string, p: any) => { if (/fileChooser|javascriptDialog|dragIntercepted/.test(m)) log.push({ m, p }) }
    d.on('message', onMsg)
    const out: any[] = []
    try {
      for (const s of a.steps) {
        if (s.js) { out.push(await Promise.race([wc.executeJavaScript(s.js, s.gesture ?? true).then((v: any) => ({ v }), (e: any) => ({ err: String(e) })), new Promise((r) => setTimeout(() => r({ timeout: true }), s.ms ?? 5000))])); continue }
        if (s.sleep) { await new Promise((r) => setTimeout(r, s.sleep)); continue }
        try { out.push(await Promise.race([d.sendCommand(s.method, s.params ?? {}), new Promise((r) => setTimeout(() => r({ timeout: true }), 5000))])) } catch (e: any) { out.push({ err: s.method + ': ' + e.message }) }
      }
    } finally { d.removeListener('message', onMsg); if (mine) { try { d.detach() } catch { /* */ } } }
    return { mine, out, log }
  }, { id, steps, ...o })

  // ---------- environment facts ----------
  notes.env = await env.app.evaluate(({ app, webContents, session }) => ({
    electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node, appVersion: app.getVersion(), platform: process.platform, arch: process.arch,
    defaultUA: session.defaultSession.getUserAgent(), partitionOwner: session.fromPartition('persist:boathouse-web').getUserAgent(),
    widevineDir: (() => { try { return require('node:fs').readdirSync(app.getAppPath()).filter((n: string) => /widevine/i.test(n)) } catch { return [] } })(),
    webviews: webContents.getAllWebContents().filter((w) => w.getType() === 'webview').length,
  }))

  // ---------- open the owner tab and a Bot tab ----------
  const botId = (await call('GET', '/api/agents')).find((b: { name: string }) => b.name === 'Bot 05').id
  await call('PUT', '/api/plugins/boathouse-browser/enabled', { enabled: true })
  const a = (await call('GET', '/api/agents')).find((b: { id: string }) => b.id === botId)
  await call('PATCH', `/api/agents/${botId}`, { plugins: [...new Set([...(a.plugins ?? []), 'boathouse-browser'])] })
  const step = (input: Record<string, unknown>) => ({ tool: 'boathouse_browser', input })
  writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), 'bc-open': { match: 'bc open the page', steps: [step({ action: 'tab_new', url: url('bot', '/p') })] } }))
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator(`.rail [data-id="${botId}"]`).first().click()
  await page.locator('.cs-chat').waitFor()
  await page.keyboard.press(`${MOD}+i`)
  await page.keyboard.press(`${MOD}+t`)
  await gotoUrl(page, url('owner', '/p'))
  gid.owner = await waitGuest('k=owner', 20_000)
  expect(gid.owner, 'owner guest exists').toBeGreaterThan(0)
  // Bot tab
  await call('POST', '/api/sendPrompt', { agentId: botId, messageId: crypto.randomUUID(), text: 'bc open the page' })
  const t0 = Date.now()
  for (;;) {
    for (const ap of await call('GET', '/api/approvals')) await call('POST', `/api/approvals/${ap.approvalId}/resolve`, { resolution: 'allow-once', actionHash: ap.actionHash }).catch(() => {})
    const st = (await call('GET', '/api/agents')).find((b: { id: string }) => b.id === botId).status
    if (st === 'idle' && Date.now() - t0 > 2500) break
    if (Date.now() - t0 > 60_000) break
    await sleep(400)
  }
  gid.bot = await waitGuest('k=bot', 15_000)
  expect(gid.bot, 'bot guest exists').toBeGreaterThan(0)
  const keep = page.locator('.bt-ctl').getByRole('button', { name: 'Keep tab' })
  if (await keep.count()) await keep.click().catch(() => {})
  notes.guests = await env.app.evaluate(({ webContents, session }, a: any) => webContents.getAllWebContents().filter((w) => w.getType() === 'webview').map((w) => ({
    id: w.id, url: w.getURL(), ua: w.getUserAgent(), ownerSession: w.session === session.fromPartition('persist:boathouse-web'), storage: w.session.storagePath, prefs: (() => { try { const p = (w as any).getLastWebPreferences(); return { plugins: p.plugins, sandbox: p.sandbox, contextIsolation: p.contextIsolation, partition: p.partition, autoplayPolicy: p.autoplayPolicy, webSecurity: p.webSecurity } } catch (e) { return String(e) } })(),
    dbg: w.debugger.isAttached(), ctxListeners: w.listenerCount('context-menu'),
  })), {})
  notes.hostWebviewAttrs = await page.evaluate(() => [...document.querySelectorAll('webview')].map((w) => ({ cls: w.className, partition: w.getAttribute('partition'), plugins: w.getAttribute('plugins'), allowpopups: w.getAttribute('allowpopups'), useragent: w.getAttribute('useragent'), webpreferences: w.getAttribute('webpreferences'), disableblink: w.getAttribute('disableblinkfeatures') })))
  await env.app.evaluate(({ webContents }, ids: number[]) => {
    ;(globalThis as any).__sends = []
    for (const id of ids) { const h = webContents.fromId(id)?.hostWebContents; if (!h || (h as any).__spied) continue; (h as any).__spied = true; const orig = h.send.bind(h); (h as any).send = (c: string, ...a: unknown[]) => { if (/^(web|botweb):/.test(c)) (globalThis as any).__sends.push(c + ' ' + JSON.stringify(a).slice(0, 140)); return orig(c, ...a) } }
  }, [gid.owner, gid.bot])
  await page.evaluate(() => { const w = window as any; w.__wo = []; try { w.desktop.web.onOpen((e: unknown) => w.__wo.push(e)) } catch (e) { w.__woErr = String(e) } })
  await shot('00-setup')

  // download logger on both sessions
  await env.app.evaluate(({ app, webContents }, a: any) => {
    ;(globalThis as any).__dl = []
    for (const id of [a.o, a.b]) {
      const wc = webContents.fromId(id)!
      wc.session.on('will-download', (_e: any, item: any) => { const rec = { who: id === a.o ? 'owner' : 'bot', url: item.getURL(), name: item.getFilename(), mime: item.getMimeType(), state: 'started', save: '' as string }; ;(globalThis as any).__dl.push(rec); setTimeout(() => { rec.save = item.getSavePath?.() ?? '' }, 50); item.once('done', (_ev: any, s: string) => { rec.state = s }) })
    }
  }, { o: gid.owner, b: gid.bot })
  const setDl = (who: Who) => env.app.evaluate(({ app }, d: string) => { app.setPath('downloads', d); return app.getPath('downloads') }, dirs[who])
  const dlLog = (): Promise<any[]> => env.app.evaluate(() => (globalThis as any).__dl ?? [])

  // =====================================================================================
  // 5a. autoplay first, while no page has had a gesture (activation is per document)
  // =====================================================================================
  const WAV = `function wav(){const sr=8000,n=sr*2;const b=new ArrayBuffer(44+n*2),v=new DataView(b);const w=(o,s)=>[...s].forEach((c,i)=>v.setUint8(o+i,c.charCodeAt(0)));w(0,'RIFF');v.setUint32(4,36+n*2,true);w(8,'WAVEfmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,sr,true);v.setUint32(28,sr*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);w(36,'data');v.setUint32(40,n*2,true);for(let i=0;i<n;i++)v.setInt16(44+i*2,Math.sin(i/10)*2000,true);return new Blob([b],{type:'audio/wav'})}`
  const autoplayJs = (muted: boolean) => `(async()=>{${WAV};const a=new Audio(URL.createObjectURL(wav()));a.volume=0.02;a.muted=${muted};let r;try{await a.play();r='resolved'}catch(e){r=e.name+': '+e.message}
    await new Promise(r=>setTimeout(r,700));return {play:r,paused:a.paused,t:+a.currentTime.toFixed(2),policyHint:'${muted ? 'muted' : 'unmuted'}',activation:navigator.userActivation?{has:navigator.userActivation.hasBeenActive}:null}})()`
  await both('5a-autoplay-unmuted-no-gesture', 'media', async (w) => { await load(w, url(w, '/p?s=ap1')); await settle(500); return R(await ev(w, autoplayJs(false), { gesture: false }), (v) => [v.play === 'resolved' && !v.paused && v.t > 0 ? 'pass' : 'fail', clip(v)]) })
  await both('5b-autoplay-muted-no-gesture', 'media', async (w) => { await load(w, url(w, '/p?s=ap2')); await settle(500); return R(await ev(w, autoplayJs(true), { gesture: false }), (v) => [v.play === 'resolved' && !v.paused && v.t > 0 ? 'pass' : 'fail', clip(v)]) })

  // 1. SPA + identity
  await both('1-spa', 'js', async (w) => {
    await load(w, url(w, '/p?s=spa')); await settle(500)
    return R(await ev(w, `(async()=>{const o={};history.pushState({},'','/spa/route1?k=${w}');o.path=location.pathname;o.back=(history.back(),await new Promise(r=>setTimeout(r,200)),location.pathname);
      o.fetch=await fetch('/data.json').then(r=>r.json()).then(j=>j.ok,e=>String(e));o.esmStatic=window.__esm;try{o.dyn=(await import('/mod.js')).hello}catch(e){o.dyn='ERR '+e.message};return o})()`),
      (v) => [v.path === '/spa/route1' && v.fetch === 'fetch-ok' && v.esmStatic === 'esm-ok' && v.dyn === 'esm-ok' ? 'pass' : 'fail', clip(v)])
  })
  await both('1b-identity', 'js', async (w) => R(await ev(w, `(()=>({ua:navigator.userAgent,brands:navigator.userAgentData&&navigator.userAgentData.brands.map(b=>b.brand+'/'+b.version),mobile:navigator.userAgentData&&navigator.userAgentData.mobile,webdriver:navigator.webdriver,plugins:navigator.plugins.length,mimeTypes:navigator.mimeTypes.length,windowChrome:typeof window.chrome,chromeKeys:window.chrome?Object.keys(window.chrome):null,languages:navigator.languages,platform:navigator.platform,vendor:navigator.vendor,hwc:navigator.hardwareConcurrency}))()`),
    (v) => { const bad = [!/Electron\//.test(v.ua) ? 'UA hides Electron' : '', v.windowChrome === 'undefined' ? 'no window.chrome' : '', v.plugins === 0 ? 'plugins=0' : '', !v.brands ? 'no userAgentData' : /Electron/i.test(JSON.stringify(v.brands)) ? 'brands has Electron' : ''].filter(Boolean); return [bad.length ? 'fail' : 'pass', (bad.length ? 'differs from Chrome: ' + bad.join(', ') + ' || ' : '') + 'NOTE navigator.webdriver=' + v.webdriver + ' is a Playwright-launch artifact, not judged || ' + clip(v)] }))

  // 2. graphics
  await both('2-gfx', 'gfx', async (w) => {
    await load(w, url(w, '/p?s=gfx'))
    return R(await ev(w, `(async()=>{const o={};const c=document.createElement('canvas');c.width=c.height=8;const x=c.getContext('2d');x.fillStyle='#f00';x.fillRect(0,0,8,8);o.canvas2d=Array.from(x.getImageData(0,0,1,1).data).join(',');
      for(const k of ['webgl','webgl2']){const g=document.createElement('canvas').getContext(k);if(!g){o[k]=null;continue}const e=g.getExtension('WEBGL_debug_renderer_info');o[k]={version:g.getParameter(g.VERSION),renderer:e?g.getParameter(e.UNMASKED_RENDERER_WEBGL):'(no debug ext)',vendor:e?g.getParameter(e.UNMASKED_VENDOR_WEBGL):''}}
      o.gpuApi=!!navigator.gpu;try{const ad=navigator.gpu&&await Promise.race([navigator.gpu.requestAdapter(),new Promise(r=>setTimeout(()=>r('timeout'),5000))]);o.webgpu=ad===null?'null adapter':ad==='timeout'?'timeout':ad?{vendor:ad.info&&ad.info.vendor,arch:ad.info&&ad.info.architecture}:'no navigator.gpu'}catch(e){o.webgpu='ERR '+e.message};return o})()`),
      (v) => [v.canvas2d === '255,0,0,255' && v.webgl && v.webgl2 ? (v.webgpu && typeof v.webgpu === 'object' ? 'pass' : 'partial') : 'fail', clip(v)])
  })

  // 3. service worker + storage
  await both('3-storage-sw', 'storage', async (w) => {
    await load(w, url(w, '/p?s=sw'))
    const r1 = await ev(w, `(async()=>{const o={};try{const reg=await navigator.serviceWorker.register('/sw.js',{scope:'/'});o.registered=!!reg;const rd=await Promise.race([navigator.serviceWorker.ready,new Promise(r=>setTimeout(()=>r(null),8000))]);o.ready=!!rd}catch(e){o.sw='ERR '+e.name+': '+e.message}
      try{const c=await caches.open('t');await c.put('/x',new Response('cached'));o.cache=await(await c.match('/x')).text()}catch(e){o.cache='ERR '+e.message}
      try{o.idb=await new Promise((res,rej)=>{const q=indexedDB.open('bhc',1);q.onupgradeneeded=()=>q.result.createObjectStore('s');q.onsuccess=()=>{const d=q.result;const t=d.transaction('s','readwrite');t.objectStore('s').put('v','k');t.oncomplete=()=>{const g=d.transaction('s').objectStore('s').get('k');g.onsuccess=()=>res(g.result)}};q.onerror=()=>rej(q.error)})}catch(e){o.idb='ERR '+e.message}
      try{localStorage.setItem('a','b');o.ls=localStorage.getItem('a')}catch(e){o.ls='ERR '+e.message};return o})()`)
    await env.app.evaluate(({ webContents }, id: number) => { const wc = webContents.fromId(id)!; return new Promise<void>((r) => { wc.once('did-stop-loading', () => r()); wc.reload(); setTimeout(r, 8000) }) }, gid[w])
    await settle(600)
    const r2 = await ev(w, `(async()=>({controller:!!navigator.serviceWorker.controller,ping:await fetch('/sw-ping').then(r=>r.text()).catch(e=>'ERR '+e.message)}))()`)
    if (r1.timeout || r2.timeout) return ['timeout', clip({ r1, r2 })]
    if (r1.err || r2.err) return ['fail', clip({ r1, r2 })]
    const ok = r1.v.registered && r1.v.ready && r1.v.cache === 'cached' && r1.v.idb === 'v' && r1.v.ls === 'b' && r2.v.controller && r2.v.ping === 'from-sw'
    return [ok ? 'pass' : (r1.v.cache === 'cached' && r1.v.idb === 'v' && r1.v.ls === 'b' ? 'partial' : 'fail'), clip({ first: r1.v, afterReload: r2.v })]
  })

  // 4. websocket
  await both('4-websocket', 'net', async (w) => { await load(w, url(w, '/p?s=ws')); return R(await ev(w, `new Promise(res=>{const s=new WebSocket('ws://127.0.0.1:${port}/ws');const t=setTimeout(()=>res({state:s.readyState,got:null,timeout:true}),6000);s.onopen=()=>s.send('ping');s.onmessage=e=>{clearTimeout(t);res({got:e.data});s.close()};s.onerror=()=>{clearTimeout(t);res({err:'ws error',state:s.readyState})}})`), (v) => [v.got === 'echo:ping' ? 'pass' : 'fail', clip(v)]) })

  // 5. media: codecs, play with gesture, fullscreen, EME
  await both('5c-codecs', 'media', async (w) => R(await ev(w, `(()=>{const v=document.createElement('video'),a=document.createElement('audio'),q=(e,t)=>e.canPlayType(t)||'no';return {h264:q(v,'video/mp4; codecs="avc1.42E01E"'),aac:q(a,'audio/mp4; codecs="mp4a.40.2"'),mp3:q(a,'audio/mpeg'),vp9:q(v,'video/webm; codecs="vp9"'),av1:q(v,'video/mp4; codecs="av01.0.05M.08"'),opus:q(a,'audio/webm; codecs="opus"'),hevc:q(v,'video/mp4; codecs="hvc1.1.6.L93.B0"'),hlsNative:q(v,'application/vnd.apple.mpegurl'),mse:!!window.MediaSource,mseH264:window.MediaSource?MediaSource.isTypeSupported('video/mp4; codecs="avc1.42E01E,mp4a.40.2"'):null}})()`),
    (v) => [v.h264 !== 'no' && v.aac !== 'no' && v.vp9 !== 'no' && v.opus !== 'no' ? (v.hevc === 'no' ? 'partial' : 'pass') : 'fail', clip(v)]))
  await both('5d-play-with-gesture', 'media', async (w) => { await load(w, url(w, '/p?s=pg')); return R(await ev(w, autoplayJs(false), { gesture: true }), (v) => [v.play === 'resolved' && v.t > 0 ? 'pass' : 'fail', clip(v)]) })
  await both('5e-fullscreen', 'media', async (w) => {
    await load(w, url(w, '/p?s=fs')); await settle(500); const fo = await focusGuest(w)
    await ev(w, `(()=>{window.__fs='pending';document.documentElement.requestFullscreen().then(()=>{window.__fs='resolved'},e=>{window.__fs=e.name+': '+e.message});return 1})()`, { gesture: true })
    await settle(4000)
    const state = await ev(w, `({fs:window.__fs,el:document.fullscreenElement&&document.fullscreenElement.tagName,enabled:document.fullscreenEnabled,iw:innerWidth,ih:innerHeight})`)
    const win = await env.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((x) => ({ full: x.isFullScreen(), simple: x.isSimpleFullScreen?.() })))
    await shot(`05e-fullscreen-${w}`)
    await ev(w, `document.fullscreenElement?document.exitFullscreen().then(()=>1,()=>0):1`, { ms: 4000 })
    await settle(1200)
    await env.app.evaluate(({ BrowserWindow }) => { for (const x of BrowserWindow.getAllWindows()) { if (x.isFullScreen()) x.setFullScreen(false) } })
    await settle(1500)
    const after = await ev(w, `document.fullscreenElement?'still fullscreen':'exited'`)
    return R(state, (v) => [v.el ? 'pass' : 'fail', clip({ ...v, focus: fo, hostWindows: win, afterExit: after.v })])
  })
  await both('5f-eme', 'media', async (w) => R(await ev(w, `(async()=>{const o={};const t=(ks,cfg)=>Promise.race([navigator.requestMediaKeySystemAccess(ks,cfg).then(a=>'ok '+a.keySystem,e=>'ERR '+e.name+': '+e.message),new Promise(r=>setTimeout(()=>r('timeout'),6000))]);
    o.widevine=await t('com.widevine.alpha',[{initDataTypes:['cenc'],videoCapabilities:[{contentType:'video/mp4; codecs="avc1.42E01E"',robustness:'SW_SECURE_CRYPTO'}],audioCapabilities:[{contentType:'audio/mp4; codecs="mp4a.40.2"'}]}]);
    o.widevineBasic=await t('com.widevine.alpha',[{initDataTypes:['cenc'],videoCapabilities:[{contentType:'video/mp4; codecs="avc1.42E01E"'}]}]);
    o.clearkey=await t('org.w3.clearkey',[{initDataTypes:['webm'],videoCapabilities:[{contentType:'video/webm; codecs="vp8"'}]}]);o.fairplay=await t('com.apple.fps',[{initDataTypes:['sinf'],videoCapabilities:[{contentType:'video/mp4; codecs="avc1.42E01E"'}]}]);return o})()`, { ms: 30_000 }),
    (v) => [/^ok/.test(v.widevine) || /^ok/.test(v.widevineBasic) ? 'pass' : 'fail', clip(v)]))

  // 6. downloads
  await both('6-downloads', 'files', async (w) => {
    await setDl(w); await load(w, url(w, '/p?s=dl')); await settle(400)
    const res = await ev(w, `(async()=>{const o={};
      const b=new Blob(['blob-download-body'],{type:'text/plain'});let a=document.createElement('a');a.href=URL.createObjectURL(b);a.download='blob.txt';document.body.append(a);a.click();
      await new Promise(r=>setTimeout(r,800));
      a=document.createElement('a');a.href='/dl';a.download='';document.body.append(a);a.click();
      await new Promise(r=>setTimeout(r,800));
      a=document.createElement('a');a.href='/dl.txt';a.download='attr-dl.txt';document.body.append(a);a.click();
      await new Promise(r=>setTimeout(r,800));return 'clicked'})()`)
    await settle(2000)
    const files = existsSync(dirs[w]) ? readdirSync(dirs[w]) : []
    const log = (await dlLog()).filter((d) => d.who === w)
    const res2 = { files, log: log.map((d) => `${d.name}:${d.state}`) }
    if (res.timeout) return ['timeout', clip(res2)]
    return [files.length >= 3 ? 'pass' : files.length ? 'partial' : 'fail', clip(res2)]
  })

  // 7. file chooser + drop
  await both('7a-file-chooser', 'files', async (w) => {
    await load(w, url(w, '/p?s=fc')); await settle(400)
    const r = await cdp(gid[w], [{ method: 'Page.enable' }, { method: 'Page.setInterceptFileChooserDialog', params: { enabled: true } }, { js: `document.getElementById('f').click();1`, gesture: true }, { sleep: 800 }, { method: 'Page.setInterceptFileChooserDialog', params: { enabled: false } }])
    const opened = (r.log ?? []).filter((l: any) => l.m === 'Page.fileChooserOpened')
    return [opened.length ? 'partial' : 'fail', clip({ chooserRequestedByRenderer: opened.length, params: opened[0]?.p, cdp: r.out?.slice(0, 4), reuseRelayDebugger: r.mine === false, caveat: 'CDP intercept proves the renderer asked for a chooser; whether Electron then shows the native NSOpenPanel for a guest was not observed' })]
  })
  await both('7b-drop-files', 'files', async (w) => {
    await load(w, url(w, '/p?s=dd')); await settle(400)
    const items = { items: [], files: [fixtureFile], dragOperationsMask: 1 }
    const r = await cdp(gid[w], [{ method: 'Input.dispatchDragEvent', params: { type: 'dragEnter', x: 100, y: 200, data: items } }, { method: 'Input.dispatchDragEvent', params: { type: 'dragOver', x: 100, y: 200, data: items } }, { method: 'Input.dispatchDragEvent', params: { type: 'drop', x: 100, y: 200, data: items } }, { sleep: 400 }, { js: 'JSON.stringify(window.__drop)' }])
    const got = r.out?.at(-1)?.v
    return [got && got !== 'null' ? 'pass' : 'manual', clip({ drop: got, cdp: r.out?.slice(0, 3), note: got && got !== 'null' ? 'synthetic CDP drag delivered files to the page' : 'CDP dispatchDragEvent did not deliver a file drop; a real Finder drag onto the webview was not automatable here' })]
  })

  // 8. clipboard
  await both('8-clipboard', 'clipboard', async (w) => {
    await load(w, url(w, '/p?s=cb')); await settle(400); const fo = await focusGuest(w)
    const saved = await env.app.evaluate(({ clipboard }) => clipboard.readText())
    const mark = `bhcompat-${w}-${Date.now()}`
    const res = await ev(w, `(async()=>{const o={};try{await navigator.clipboard.writeText('${mark}-api');o.writeText='ok'}catch(e){o.writeText='ERR '+e.name+': '+e.message}
      o.afterWriteMain=null;try{o.readText=await navigator.clipboard.readText()}catch(e){o.readText='ERR '+e.name+': '+e.message}
      const t=document.getElementById('t');t.focus();t.select();try{o.execCopy=document.execCommand('copy')}catch(e){o.execCopy='ERR '+e.message}
      return o})()`)
    const mainClip = await env.app.evaluate(({ clipboard }) => clipboard.readText())
    // order matters: writeText then execCommand both write the system clipboard; re-check each alone
    await env.app.evaluate(({ clipboard }, s: string) => clipboard.writeText(s), 'seed')
    const apiOnly = await ev(w, `navigator.clipboard.writeText('${mark}-api2').then(()=>'ok',e=>'ERR '+e.name+': '+e.message)`)
    const apiMain = await env.app.evaluate(({ clipboard }) => clipboard.readText())
    await env.app.evaluate(({ clipboard }, s: string) => clipboard.writeText(s), 'seed2')
    const execOnly = await ev(w, `(()=>{const t=document.getElementById('t');t.focus();t.select();return document.execCommand('copy')})()`)
    const execMain = await env.app.evaluate(({ clipboard }) => clipboard.readText())
    await env.app.evaluate(({ clipboard }, s: string) => clipboard.writeText(s), saved)
    const d = { focus: fo, fullRun: res.v, apiWriteLandedInSystemClipboard: apiMain === `${mark}-api2`, apiOnly: apiOnly.v, execCopyLanded: execMain === 'hello world', execOnly: execOnly.v, mainAfterFull: mainClip }
    if (res.timeout) return ['timeout', clip(d)]
    const w1 = d.apiWriteLandedInSystemClipboard, w2 = d.execCopyLanded
    return [w1 && w2 ? (String(res.v?.readText).startsWith('ERR') ? 'partial' : 'pass') : w1 || w2 ? 'partial' : 'fail', clip(d)]
  })

  // 12. permissions
  await both('12-permissions', 'permissions', async (w) => {
    await load(w, url(w, '/p?s=perm')); await settle(400)
    return R(await ev(w, `(async()=>{const o={};const to=(p,ms=6000)=>Promise.race([p,new Promise(r=>setTimeout(()=>r('timeout'),ms))]);
      o.audio=await to(navigator.mediaDevices.getUserMedia({audio:true}).then(s=>{s.getTracks().forEach(t=>t.stop());return 'granted'},e=>'ERR '+e.name+': '+e.message));
      o.video=await to(navigator.mediaDevices.getUserMedia({video:true}).then(s=>{s.getTracks().forEach(t=>t.stop());return 'granted'},e=>'ERR '+e.name+': '+e.message));
      o.geo=await to(new Promise(res=>navigator.geolocation.getCurrentPosition(p=>res('granted'),e=>res('ERR code '+e.code+': '+e.message),{timeout:4000})),7000);
      o.notif={current:Notification.permission,request:await to(Notification.requestPermission())};
      o.query={};for(const n of ['camera','microphone','geolocation','notifications','clipboard-read','clipboard-write','midi','persistent-storage','push']){try{o.query[n]=(await navigator.permissions.query({name:n})).state}catch(e){o.query[n]='ERR '+e.name}}
      try{const d=await navigator.mediaDevices.enumerateDevices();o.devices=d.length;o.kinds=d.map(x=>x.kind).join(',')}catch(e){o.devices='ERR '+e.message};return o})()`, { ms: 40_000 }),
      (v) => [/granted/.test(v.audio + v.video + v.geo) ? 'pass' : 'fail', clip(v)])
  })

  // 13. webauthn (needs a valid rp id: localhost)
  await both('13-webauthn', 'auth', async (w) => {
    await load(w, url(w, '/p?s=wa', B2)); await settle(400)
    return R(await ev(w, `(async()=>{const o={pkc:typeof PublicKeyCredential};try{o.uvpaa=await Promise.race([PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(),new Promise(r=>setTimeout(()=>r('timeout'),5000))])}catch(e){o.uvpaa='ERR '+e.message}
      try{o.condMed=await PublicKeyCredential.isConditionalMediationAvailable()}catch(e){o.condMed='ERR '+e.message}
      try{const c=await Promise.race([navigator.credentials.create({publicKey:{challenge:new Uint8Array(32),rp:{name:'t',id:'localhost'},user:{id:new Uint8Array(8),name:'u',displayName:'u'},pubKeyCredParams:[{type:'public-key',alg:-7}],timeout:10000}}).then(c=>'created '+c.type,e=>'ERR '+e.name+': '+e.message),new Promise(r=>setTimeout(()=>r('timeout 15s'),15000))]);o.create=c}catch(e){o.create='THREW '+e.message};return o})()`, { ms: 30_000 }),
      (v) => [/^created/.test(v.create) ? 'pass' : v.create === 'timeout 15s' ? 'timeout' : 'fail', clip(v)])
  })

  // 9. popups (OAuth style) + 10. target=_blank
  const popupTest = async (id: string, base2: string, label: string) => {
    const c: Record<Who, Cell> = { owner: undefined, bot: undefined }
    for (const w of ['owner', 'bot'] as Who[]) {
      try {
        await showTab(w)
        const n = `${id}${w}`
        await load(w, url(w, '/p?s=pop' + n)); await settle(400)
        const t0 = await tabs()
        const ret = await ev(w, `(()=>{const r=window.open('${base2}/popupB?k=pop&n=${n}','auth','width=500,height=600');return {ret:r===null?'null':typeof r,closed:r&&r.closed}})()`, { gesture: true })
        await settle(2500)
        const t1 = await tabs()
        const gp = await findGuest(`n=${n}`)
        const info = gp ? await ev(gp, `({url:location.href,title:document.title,opener:!!window.opener,name:window.name})`) : undefined
        const msgs = await ev(w, `JSON.stringify(window.__msgs)`)
        await shot(`09-${id}-${w}`)
        const got = String(msgs.v ?? '').includes('"from":"B"')
        c[w] = [got ? 'pass' : w === 'owner' && t1 > t0 ? 'partial' : 'fail', clip({ windowOpenReturned: ret.v ?? ret, tabsBeforeAfter: [t0, t1], newGuest: !!gp, popupSees: info?.v, openerGotMessage: got, msgs: msgs.v, mainSentToRenderer: await env.app.evaluate(() => (globalThis as any).__sends.splice(0)), webOpenIpcSeenByRenderer: await page.evaluate(() => (window as any).__wo), webviewsInDom: await page.evaluate(() => document.querySelectorAll('webview').length), tabTitles: await page.locator('.bs-tab').allInnerTexts() })]
        await load(w, url(w, '/p?s=after' + n))
      } catch (e) { c[w] = ['fail', 'spec error: ' + clip(String(e), 300)] }
    }
    rec(id, `popup ${label}`, c.owner, c.bot)
  }
  await popupTest('9a-popup-same-origin', B, 'same-origin')
  await popupTest('9b-popup-cross-origin', B2, 'cross-origin (localhost vs 127.0.0.1)')
  await both('10-target-blank', 'popup', async (w) => {
    const out: any = {}
    for (const rel of ['', 'opener', 'noopener']) {
      const n = `tb${w}${rel || 'none'}`
      await load(w, url(w, `/link?n=${n}&rel=${rel}`)); await settle(500)
      const t0 = await tabs()
      await env.app.evaluate(async ({ webContents }, id: number) => { const wc = webContents.fromId(id)!; wc.focus(); for (const type of ['mouseMove', 'mouseDown', 'mouseUp'] as const) { wc.sendInputEvent({ type, x: 60, y: 40, button: 'left', clickCount: 1 } as any); await new Promise((r) => setTimeout(r, 60)) } }, gid[w])
      await settle(2200)
      const t1 = await tabs(), gp = await findGuest(`/popupB?k=pop&n=${n}`)
      const info = gp ? (await ev(gp, `({opener:!!window.opener,title:document.title})`)).v : null
      out[rel || 'plain'] = { tabs: [t0, t1], newGuest: !!gp, info }
    }
    return [w === 'owner' ? (out.plain.newGuest ? (out.opener.info?.opener ? 'pass' : 'partial') : 'fail') : 'fail', clip(out)]
  })

  // 9c/9d diagnostics (owner only, run after the popup rows because they replace the guest's window-open handler): is Electron calling a handler at all, and does a web:open reach the renderer?
  {
    const out: any = {}
    out.listeners = await env.app.evaluate(({ webContents }, id: number) => { const wc = webContents.fromId(id)!; return { willNavigate: wc.listenerCount('will-navigate'), beforeInput: wc.listenerCount('before-input-event'), certificateError: wc.listenerCount('certificate-error'), didNavigate: wc.listenerCount('did-navigate') } }, gid.owner)
    await showTab('owner'); await focusGuest('owner')
    await env.app.evaluate(({ webContents }, id: number) => { const wc = webContents.fromId(id)!; ;(globalThis as any).__wo2 = []; wc.setWindowOpenHandler((d) => { (globalThis as any).__wo2.push(d.url + ' | ' + d.disposition + ' | ' + d.frameName); return { action: 'deny' } }) }, gid.owner)
    await load('owner', url('owner', '/p?s=diag1')); await settle(400)
    out.windowOpenReturned = (await ev('owner', `(()=>{const r=window.open('${B}/popupB?k=pop&n=diag1','x','width=500,height=600');return r===null?'null':typeof r})()`)).v
    await settle(800)
    out.logOnlyHandlerWasCalledWith = await env.app.evaluate(() => (globalThis as any).__wo2.splice(0))
    // now a handler that forwards like main/web.ts does
    await env.app.evaluate(({ webContents }, id: number) => { const wc = webContents.fromId(id)!; wc.setWindowOpenHandler((d) => { wc.hostWebContents?.send('web:open', { guestId: wc.id, url: d.url }); return { action: 'deny' } }) }, gid.owner)
    const t0 = await tabs()
    await load('owner', url('owner', '/p?s=diag2')); await settle(400)
    await ev('owner', `window.open('${B}/popupB?k=pop&n=diag2','x');1`)
    await settle(2500)
    out.tabsBeforeAfterForwardingHandler = [t0, await tabs()]
    out.newGuestOpened = !!(await findGuest('/popupB?k=pop&n=diag2'))
    await shot('09d-forwarding-handler')
    rec('9c-window-open-handler-diag', 'popup', ['partial', clip({ ...out, note: 'diagnostic only: replaced the guest handler with a logging one, then with one that forwards web:open like main/web.ts' })], undefined)
  }

  // 9e experiment: the same partition but a webview created WITH allowpopups (the app's own <webview> has none). Does the app's real handler then run and forward web:open?
  {
    await env.app.evaluate(() => { ;(globalThis as any).__sends.length = 0 })
    await page.evaluate((u) => { const v = document.createElement('webview'); v.id = 'bc-ap'; v.setAttribute('partition', 'persist:boathouse-web'); v.setAttribute('allowpopups', ''); v.setAttribute('src', u); v.style.cssText = 'position:fixed;left:0;top:0;width:300px;height:200px;z-index:99999'; document.body.append(v) }, `${B}/p?k=ap`)
    const apId = await waitGuest('k=ap', 15_000)
    let d: any = { guest: apId }
    if (apId) {
      await settle(1500)
      d.windowOpenReturned = (await ev(apId, `(()=>{const r=window.open('${B}/popupB?k=pop&n=ap1','x');return r===null?'null':typeof r})()`)).v
      await settle(1500)
      d.mainSentToRenderer = await env.app.evaluate(() => (globalThis as any).__sends.splice(0))
    }
    await page.evaluate(() => document.getElementById('bc-ap')?.remove())
    rec('9e-allowpopups-experiment', 'popup', [/web:open/.test(JSON.stringify(d.mainSentToRenderer)) ? 'pass' : 'fail', clip({ ...d, note: 'experiment, not app behaviour: a throwaway <webview allowpopups> in the same owner partition' })], undefined)
  }

  // 11. dialogs (native behaviour first, no debugger attached)
  const sheetProbe = (): string => { try { return 'AppleScript sheets of window 1 of Electron: ' + execFileSync('osascript', ['-e', 'tell application "System Events" to tell process "Electron" to return (count of sheets of window 1) as string'], { encoding: 'utf8', timeout: 8000 }).trim() } catch (e) { return 'AppleScript probe unavailable: ' + String(e).replace(/\s+/g, ' ').slice(0, 110) } }
  const recover = async (w: Who, kind: string): Promise<string> => {
    await env.app.evaluate(async ({ webContents }, a: any) => { const wc = webContents.fromId(a.id)!; await Promise.race([wc.loadURL(a.u).catch(() => 0), new Promise((r) => setTimeout(r, 4000))]) }, { id: gid[w], u: url(w, `/p?s=rec-${kind}`, B2) })
    let alive = !(await ev(w, `1`, { ms: 2500 })).timeout
    let how = 'cross-origin navigation'
    if (!alive) { how = 'forcefullyCrashRenderer + reload'; await env.app.evaluate(({ webContents }, id: number) => { const wc = webContents.fromId(id)!; wc.forcefullyCrashRenderer(); setTimeout(() => { try { wc.reload() } catch { /* */ } }, 800) }, gid[w]); await settle(3000); alive = !(await ev(w, `1`, { ms: 3000 })).timeout }
    return `${how}: ${alive ? 'recovered' : 'NOT recovered'}`
  }
  const dlgJs = (kind: string) => { const arg = kind === 'prompt' ? `'q','dflt'` : `'msg'`; return `(()=>{window.__d=null;setTimeout(()=>{const t=performance.now();let r;try{r=${kind}(${arg})}catch(e){r='THREW '+e.message}window.__d={ret:r===undefined?'undefined':r===null?'null':String(r),type:typeof r,ms:Math.round(performance.now()-t)}},0);return 'scheduled'})()` }
  const cdpDialog = (id: number, kind: string): Promise<any> => env.app.evaluate(async ({ webContents }, a: any) => {
    const wc = webContents.fromId(a.id)!, d = wc.debugger, events: any[] = []
    let mine = false
    try { if (!d.isAttached()) { d.attach('1.3'); mine = true } } catch (e: any) { return { err: 'attach ' + e.message } }
    const handled: string[] = []
    const on = (_e: unknown, m: string, p: any) => { if (m === 'Page.javascriptDialogOpening') { events.push({ type: p.type, message: p.message, defaultPrompt: p.defaultPrompt, hasBrowserHandler: p.hasBrowserHandler }); d.sendCommand('Page.handleJavaScriptDialog', { accept: true, promptText: 'typed' }).then(() => handled.push('handled at once: ok'), (e: any) => handled.push('handle at once ERR ' + e.message)) } }
    d.on('message', on)
    const tm = (ms: number) => new Promise((r) => setTimeout(() => r('timeout'), ms))
    try {
      await d.sendCommand('Page.enable')
      wc.executeJavaScript(a.js, true)
      await new Promise((r) => setTimeout(r, 1300))
      await new Promise((r) => setTimeout(r, 700))
      const ret = await Promise.race([wc.executeJavaScript('JSON.stringify(window.__d)', true), tm(2500)])
      return { events, handled, ret }
    } finally { d.removeListener('message', on); try { await Promise.race([d.sendCommand('Page.disable'), tm(1500)]) } catch { /* */ } if (mine) { try { d.detach() } catch { /* */ } } }
  }, { id, js: dlgJs(kind) })
  for (const kind of ['alert', 'confirm', 'prompt'] as const) {
    const c: Record<Who, Cell> = { owner: undefined, bot: undefined }
    for (const w of ['owner', 'bot'] as Who[]) {
      try {
        await showTab(w); await focusGuest(w)
        await load(w, url(w, `/p?s=dlg-${kind}`)); await settle(400)
        const sampler = sheetSampler()
        await settle(150)
        await ev(w, dlgJs(kind), { gesture: true })
        await settle(1500)
        const poll = await ev(w, `JSON.stringify(window.__d)`, { ms: 2500 })
        const d: any = {}
        let st: S
        if (!poll.timeout) {
          const r = JSON.parse(String(poll.v ?? 'null')) ?? {}
          d.returned = r
          st = r.ms !== undefined && r.ms < 100 ? 'partial' : 'pass'
          d.behaviour = r.ms !== undefined && r.ms < 100 ? 'returned immediately, no blocking dialog' : `blocked ${r.ms}ms then returned by itself`
        } else {
          st = 'fail'
          d.behaviour = 'page frozen: the call never returned (a native dialog is up and nothing dismisses it)'
          await shot(`11-${kind}-${w}-blocked`)
          d.recovery = await recover(w, kind)
          await load(w, url(w, `/p?s=dlg2-${kind}`)); await settle(400)
        }
        // second look with a CDP session attached first: what the dialog manager is asked to show, and that CDP can answer it
        d.sheetSamplesWindowsSlashSheets = await sampler
        const cd = await cdpDialog(gid[w], kind)
        d.withCDP = cd
        if (/frozen|blocked/.test(d.behaviour ?? '') || cd?.ret === 'timeout') d.recovery2 = await recover(w, kind + '2')
        c[w] = [st, clip(d, 1500)]
      } catch (e) { c[w] = ['fail', 'spec error ' + clip(String(e), 300)] }
    }
    rec(`11-${kind}`, 'dialogs', c.owner, c.bot)
  }

  // 14. PDF + plugins attribute
  await both('14-pdf', 'pdf', async (w) => {
    await setDl(w)
    const dl0 = (await dlLog()).length
    await load(w, url(w, '/x.pdf'), 15_000); await settle(3500)
    const info = await env.app.evaluate(({ webContents }, id: number) => { const wc = webContents.fromId(id)!; return { url: wc.getURL(), title: wc.getTitle(), frames: wc.mainFrame.framesInSubtree.map((f) => f.url.slice(0, 90)), loading: wc.isLoading(), plugins: (() => { try { return (wc as any).getLastWebPreferences().plugins } catch { return 'n/a' } })() } }, gid[w])
    await shot(`14-pdf-${w}`)
    const dl = (await dlLog()).slice(dl0)
    const files = existsSync(dirs[w]) ? readdirSync(dirs[w]) : []
    const rendered = info.frames.some((f: string) => /^chrome-extension:/i.test(f))
    return [rendered ? 'pass' : dl.length || files.length ? 'partial' : 'fail', clip({ ...info, downloadEvents: dl.map((d) => `${d.name}:${d.state}`), filesInDownloads: files, note: 'see 14-pdf-<who>.png for whether a viewer drew' })]
  })

  // 15. find / zoom / back-forward-reload
  const finderUi = async () => {
    await showTab('owner')
    await load('owner', url('owner', '/p?s=find')); await settle(600)
    const out: any = {}
    await page.evaluate(() => { const w = window as any; w.__fe = []; document.querySelectorAll('webview.web-view').forEach((v) => v.addEventListener('found-in-page', (e: any) => w.__fe.push(JSON.stringify(e.result)))) })
    await page.getByTestId('omnibox').last().getByRole('textbox').focus().catch(() => {})
    await page.keyboard.press(`${MOD}+f`)
    out.webviewMethods = await page.evaluate(() => { const el: any = document.querySelector('webview.web-view'); return { findInContents: typeof el?.findInContents, findInPage: typeof el?.findInPage, stopFindInPage: typeof el?.stopFindInPage } })
    out.hostKeyOpensBar = await page.locator('.web-find input').first().isVisible().catch(() => false)
    if (out.hostKeyOpensBar) { await page.locator('.web-find input').first().pressSequentially('lorem', { delay: 80 }); await settle(2000); await shot('15-find-owner-open'); out.foundEvents = await page.evaluate(() => (window as any).__fe); out.count = (await page.locator('.web-find .hint').first().innerText().catch(() => '')).trim(); await page.keyboard.press('Escape'); await settle(300) }
    // page-focused ⌘F: main forwards it to the app (web:key)
    await env.app.evaluate(({ webContents }, id: number) => { const wc = webContents.fromId(id)!; wc.focus(); wc.sendInputEvent({ type: 'keyDown', keyCode: 'f', modifiers: ['meta'] } as any); wc.sendInputEvent({ type: 'keyUp', keyCode: 'f', modifiers: ['meta'] } as any) }, gid.owner)
    await settle(700)
    out.pageFocusedKeyOpensBar = await page.locator('.web-find input').first().isVisible().catch(() => false)
    if (out.pageFocusedKeyOpensBar) await page.keyboard.press('Escape')
    await shot('15-find-owner')
    return out
  }
  {
    const ui = await finderUi().catch((e) => ({ err: String(e) }))
    const main = await env.app.evaluate(async ({ webContents }, id: number) => { const wc = webContents.fromId(id)!; return new Promise<any>((res) => { const t = setTimeout(() => res('timeout'), 4000); wc.once('found-in-page', (_e, r) => { if (r.finalUpdate !== false) { clearTimeout(t); res({ matches: r.matches, active: r.activeMatchOrdinal }) } }); wc.findInPage('lorem'); setTimeout(() => wc.stopFindInPage('clearSelection'), 3000) }) }, gid.owner)
    const botMain = await env.app.evaluate(async ({ webContents }, id: number) => { const wc = webContents.fromId(id)!; return new Promise<any>((res) => { const t = setTimeout(() => res('timeout'), 4000); wc.once('found-in-page', (_e, r) => { clearTimeout(t); res({ matches: r.matches }) }); wc.findInPage('lorem') }) }, gid.bot)
    const ok = (ui as any).count && /\d+ of 5/.test((ui as any).count)
    rec('15a-find-in-page', 'chrome', [ok ? 'pass' : (main as any).matches === 5 ? 'partial' : 'fail', clip({ ui, mainFindInPage: main })], ['n/a', clip({ note: 'Bot tab has no find bar (no WebTab); main-level findInPage: ' + JSON.stringify(botMain) })])
  }
  // are OS-level keystrokes delivered to the app at all? (typing a letter into the textarea)
  {
    await showTab('owner'); await load('owner', url('owner', '/p?s=oskeys')); await focusGuest('owner'); await click('owner', 100, 50)
    await ev('owner', `document.getElementById('t').focus();document.getElementById('t').value='';1`)
    const r = osa(`tell application "System Events"\nset p to first process whose unix id is ${pid}\nset frontmost of p to true\ndelay 0.5\nif (unix id of first process whose frontmost is true) is ${pid} then\nkeystroke "q"\nreturn "sent"\nelse\nreturn "not frontmost"\nend if\nend tell`)
    await settle(500)
    const v = (await ev('owner', `document.getElementById('t').value`)).v
    osKeys = v === 'q'
    notes.osKeystrokes = { applescript: r, typedLetterArrived: osKeys, valueSeen: v, note: osKeys ? 'real OS keystrokes work' : 'System Events posts the keystroke without error but the app never receives it (Accessibility for the automation is not granted); real-key rows are therefore manual' }
  }
  {
    const o: any = {}
    const menuZoom = (id: number, asGuest: boolean, role: string) => env.app.evaluate(({ Menu, webContents, BrowserWindow }, a: any) => {
      const find = (items: any[]): any => { for (const i of items) { if (i.role?.toLowerCase() === a.role) return i; if (i.submenu) { const r = find(i.submenu.items); if (r) return r } } return null }
      const item = find(Menu.getApplicationMenu()!.items); if (!item) return 'no menu item'
      const g = webContents.fromId(a.id)!, host = g.hostWebContents!, win = BrowserWindow.fromWebContents(host)
      item.click({}, win, a.asGuest ? g : host); return 'clicked'
    }, { id, asGuest, role })
    for (const w of ['owner', 'bot'] as Who[]) {
      await showTab(w); await focusGuest(w)
      await load(w, url(w, '/p?s=zoom')); await settle(500); await focusGuest(w); await click(w, 700, 400)
      const z0 = await zf(gid[w]), h0 = await hostZoom()
      const key1 = osaKey(24, 'command down'); await settle(700)
      const z1 = await zf(gid[w]), h1 = await hostZoom()
      const key2 = osaKey(24, 'command down, shift down'); await settle(700)
      const z2 = await zf(gid[w]), h2 = await hostZoom()
      osaKey(29, 'command down'); await settle(500)
      const z3 = await zf(gid[w]), h3 = await hostZoom()
      const m1 = await menuZoom(gid[w], false, 'zoomin'); await settle(400); const mh = [await zf(gid[w]), await hostZoom()]
      await menuZoom(gid[w], false, 'resetzoom'); await settle(300)
      const m2 = await menuZoom(gid[w], true, 'zoomin'); await settle(400); const mg = [await zf(gid[w]), await hostZoom()]
      await menuZoom(gid[w], true, 'resetzoom'); await settle(300)
      await env.app.evaluate(({ webContents }, id2: number) => { const wc = webContents.fromId(id2)!; wc.setZoomFactor(1); const h = wc.hostWebContents; h?.setZoomFactor(1) }, gid[w])
      o[w] = { start: { guest: z0, host: h0 }, realCmdEquals: { key: key1, guest: z1, host: h1 }, realCmdShiftEquals: { key: key2, guest: z2, host: h2 }, realCmd0: { guest: z3, host: h3 }, menuZoomIn_focusedIsHost: { r: m1, guest: mh[0], host: mh[1] }, menuZoomIn_focusedIsGuest: { r: m2, guest: mg[0], host: mg[1] } }
    }
    o.menuItems = await env.app.evaluate(({ Menu }) => { const out: string[] = []; const walk = (items: any[], path: string) => { for (const i of items) { if (i.role || i.accelerator) out.push(`${path}/${i.role ?? i.label}${i.accelerator ? ' [' + i.accelerator + ']' : ''}`); if (i.submenu) walk(i.submenu.items, path + '/' + (i.label || i.role)) } }; walk(Menu.getApplicationMenu()?.items ?? [], ''); return out.filter((s) => /zoom|devtools|reload/i.test(s)) })
    const guestMoved = (x: any) => x.realCmdEquals.guest !== x.start.guest || x.realCmdShiftEquals.guest !== x.start.guest
    const hostMoved = (x: any) => JSON.stringify(x.realCmdEquals.host) !== JSON.stringify(x.start.host) || JSON.stringify(x.realCmdShiftEquals.host) !== JSON.stringify(x.start.host)
    const menuGuest = (x: any) => x.menuZoomIn_focusedIsGuest.guest !== x.start.guest
    const verdict = (x: any): Cell => [!osKeys ? 'manual' : guestMoved(x) ? 'pass' : 'fail', clip({ ...x, pageZoomedByRealKey: guestMoved(x), hostChromeZoomedByRealKey: hostMoved(x), menuRoleWouldZoomPageIfFocusedIsGuest: menuGuest(x) }, 1500)]
    rec('15b-zoom', 'chrome', verdict(o.owner), verdict(o.bot))
    notes.zoomMenu = o.menuItems
  }
  {
    await showTab('owner')
    const u1 = url('owner', '/p?s=nav1'), u2 = url('owner', '/p?s=nav2')
    await load('owner', u1); await load('owner', u2); await settle(600)
    const bar = page.locator('.web-bar:visible').first()
    const cur = () => env.app.evaluate(({ webContents }, id: number) => webContents.fromId(id)!.getURL(), gid.owner)
    const o: any = {}
    try {
      await bar.getByRole('button', { name: 'Back' }).click({ timeout: 4000 }); await settle(900); o.afterBack = (await cur()).includes('nav1')
      await bar.getByRole('button', { name: 'Forward' }).click({ timeout: 4000 }); await settle(900); o.afterForward = (await cur()).includes('nav2')
      const h0 = hits['/p?s=nav2&k=owner'] ?? 0
      await bar.getByRole('button', { name: 'Reload' }).click({ timeout: 4000 }); await settle(1200); o.reloadRefetched = (hits['/p?s=nav2&k=owner'] ?? 0) > h0
    } catch (e) { o.err = String(e).slice(0, 200) }
    rec('15c-back-forward-reload', 'chrome', [o.afterBack && o.afterForward && o.reloadRefetched ? 'pass' : 'fail', clip(o)], ['n/a', 'Bot tab toolbar is the Bot control strip; not exercised'])
  }

  // 16. persistence on disk
  await both('16-cookies-storage-disk', 'persistence', async (w) => {
    await load(w, url(w, '/cookie')); await settle(800)
    const info = await env.app.evaluate(async ({ webContents }, id: number) => { const wc = webContents.fromId(id)!; await wc.session.cookies.flushStore(); wc.session.flushStorageData(); return { storage: wc.session.storagePath ?? '' } }, gid[w])
    await settle(2500)
    const dir = info.storage
    let cookies = 'no storage path', ls = 'n/a'
    if (dir) {
      const tmp = mkdtempSync(join(tmpdir(), 'bh-ck-'))
      for (const f of ['Cookies', 'Cookies-wal', 'Cookies-shm']) if (existsSync(join(dir, f))) copyFileSync(join(dir, f), join(tmp, f))
      try { cookies = execFileSync('sqlite3', [join(tmp, 'Cookies'), 'select name,host_key,is_persistent,expires_utc>0 from cookies where name like "bhcompat%"'], { encoding: 'utf8' }).trim() || '(no row)' } catch (e) { cookies = 'sqlite3 failed: ' + String(e).slice(0, 120) }
      try { ls = execFileSync('grep', ['-rla', 'persist-me-123', join(dir, 'Local Storage')], { encoding: 'utf8' }).trim().split('\n').map((s) => s.split('/').pop()).join(',') || '(not found)' } catch { ls = '(not found in Local Storage)' }
    }
    return [/bhcompat_c\|127\.0\.0\.1\|1\|1/.test(cookies) && !ls.startsWith('(not found') ? 'pass' : /bhcompat_c/.test(cookies) || !ls.startsWith('(not found') ? 'partial' : 'fail', clip({ dir: dir.replace(/.*\/(Partitions\/.*)/, '$1'), cookieRow: cookies, localStorageFiles: ls, note: 'no full app restart done: checks the on-disk store only' })]
  })

  // 17. right-click + devtools
  {
    const o: any = {}
    for (const w of ['owner', 'bot'] as Who[]) {
      await showTab(w)
      await load(w, url(w, '/p?s=ctx')); await settle(500)
      const before = await env.app.evaluate(({ webContents }, id: number) => { const wc = webContents.fromId(id)!; return { ctxListeners: wc.listenerCount('context-menu'), devtoolsOpen: wc.isDevToolsOpened() } }, gid[w])
      const seen = await env.app.evaluate(async ({ webContents }, id: number) => { const wc = webContents.fromId(id)!; let fired = 0; wc.on('context-menu', () => { fired++ }); wc.focus(); for (const type of ['mouseMove', 'mouseDown', 'mouseUp'] as const) { wc.sendInputEvent({ type, x: 100, y: 60, button: 'right', clickCount: 1 } as any); await new Promise((r) => setTimeout(r, 80)) } await new Promise((r) => setTimeout(r, 600)); wc.removeAllListeners('context-menu'); return fired }, gid[w])
      await settle(500)
      await shot(`17-rightclick-${w}`)
      o[w] = { ...before, contextMenuEventsFiredOnRightClick: seen, nativeMenuScreen: w === 'owner' ? screen('17-rightclick-owner-screen') : 'skipped' }
      await page.keyboard.press('Escape')
    }
    o.devtools = await env.app.evaluate(async ({ webContents }, id: number) => { const wc = webContents.fromId(id)!; wc.sendInputEvent({ type: 'keyDown', keyCode: 'i', modifiers: ['meta', 'alt'] } as any); wc.sendInputEvent({ type: 'keyUp', keyCode: 'i', modifiers: ['meta', 'alt'] } as any); await new Promise((r) => setTimeout(r, 800)); return { openedBySyntheticKey: wc.isDevToolsOpened() } }, gid.owner)
    rec('17-context-menu-devtools', 'chrome', ['fail', clip({ ...o.owner, devtools: o.devtools, note: 'no context-menu handler registered in main/web.ts; Electron shows no default menu for a guest' })], ['fail', clip(o.bot)])
  }

  // 18. keyboard editing in a textarea: REAL OS keystrokes (osascript) into the frontmost e2e Electron app, then the same through sendInputEvent
  await both('18-keyboard-edit', 'keyboard', async (w) => {
    await load(w, url(w, '/p?s=kb')); await settle(500); await focusGuest(w)
    const state = () => ev(w, `({v:document.getElementById('t').value,sel:[document.getElementById('t').selectionStart,document.getElementById('t').selectionEnd],focused:document.activeElement&&document.activeElement.id,docFocus:document.hasFocus()})`)
    const saved = await env.app.evaluate(({ clipboard }) => clipboard.readText())
    await click(w, 100, 50) // real click into the textarea (top-left of the page)
    await ev(w, `document.getElementById('t').focus();document.getElementById('t').setSelectionRange(11,11)`)
    const o: any = { initial: (await state()).v }
    o.cmdA = { key: osaKey(0, 'command down'), sel: ((await settle(300), await state()).v as any)?.sel }
    await env.app.evaluate(({ clipboard }) => clipboard.writeText('PASTED'))
    o.cmdV = { key: osaKey(9, 'command down'), value: ((await settle(300), await state()).v as any)?.v }
    o.cmdZ = { key: osaKey(6, 'command down'), value: ((await settle(300), await state()).v as any)?.v }
    osaKey(0, 'command down'); await settle(200)
    o.cmdC = { key: osaKey(8, 'command down'), clipboard: (await settle(300), await env.app.evaluate(({ clipboard }) => clipboard.readText())) }
    // the same through synthetic events (no NSMenu): what the page gets from sendInputEvent
    await ev(w, `document.getElementById('t').focus();document.getElementById('t').setSelectionRange(0,0);document.getElementById('t').value='hello world'`)
    await env.app.evaluate(({ webContents }, id: number) => { const wc = webContents.fromId(id)!; for (const t of ['keyDown', 'keyUp']) wc.sendInputEvent({ type: t, keyCode: 'a', modifiers: ['meta'] } as any) }, gid[w])
    o.syntheticCmdA_sel = ((await settle(300), await state()).v as any)?.sel
    await env.app.evaluate(({ clipboard }, s2: string) => clipboard.writeText(s2), saved)
    const key = String(o.cmdA.key)
    if (key !== 'sent' || !osKeys) return ['manual', clip({ ...o, note: 'real keystrokes were NOT delivered to the app (see notes.osKeystrokes); menu roles for copy/paste/cut/selectall/undo/redo exist in the app menu' })]
    const ok = o.cmdA.sel?.[1] > o.cmdA.sel?.[0] && String(o.cmdV.value).includes('PASTED') && o.cmdC.clipboard === 'hello world' || (o.cmdA.sel?.[1] > 0 && String(o.cmdV.value).includes('PASTED'))
    return [ok ? 'pass' : 'fail', clip(o, 1500)]
  })

  // 17b. devtools with a real shortcut (⌥⌘I), page focused; closed again straight away
  {
    const o: any = {}
    await showTab('owner'); await load('owner', url('owner', '/p?s=dt')); await focusGuest('owner'); await click('owner', 100, 50)
    o.key = osaKey(34, 'command down, option down'); await settle(1500)
    o.state = await env.app.evaluate(({ webContents }, id: number) => { const wc = webContents.fromId(id)!; const host = wc.hostWebContents; const r = { guestDevtools: wc.isDevToolsOpened(), hostDevtools: !!host?.isDevToolsOpened() }; try { wc.closeDevTools(); host?.closeDevTools() } catch { /* */ } return r }, gid.owner)
    rec('17b-devtools-shortcut', 'chrome', [!osKeys ? 'manual' : o.state.guestDevtools ? 'pass' : 'fail', clip({ ...o, note: 'View > toggledevtools role targets the focused window (host UI), never the page' })], ['n/a', 'Bot tab: relay holds the CDP session; DevTools deliberately never opens (botRelay.ts)'])
  }

  // 5e2/8b: the same fullscreen + clipboard asks, but from a REAL click handler inside the page (user gesture the way a site gets it)
  await both('5e2-fullscreen-real-click', 'media', async (w) => {
    await load(w, url(w, '/p?s=fs2')); await settle(500); const fo = await focusGuest(w)
    await click(w, 460, 30); await settle(3500)
    const st = await ev(w, `({fs:window.__r.fs,el:document.fullscreenElement&&document.fullscreenElement.tagName,hasFocus:document.hasFocus()})`)
    const win = await env.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((x) => x.isFullScreen()))
    await shot(`05e2-fullscreen-real-${w}`)
    await ev(w, `document.fullscreenElement?document.exitFullscreen().then(()=>1,()=>0):1`, { ms: 4000 }); await settle(800)
    await env.app.evaluate(({ BrowserWindow }) => { for (const x of BrowserWindow.getAllWindows()) if (x.isFullScreen()) x.setFullScreen(false) }); await settle(1200)
    return R(st, (v) => [v.el ? 'pass' : 'fail', clip({ ...v, focus: fo, hostWindowsFullScreen: win })])
  })
  await both('8b-clipboard-real-click', 'clipboard', async (w) => {
    await load(w, url(w, '/p?s=cb2')); await settle(500); await focusGuest(w)
    const saved = await env.app.evaluate(({ clipboard }) => clipboard.readText())
    await env.app.evaluate(({ clipboard }) => clipboard.writeText('seed3'))
    await click(w, 600, 30); await settle(800)
    const st = await ev(w, `({cb:window.__r.cb,hasFocus:window.__r.hasFocus})`)
    const main = await env.app.evaluate(({ clipboard }) => clipboard.readText())
    await env.app.evaluate(({ clipboard }, s2: string) => clipboard.writeText(s2), saved)
    return R(st, (v) => [v.cb === 'ok' && main === 'REALCLICK-WRITE' ? 'pass' : 'fail', clip({ ...v, systemClipboardNow: main })])
  })

  save()
  await shot('99-final')
  await call('POST', '/api/agents/' + botId + '/stop').catch(() => {})
  test.info().annotations.push({ type: 'rows', description: String(rows.length) })
})

// ---------------------------------------------------------------------------------------------
// Real sites: REAL_SITES=1 only. Read-only: no sign-in, no forms (except typing an address into Google's first step, the standard embedded-browser check), no consent clicks.
// ---------------------------------------------------------------------------------------------
test('browser compat real sites (records only)', async ({ page, env }) => {
  test.skip(process.env.REAL_SITES !== '1', 'REAL_SITES=1 to run')
  test.setTimeout(1_200_000)
  const sites: { id: string; url: string; check?: string; bot?: boolean; settle?: number }[] = [
    { id: 'youtube', url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ', bot: true, settle: 6000, check: `(async()=>{const v=document.querySelector('video');if(!v)return{video:false};try{v.muted=true;await v.play()}catch(e){}const t0=v.currentTime;await new Promise(r=>setTimeout(r,8000));return{video:true,t0,t1:v.currentTime,paused:v.paused,readyState:v.readyState,advanced:v.currentTime>t0}})()` },
    { id: 'google-accounts', url: 'https://accounts.google.com/', bot: true, settle: 4000, check: 'GOOGLE' },
    { id: 'whatsapp', url: 'https://web.whatsapp.com/', bot: true, settle: 6000 },
    { id: 'webgl-org', url: 'https://get.webgl.org/', settle: 3000, check: `(()=>({text:document.body.innerText.slice(0,200),canvas:!!document.querySelector('canvas')}))()` },
    { id: 'webgl-aquarium', url: 'https://webglsamples.org/aquarium/aquarium.html', settle: 5000, check: `(()=>({canvas:!!document.querySelector('canvas'),fps:(document.getElementById('fps')||{}).innerText}))()` },
    { id: 'excalidraw', url: 'https://excalidraw.com/', settle: 6000, check: `(async()=>{const r=await navigator.serviceWorker.getRegistrations().then(l=>l.length).catch(()=>'ERR');return{swRegs:r,controller:!!navigator.serviceWorker.controller}})()` },
    { id: 'webauthn-io', url: 'https://webauthn.io/', settle: 3000, check: `(async()=>({pkc:typeof PublicKeyCredential,uvpaa:typeof PublicKeyCredential!=='undefined'?await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().catch(e=>'ERR'):null}))()` },
    { id: 'whatsmyua', url: 'https://www.whatsmyua.info/', settle: 4000, check: `(()=>({ua:navigator.userAgent,text:document.body.innerText.slice(0,500)}))()` },
    { id: 'shaka-eme', url: 'https://shaka-player-demo.appspot.com/', settle: 5000, check: `(async()=>{const t=(k,c)=>navigator.requestMediaKeySystemAccess(k,c).then(()=>'ok',e=>'ERR '+e.name);const cfg=[{initDataTypes:['cenc'],videoCapabilities:[{contentType:'video/mp4; codecs="avc1.42E01E"'}]}];return{widevine:await t('com.widevine.alpha',cfg),playready:await t('com.microsoft.playready',cfg)}})()` },
    { id: 'google-docs', url: 'https://docs.google.com/', settle: 4000 },
    { id: 'figma', url: 'https://www.figma.com/', settle: 5000 },
  ]
  const gid: Record<Who, number> = { owner: 0, bot: 0 }
  const B = `http://127.0.0.1:${port}`
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const call = async (m: string, p: string, body?: unknown) => { const r = await fetch(env.url + p, { method: m, headers: auth, body: body === undefined ? undefined : JSON.stringify(body) }); if (!r.ok) throw new Error(`${m} ${p} ${r.status}`); return r.json() as Promise<any> }
  const evId = (id: number, code: string, ms = 30_000): Promise<Res> => env.app.evaluate(async ({ webContents }, a: any) => { const wc = webContents.fromId(a.id); if (!wc || wc.isDestroyed()) return { err: 'no guest' }; return Promise.race([wc.executeJavaScript(a.code, true).then((v: any) => ({ v }), (e: any) => ({ err: String(e) })), new Promise((r) => setTimeout(() => r({ timeout: true }), a.ms))]) }, { id, code, ms }) as Promise<Res>
  const nav = (id: number, u: string): Promise<string> => env.app.evaluate(async ({ webContents }, a: any) => { const wc = webContents.fromId(a.id)!; await new Promise<void>((res) => { let d = false; const f = () => { if (!d) { d = true; res() } }; wc.once('did-stop-loading', f); wc.loadURL(a.u).catch(f); setTimeout(f, 25_000) }); return wc.getURL() }, { id, u })
  const findG = (p: string) => env.app.evaluate(({ webContents }, p2: string) => webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().includes(p2))?.id ?? 0, p)
  // reuse the local-section setup: owner page + Bot page via the same flow
  const botId = (await call('GET', '/api/agents')).find((b: { name: string }) => b.name === 'Bot 05').id
  await call('PUT', '/api/plugins/boathouse-browser/enabled', { enabled: true })
  const a = (await call('GET', '/api/agents')).find((b: { id: string }) => b.id === botId)
  await call('PATCH', `/api/agents/${botId}`, { plugins: [...new Set([...(a.plugins ?? []), 'boathouse-browser'])] })
  const before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), 'bc-open': { match: 'bc open the page', steps: [{ tool: 'boathouse_browser', input: { action: 'tab_new', url: `${B}/p?k=bot` } }] } }))
  // a local fixture server may not be up in this test (beforeAll ran, so it is); fine
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator(`.rail [data-id="${botId}"]`).first().click(); await page.locator('.cs-chat').waitFor()
  await page.keyboard.press(`${MOD}+i`); await page.keyboard.press(`${MOD}+t`)
  await gotoUrl(page, `${B}/p?k=owner`)
  for (let i = 0; i < 40 && !gid.owner; i++) { gid.owner = await findG('k=owner'); await sleep(300) }
  await call('POST', '/api/sendPrompt', { agentId: botId, messageId: crypto.randomUUID(), text: 'bc open the page' })
  const t0 = Date.now()
  for (;;) {
    for (const ap of await call('GET', '/api/approvals')) await call('POST', `/api/approvals/${ap.approvalId}/resolve`, { resolution: 'allow-once', actionHash: ap.actionHash }).catch(() => {})
    if ((await call('GET', '/api/agents')).find((b: { id: string }) => b.id === botId).status === 'idle' && Date.now() - t0 > 2500) break
    if (Date.now() - t0 > 60_000) break
    await sleep(400)
  }
  for (let i = 0; i < 40 && !gid.bot; i++) { gid.bot = await findG('k=bot'); await sleep(300) }
  const keep = page.locator('.bt-ctl').getByRole('button', { name: 'Keep tab' }); if (await keep.count()) await keep.click().catch(() => {})
  const BAD = /unsupported browser|update your browser|update chrome|browser (is|may be) (not supported|out of date|not secure)|not secure|couldn.t sign you in|upgrade your browser|isn.t supported|not supported/i
  const siteRows: Row[] = []
  for (const s of sites.filter((x) => !process.env.SITES_ONLY || process.env.SITES_ONLY.split(',').includes(x.id))) {
    for (const w of (s.bot ? ['owner', 'bot'] : ['owner']).filter((x) => !process.env.SITES_WHO || x === process.env.SITES_WHO) as Who[]) {
      if (!gid[w]) { siteRows.push({ id: `site-${s.id}`, area: 'real site', owner: 'n/a', bot: 'n/a', detail: `no ${w} guest`, ownerDetail: '', botDetail: '' }); continue }
      try {
        await page.locator(w === 'bot' ? '.bs-tab[data-kind="botweb"] .bs-body' : '.bs-tab[data-kind="web"] .bs-body').first().click({ timeout: 3000 }).catch(() => {})
        const tNav = Date.now(); const landed = await nav(gid[w], s.url); const navMs = Date.now() - tNav; const loadingAfterNav = await env.app.evaluate(({ webContents }, id: number) => webContents.fromId(id)!.isLoading(), gid[w]); await sleep(process.env.SITES_WHO === 'bot' ? 20_000 : (s.settle ?? 3000))
        const text = await evId(gid[w], `document.body?document.body.innerText.slice(0,6000):''`, 60_000)
        const vis = await evId(gid[w], `({hidden:document.hidden,ready:document.readyState,hasFocus:document.hasFocus()})`, 8000)
        const title = await evId(gid[w], 'document.title', 8000)
        const hit = typeof text.v === 'string' ? (BAD.exec(text.v)?.[0] ?? '') : ''
        let extra: any = null
        if (s.check === 'GOOGLE') {
          await evId(gid[w], `(()=>{const i=document.querySelector('input[type=email]');if(i){i.focus();return 'focused'}return 'no email input'})()`, 8000)
          await env.app.evaluate(({ webContents }, id: number) => { const wc = webContents.fromId(id)!; wc.focus(); wc.insertText('boathouse.compat.test@gmail.com') }, gid[w])
          await sleep(500)
          await evId(gid[w], `(()=>{const b=[...document.querySelectorAll('button')].find(x=>/^next$/i.test(x.innerText.trim()));if(b){b.click();return 'next clicked'}return 'no next button'})()`, 8000)
          await sleep(6000)
          const t2 = await evId(gid[w], `document.body.innerText.slice(0,1500)`, 10_000)
          extra = { afterNext: typeof t2.v === 'string' ? t2.v.replace(/\s+/g, ' ').slice(0, 500) : t2, unsafeBrowserText: typeof t2.v === 'string' && /not be secure|couldn.t sign you in|try using a different browser/i.test(t2.v) }
        } else if (s.check) extra = (await evId(gid[w], s.check, 40_000))
        await page.screenshot({ path: `${OUT}/site-${s.id}-${w}.png` }).catch(() => {})
        const d = { landed, navMs, stillLoadingAfterNav: loadingAfterNav, vis: vis.v ?? vis, title: title.v, unsupportedText: hit || null, textHead: typeof text.v === 'string' ? text.v.replace(/\s+/g, ' ').slice(0, 220) : text, check: extra }
        const bad = !!hit || !!extra?.unsafeBrowserText
        const unread = !!(text as Res).timeout
        siteRows.push({ id: `site-${s.id}`, area: 'real site', owner: w === 'owner' ? (bad ? 'fail' : unread ? 'timeout' : 'pass') : 'n/a', bot: w === 'bot' ? (bad ? 'fail' : unread ? 'timeout' : 'pass') : 'n/a', detail: `${w}: ${clip(d, 900)}`, ownerDetail: w === 'owner' ? clip(d, 900) : '', botDetail: w === 'bot' ? clip(d, 900) : '' })
      } catch (e) { siteRows.push({ id: `site-${s.id}`, area: 'real site', owner: 'fail', bot: 'n/a', detail: `${w}: spec error ${String(e).slice(0, 200)}`, ownerDetail: '', botDetail: '' }) }
    }
    writeFileSync(`${OUT}/sites${process.env.SITES_WHO ? '-' + process.env.SITES_WHO : ''}.json`, JSON.stringify({ at: new Date().toISOString(), rows: siteRows }, null, 2))
  }
  writeFileSync(env.fakeScript, before)
})

// Google sign-in stub (preload/googleSignin.ts): the first step must not be rejected. Made-up address, no password, no real account.
test('owner tab: Google sign-in is not rejected, window.chrome.app stays undefined elsewhere', async ({ page, env }) => {
  test.skip(process.env.REAL_SITES !== '1', 'REAL_SITES=1 to run')
  test.setTimeout(180_000)
  const B = `http://127.0.0.1:${port}`
  const auth = { authorization: `Bearer ${env.token}` }
  const botId = ((await (await fetch(env.url + '/api/agents', { headers: auth })).json()) as { id: string; name: string }[]).find((b) => b.name === 'Bot 05')!.id
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator(`.rail [data-id="${botId}"]`).first().click(); await page.locator('.cs-chat').waitFor()
  await page.keyboard.press(`${MOD}+i`); await page.keyboard.press(`${MOD}+t`)
  const findG = async (part: string): Promise<number> => { for (let t = 0; t < 20_000; t += 300) { const id = await env.app.evaluate(({ webContents }, p: string) => webContents.getAllWebContents().find((w) => w.getType() === 'webview' && !w.isDestroyed() && w.getURL().includes(p))?.id ?? 0, part); if (id) return id; await sleep(300) } return 0 }
  const ev = (id: number, code: string): Promise<any> => env.app.evaluate(({ webContents }, a: { id: number; code: string }) => webContents.fromId(a.id)!.executeJavaScript(a.code, true), { id, code })

  await gotoUrl(page, `${B}/p?k=gs-local`)
  const local = await findG('k=gs-local')
  expect(local, 'owner guest exists').toBeGreaterThan(0)
  expect(await ev(local, 'typeof window.chrome?.app')).toBe('undefined')

  await gotoUrl(page, 'https://accounts.google.com/signin')
  const g = await findG('accounts.google.com')
  expect(g, 'google guest exists').toBeGreaterThan(0)
  for (let i = 0; i < 100 && !(await ev(g, `!!document.querySelector('input#identifierId')`)); i++) await sleep(500)
  expect(await ev(g, 'typeof window.chrome?.app')).toBe('object')
  expect(await ev(g, `!!document.querySelector('input#identifierId')`), `email step missing: ${await env.app.evaluate(({ webContents }, id: number) => webContents.fromId(id)!.getURL(), g)} :: ${String(await ev(g, 'document.body.innerText.slice(0,300)')).replace(/\\s+/g, ' ')}`).toBe(true)
  await ev(g, `document.querySelector('input#identifierId').focus()`)
  await env.app.evaluate(({ webContents }, id: number) => { const wc = webContents.fromId(id)!; wc.focus(); wc.insertText('boathouse.ua.probe.7f3k2q@gmail.com') }, g)
  await sleep(500)
  await ev(g, `[...document.querySelectorAll('button')].find(x=>/^next$/i.test(x.innerText.trim()))?.click()`)
  await sleep(7000)
  const url = await env.app.evaluate(({ webContents }, id: number) => webContents.fromId(id)!.getURL(), g)
  const text = String(await ev(g, `document.body.innerText.slice(0,1500)`)).replace(/\s+/g, ' ')
  await page.screenshot({ path: `${OUT}/google-signin-ua.png` }).catch(() => {})
  test.info().annotations.push({ type: 'google', description: `${url} :: ${text.slice(0, 300)}` })
  expect(url).not.toContain('/signin/rejected')
  expect(text).not.toMatch(/may not be secure/i)
  // pass: "Couldn't find your Google Account" or a CAPTCHA; anything else is only recorded in the annotation
})

// Last on purpose: window.print() may raise a native print sheet that nothing here can dismiss, so the worker's Electron is killed by PID afterwards.
test('browser compat print (records only)', async ({ page, env }) => {
  test.skip(process.env.BROWSER_MATRIX !== '1', 'BROWSER_MATRIX=1 to run (kills the worker Electron)')
  test.setTimeout(120_000)
  const pid = env.app.process().pid
  const B = `http://127.0.0.1:${port}`
  await page.locator('.rail .rail-bot').first().click(); await page.locator('.cs-chat').waitFor()
  await page.keyboard.press(`${MOD}+i`); await page.keyboard.press(`${MOD}+t`)
  await gotoUrl(page, `${B}/p?k=owner`)
  await sleep(2500)
  const id = await env.app.evaluate(({ webContents, session }) => webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.session === session.fromPartition('persist:boathouse-web'))?.id ?? 0)
  if (!id) { rec('14b-print', 'pdf', ['n/a', 'no owner guest (earlier test did not run in this worker)'], undefined); return }
  const base = await env.app.evaluate(async ({ webContents }, a: any) => { const wc = webContents.fromId(a.id)!; await new Promise<void>((r) => { wc.once('did-stop-loading', () => r()); wc.loadURL(a.u).catch(() => r()); setTimeout(r, 8000) }); wc.executeJavaScript('setTimeout(()=>{const t=performance.now();window.__p="calling";try{window.print();window.__p="returned in "+Math.round(performance.now()-t)+"ms"}catch(e){window.__p="threw "+e.message}},0);1', true); return true }, { id, u: `${B}/p?k=owner&s=print` })
  void base
  await sleep(2500)
  const r = await env.app.evaluate(async ({ webContents }, i: number) => Promise.race([webContents.fromId(i)!.executeJavaScript('window.__p', true).then((v: any) => ({ v }), (e: any) => ({ err: String(e) })), new Promise((res) => setTimeout(() => res({ timeout: true }), 3000))]), id) as Res
  const sc = (() => { try { execFileSync('screencapture', ['-x', `${OUT}/14b-print-owner.png`]); return 'screencapture ok' } catch (e) { return 'screencapture failed' } })()
  const blocked = !!r.timeout || r.v === 'calling'
  rec('14b-print', 'pdf', [r.timeout ? 'timeout' : blocked ? 'fail' : /returned/.test(String(r.v)) ? 'partial' : 'fail', clip({ windowPrint: r.v ?? r, blocking: blocked, screenshot: sc, note: 'bot tab not tried (same webContents path)' })], ['n/a', 'not tried'])
  if (blocked && pid) { try { process.kill(pid, 'SIGKILL') } catch { /* gone */ } }
  void page
})
