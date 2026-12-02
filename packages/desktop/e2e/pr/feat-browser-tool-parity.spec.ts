import { createServer, type Server } from 'node:http'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { showChat } from '../stage'

// B2: hover, select, drag, upload, wait_for, dialog, console, status, resize and appearance on boathouse_browser, against a 127.0.0.1 fixture page, a scripted model, no provider key.
const SHOTS = '/Users/natejly/Desktop/personal-agent/app/.claude/worktrees/qa-shots/browser-tool-parity'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const SOFT = /^The owner is using this tab right now, so nothing was done/
const NOT_HANDED = /not available on a tab the owner handed to you/
let srv: Server, port = 0, dead = 0
test.use({ keys: false })
test.beforeAll(async () => {
  srv = createServer((req, res) => {
    const p = (req.url ?? '/').split('?')[0]!
    if (p === '/missing') { res.statusCode = 404; return void res.end('nope') }
    res.setHeader('content-type', 'text/html')
    res.end(`<!doctype html><title>Lab ${p}</title><body style="margin:0;font:18px sans-serif;background:Canvas;color:CanvasText"><h1 style="margin:8px 12px">Lab ${p}</h1>
<button id="hv" style="margin:8px 12px;padding:8px 16px;font-size:18px">Hover target</button><span id="tip" style="display:none">Tip revealed</span><br>
<select id="sel" aria-label="Colour" style="margin:8px 12px;font-size:18px"><option value="r">Red</option><option value="g">Green</option><option value="b" disabled>Blue</option></select> <span id="selout">none</span><br>
<button id="src" style="margin:8px 12px;padding:8px 16px;font-size:18px;position:relative;z-index:2">Item</button> <button id="zone" style="margin:8px 120px;padding:24px 40px;font-size:18px">Drop here</button> <span id="dropped">not dropped</span><br>
<input id="a" aria-label="Note" style="margin:8px 12px;width:260px;height:30px;font-size:18px"><br>
<input id="file" type="file" aria-label="Attachment" style="margin:8px 12px"> <span id="fileout">no file</span><br>
<button id="al" style="margin:8px 12px;padding:8px 16px;font-size:18px" onclick="setTimeout(()=>alert('Hello from the page'),30)">Alert me</button>
<button id="cnt" style="margin:8px 12px;padding:8px 16px;font-size:18px" onclick="cn.textContent=+cn.textContent+1">Count</button><span id="cn">0</span>
<script>
hv.addEventListener('mouseenter',()=>{tip.style.display='inline'});
sel.addEventListener('change',()=>{selout.textContent=sel.value});
let down=null;src.addEventListener('mousedown',e=>{down={x:e.clientX,y:e.clientY};src.style.pointerEvents='none'});
document.addEventListener('mousemove',e=>{if(down)src.style.transform='translate('+(e.clientX-down.x)+'px,'+(e.clientY-down.y)+'px)'});
document.addEventListener('mouseup',e=>{if(!down)return;const at=document.elementFromPoint(e.clientX,e.clientY);dropped.textContent='dropped on '+(at&&at.id);down=null;src.style.pointerEvents=''});
file.addEventListener('change',async()=>{const f=file.files[0];fileout.textContent=f?f.name+':'+await f.text():'no file'});
setTimeout(()=>{document.body.append(' Delayed text arrived')},2500);
console.error('lab boom');fetch('http://127.0.0.1:${dead}/dead').catch(()=>{});fetch('/missing').catch(()=>{});
</script>`)
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
  const tmp = createServer() // a port nothing listens on (Chromium refuses a few low ones as unsafe before it connects)
  await new Promise<void>((r) => tmp.listen(0, '127.0.0.1', r))
  dead = (tmp.address() as AddressInfo).port
  await new Promise<void>((r) => tmp.close(() => r()))
})
test.afterAll(() => { srv.close() })
let before = ''
test.beforeEach(async ({ env }) => { before = readFileSync(env.fakeScript, 'utf8') })
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

type Env = { url: string; token: string; fakeScript: string; app: import('@playwright/test').ElectronApplication }
const base = () => `http://127.0.0.1:${port}`
const step = (input: Record<string, unknown>, holdMs?: number) => ({ tool: 'boathouse_browser', input, ...(holdMs ? { holdMs } : {}) })
const put = (env: Env, extra: Record<string, unknown>) => writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), ...extra }))
const guestOf = (env: Env, part: string) => env.app.evaluate(({ webContents }, p) => webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().includes(p))?.id ?? null, part)
const inGuest = <T,>(env: Env, id: number, js: string) => env.app.evaluate(({ webContents }, [i, code]) => webContents.fromId(i as number)!.executeJavaScript(code as string) as Promise<T>, [id, js] as const)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** `auto` approves every card the way the other browser specs do; the upload test turns it off to read the cards. */
async function bot(page: Page, env: Env) {
  const call = async (m: string, p: string, body?: unknown): Promise<any> => {
    const r = await fetch(env.url + p, { method: m, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error(`${m} ${p} ${r.status} ${await r.text()}`)
    return r.json()
  }
  const id = (await call('GET', '/api/agents')).find((b: { name: string }) => b.name === 'Bot 05').id
  let auto: ReturnType<typeof setInterval> | undefined
  const approveAll = () => { auto = setInterval(() => { void call('GET', '/api/approvals').then((l: { approvalId: string; actionHash: string }[]) => l.forEach((ap) => call('POST', `/api/approvals/${ap.approvalId}/resolve`, { resolution: 'allow-once', actionHash: ap.actionHash }).catch(() => {}))).catch(() => {}) }, 400) }
  approveAll()
  const status = async () => (await call('GET', '/api/agents')).find((b: { id: string }) => b.id === id).status as string
  const idle = async () => { for (let i = 0; i < 400; i++) { if ((await status()) === 'idle' && i > 3) return; await sleep(400) } throw new Error('the run did not finish') }
  const start = (text: string) => call('POST', '/api/sendPrompt', { agentId: id, messageId: crypto.randomUUID(), text })
  const outputs = async (name = 'boathouse_browser'): Promise<string[]> => ((await call('GET', `/api/agents/${id}/transcript?limit=2000`)).entries as { body: { kind: string; name?: string; output?: string } }[]).filter((e) => e.body.kind === 'tool_call' && e.body.name === name).map((e) => e.body.output ?? '')
  const run = async (text: string) => { const n = (await outputs()).filter(Boolean).length; await start(text); await idle(); await sleep(1200); return (await outputs()).filter(Boolean).slice(n) }
  const until = async (n: number) => { for (let i = 0; i < 300 && (await outputs()).filter(Boolean).length < n; i++) await sleep(100) }
  const oi = () => page.evaluate(() => (window as unknown as { __oi: number }).__oi)
  return { call, id, run, start, idle, outputs, until, oi, pause: () => { clearInterval(auto) }, resume: approveAll, stop: () => { clearInterval(auto); void call('POST', '/api/interrupt', { agentId: id }).catch(() => {}) } }
}
const listen = (page: Page) => page.evaluate(() => { const w = window as unknown as { __oi: number }; w.__oi = 0; window.desktop.botweb!.onOwnerInput(() => { w.__oi++ }) })

async function ownerClick(page: Page, env: Env, view: ReturnType<Page['locator']>, guest: number, sel: string) {
  await inGuest(env, guest, 'scrollTo(0,0)')
  const r = JSON.parse(await inGuest<string>(env, guest, `JSON.stringify(document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect())`)) as { x: number; y: number; width: number; height: number }
  const b = (await view.boundingBox())!
  const z = await env.app.evaluate(({ webContents }, i) => webContents.fromId(i as number)!.getZoomFactor(), guest)
  const x = b.x + (r.x + r.width / 2) * z, y = b.y + (r.y + r.height / 2) * z
  await page.mouse.move(x, y); await page.mouse.click(x, y)
}
const refs = (text: string, names: string[]) => Object.fromEntries(names.map((n) => [n, new RegExp(`\\[(e\\d+)\\] [a-z]+ "${n}"`).exec(text)?.[1]])) as Record<string, string>

test('each new action works on a Bot tab; the Bot\'s hover, select, drag and keys never count as the owner; upload asks per file', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(600_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = (n: string) => page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? 'large' : 'small'}-${n}-${theme}.png` })
  const b = await bot(page, env)
  try {
    put(env, { 'tp-open': { match: 'tp open', steps: [step({ action: 'tab_new', url: `${base()}/lab` }), step({ action: 'read_page' })] }, 'tp-file': { match: 'tp make file', steps: [{ tool: 'file_create', input: { path: 'notes/hello.txt', text: 'hello upload' } }] } })
    await page.reload(); await page.locator('.rail').waitFor()
    await listen(page)
    await page.locator(`.rail [data-id="${b.id}"]`).first().click()
    await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
    await page.keyboard.press(`${MOD}+i`)
    await b.run('tp make file')
    const opened = await b.run('tp open')
    const r = refs(opened.at(-1) ?? '', ['Hover target', 'Colour', 'Item', 'Drop here', 'Note', 'Alert me'])
    expect(Object.values(r).every(Boolean), `read_page listed the controls: ${opened.at(-1)}`).toBe(true)
    const attach = /\[(e\d+)\] [a-z]+ "[^"]*(Attachment|Choose File)[^"]*"/.exec(opened.at(-1) ?? '')?.[1]
    expect(attach, `the file input is listed: ${opened.at(-1)}`).toBeTruthy()
    await page.locator('.bs-tab[data-kind="botweb"] .bs-body').click()
    const view = page.locator('.bw-view')
    await expect(view).toBeVisible()
    const g = (await guestOf(env, '/lab'))!
    const snap = '$snapshotId'
    const read = step({ action: 'read_page' })

    // a. Hover, select, drag and keys, five rounds, none of it reads as the owner and none is refused.
    const round = [read, step({ action: 'hover', ref: r['Hover target'], snapshotId: snap }), read, step({ action: 'select', ref: r['Colour'], snapshotId: snap, text: 'Green' }), read, step({ action: 'drag', ref: r['Item'], toRef: r['Drop here'], snapshotId: snap }), read, step({ action: 'click', ref: r['Note'], snapshotId: snap }), step({ action: 'key', keys: 'shift+a' }), step({ action: 'key', keys: 'shift+1' }), step({ action: 'key', keys: 'ctrl+a' })]
    put(env, { 'tp-round': { match: 'tp rounds', steps: Array.from({ length: 5 }, () => round).flat() } })
    const outs = await b.run('tp rounds')
    expect(outs.filter((o) => /owner is using/.test(o)), 'no Bot step was refused as if the owner had used the tab').toEqual([])
    expect(await b.oi(), 'no Bot hover, select, drag or key registered as owner input').toBe(0)
    expect(outs.filter((o) => /^Hovered/.test(o)), 'hover ran each round').toHaveLength(5)
    expect(await inGuest<string>(env, g, 'tip.style.display'), 'hover revealed the hover-only element').toBe('inline')
    expect(await inGuest<string>(env, g, 'sel.value'), 'select changed the native select').toBe('g')
    expect(await inGuest<string>(env, g, 'selout.textContent'), 'select fired change').toBe('g')
    expect(await inGuest<string>(env, g, 'dropped.textContent'), 'drag dropped the item on the zone').toBe('dropped on zone')
    expect(await inGuest<string>(env, g, 'src.style.transform'), 'drag moved the item').toMatch(/translate\(/)
    expect(await inGuest<string>(env, g, 'a.value'), 'shift+a typed "A", shift+1 typed "!"').toBe('A!'.repeat(5))

    // b. A disabled option and a missing one are refused with the options; the page keeps its value.
    put(env, { 'tp-badsel': { match: 'tp bad select', steps: [read, step({ action: 'select', ref: r['Colour'], snapshotId: snap, text: 'Blue' }), read, step({ action: 'select', ref: r['Colour'], snapshotId: snap, text: 'Purple' })] } })
    const bad = await b.run('tp bad select')
    expect(bad.some((o) => /disabled/.test(o)) && bad.some((o) => /No option "Purple"\. Options: "Red", "Green", "Blue"/.test(o)), JSON.stringify(bad)).toBe(true)
    expect(await inGuest<string>(env, g, 'sel.value')).toBe('g')

    // c. wait_for returns when delayed text appears (about 2.5 s after load) and times out cleanly.
    await inGuest(env, g, 'location.reload()'); await sleep(800)
    put(env, { 'tp-wait': { match: 'tp wait', steps: [step({ action: 'wait_for', text: 'delayed text arrived', amount: 10 }), step({ action: 'wait_for', text: 'never on this page', amount: 1 }), step({ action: 'wait_for', query: 'Hover target', amount: 3 }), step({ action: 'wait_for', url: '/lab', amount: 3 })] } })
    const w = await b.run('tp wait')
    expect(w[0], 'found the delayed text').toMatch(/^Found text "delayed text arrived" after \d\.\d s\./)
    expect(w[1]).toMatch(/^Timed out after 1 s: text "never on this page" did not show up\.$/)
    expect(w[2]).toMatch(/^Found an element matching/); expect(w[3]).toMatch(/^Found an address containing/)

    // d. console: the logged error and the failed requests (refused connection, 404), with no query string and nothing else.
    put(env, { 'tp-con': { match: 'tp read console', steps: [step({ action: 'console' }), step({ action: 'console' })] } })
    const c2 = await b.run('tp read console')
    expect(c2[0], 'console after a reload has the page\'s own messages').toMatch(/\[error\] lab boom/)
    expect(c2[0]).toMatch(/\[network\] GET http:\/\/127\.0\.0\.1:\d+\/dead failed: net::ERR_CONNECTION_REFUSED/)
    expect(c2[0]).toMatch(/\[network\] GET http:\/\/127\.0\.0\.1:\d+\/missing returned 404/)
    expect(c2[1], 'drained: the second call has nothing new').toBe('Nothing logged since your last console call.')

    // e. status and dialog. Electron 45 answers a page's own alert() itself within milliseconds (dismissed, the page carries on), so a real dialog never stays up here: the first half shows
    //    that status sees the alert open and close and stays honest; the second half feeds the same CDP dialog events to the real debugger to prove the rest of the path (status, wait_for, dialog, the leave-page rule).
    put(env, { 'tp-dlg1': { match: 'tp dialog real', steps: [step({ action: 'status' }), read, step({ action: 'click', ref: r['Alert me'], snapshotId: snap }), step({ action: 'status' }, 800)] } })
    const d = await b.run('tp dialog real')
    expect(d[0]).toMatch(/dialog: none/); expect(d[0]).toMatch(/size: \d+x\d+/); expect(d[0]).toMatch(/held by: nobody/)
    expect(d.at(-1), 'the page carried on after its alert: nothing is left pending').toMatch(/dialog: none/)
    const emit = (method: string, params: object) => env.app.evaluate(({ webContents }, [i, m, p]) => { (webContents.fromId(i as number)!.debugger as unknown as { emit(e: string, ...a: unknown[]): void }).emit('message', {}, m, p) }, [g, method, params] as const)
    await emit('Page.javascriptDialogOpening', { type: 'confirm', message: 'Delete everything?' })
    put(env, { 'tp-dlg2': { match: 'tp dialog open', steps: [step({ action: 'status' }), step({ action: 'wait_for', text: 'never', amount: 3 }), step({ action: 'dialog', accept: true })] } })
    const d2 = await b.run('tp dialog open')
    expect(d2[0]).toMatch(/dialog: confirm "Delete everything\?" \(answer it with dialog\)/); expect(d2[0]).toMatch(/size: not read while a dialog is open/)
    expect(d2[1], 'wait_for does not hang on a blocked page').toMatch(/^A dialog is open/)
    expect(d2[2], 'dialog reached Chromium (which has no real dialog to answer)').toMatch(/No dialog is showing/)
    await emit('Page.javascriptDialogClosed', {})
    await emit('Page.javascriptDialogOpening', { type: 'beforeunload', message: '' })
    put(env, { 'tp-dlg3': { match: 'tp dialog leave', steps: [step({ action: 'dialog', accept: true }), step({ action: 'dialog', accept: false })] } })
    const d3 = await b.run('tp dialog leave')
    expect(d3[0], 'a Bot never accepts a leave-page prompt').toMatch(/leave-page prompt: the owner answers it/)
    expect(d3[1], 'dismissing goes to Chromium').toMatch(/No dialog is showing/)
    await emit('Page.javascriptDialogClosed', {})
    put(env, { 'tp-dlg4': { match: 'tp dialog gone', steps: [step({ action: 'status' }), step({ action: 'dialog', accept: true })] } })
    const d4 = await b.run('tp dialog gone')
    expect(d4[0]).toMatch(/dialog: none/); expect(d4[1]).toBe('No dialog is open on this tab.')

    // f. resize and appearance change what the page reports for the turn, fill and light undo them, and the end of the turn puts the tab back for the owner.
    const dark = () => inGuest<boolean>(env, g, `matchMedia('(prefers-color-scheme: dark)').matches`)
    // Cleared emulation makes the tab follow the app's scheme again (dark in the dark project, whatever the guest said before any emulation), so judge against that.
    const darkNatural = await env.app.evaluate(({ nativeTheme }) => nativeTheme.shouldUseDarkColors)
    const other = darkNatural ? 'light' : 'dark'
    put(env, { 'tp-view': { match: 'tp view', steps: [step({ action: 'resize', text: '500x400' }), step({ action: 'appearance', text: other }), step({ action: 'status' }, 9000)] }, 'tp-fill': { match: 'tp fill', steps: [step({ action: 'resize', text: '500x400' }), step({ action: 'resize', text: 'fill' }), step({ action: 'appearance', text: 'dark' }), step({ action: 'appearance', text: 'light' }), step({ action: 'status' }, 4000)] } })
    const dims = () => inGuest<number[]>(env, g, '[innerWidth, innerHeight]')
    const natural = await dims()
    await b.start('tp view')
    await expect.poll(dims, { message: 'resize changed the viewport', timeout: 60_000 }).toEqual([500, 400])
    await expect.poll(dark, { message: 'appearance flipped the colour scheme', timeout: 10_000 }).toBe(!darkNatural)
    await shot('resized')
    await b.idle()
    await expect.poll(dims, { message: 'the end of the turn gives the owner their own size back', timeout: 10_000 }).toEqual(natural)
    await expect.poll(dark, { message: 'and their own colours (main clears the size first, then the scheme)', timeout: 10_000 }).toBe(darkNatural)
    await b.start('tp fill')
    await b.until((await b.outputs()).filter(Boolean).length + 4)
    expect(await dims(), 'fill restores the tab\'s own size inside the turn').toEqual(natural)
    expect(await dark(), 'light undoes dark inside the turn').toBe(false)
    await b.idle()
    await page.getByRole('button', { name: /^Steps/ }).click().catch(() => {})
    await sleep(500)
    await shot('steps')
    await page.keyboard.press('Escape')

    // g. upload: a card per file naming the file and the site, never folded; after approval the file input holds the library file.
    b.pause()
    put(env, { 'tp-up': { match: 'tp upload', steps: [read, step({ action: 'upload', ref: attach, snapshotId: snap, text: 'notes/hello.txt' }), read, step({ action: 'upload', ref: attach, snapshotId: snap, text: 'notes/hello.txt' })] } })
    await showChat(page)
    await b.start('tp upload')
    const cards = async () => (await b.call('GET', '/api/approvals')) as { approvalId: string; actionHash: string; toolName: string; title: string; summary: string }[]
    const next = async () => { for (let i = 0; i < 200; i++) { const l = (await cards()).filter((c) => c.toolName === 'boathouse_browser'); if (l.length) return l; await sleep(150) } throw new Error('no card') }
    const first = await next()
    expect(first, 'one card at a time, and it is the upload').toHaveLength(1)
    expect(first[0]!.title + ' ' + first[0]!.summary).toMatch(/hello\.txt/)
    expect(first[0]!.title + ' ' + first[0]!.summary).toMatch(/127\.0\.0\.1/)
    expect(first[0]!.summary, 'the card names the file and the site once each').toBe('Upload "hello.txt" on 127.0.0.1')
    await sleep(600)
    await shot('upload-card')
    expect(await inGuest<string>(env, g, 'fileout.textContent'), 'nothing is uploaded before the owner approves').toBe('no file')
    await b.call('POST', `/api/approvals/${first[0]!.approvalId}/resolve`, { resolution: 'allow-once', actionHash: first[0]!.actionHash })
    await expect.poll(() => inGuest<string>(env, g, 'fileout.textContent'), { timeout: 15_000 }).toBe('hello.txt:hello upload')
    let second: Awaited<ReturnType<typeof next>> = []
    for (let i = 0; i < 100 && !second.some((c) => c.approvalId !== first[0]!.approvalId); i++) { second = await next(); await sleep(150) }
    expect(second.find((c) => c.approvalId !== first[0]!.approvalId), 'the second upload is its own card').toBeTruthy()
    const s2 = second.find((c) => c.approvalId !== first[0]!.approvalId)!
    await b.call('POST', `/api/approvals/${s2.approvalId}/resolve`, { resolution: 'deny', actionHash: s2.actionHash })
    await b.idle()
    b.resume()
    const ups = (await b.outputs()).filter((o) => /Put "hello\.txt" into/.test(o))
    expect(ups.length, 'one upload ran, the denied one did not').toBe(1)
  } finally { b.stop() }
})

test('acts are refused under the owner\'s soft hold (hover, select, drag, resize, appearance, dialog) while status, console and wait_for still answer', async ({ page, env }) => {
  test.setTimeout(400_000)
  const b = await bot(page, env)
  try {
    put(env, { 'tp-o2': { match: 'tp open soft', steps: [step({ action: 'tab_new', url: `${base()}/soft` }), step({ action: 'read_page' })] } })
    await page.reload(); await page.locator('.rail').waitFor()
    await listen(page)
    await page.locator(`.rail [data-id="${b.id}"]`).first().click()
    await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
    await page.keyboard.press(`${MOD}+i`)
    const opened = await b.run('tp open soft')
    const r = refs(opened.at(-1) ?? '', ['Hover target', 'Colour', 'Item', 'Drop here'])
    await page.locator('.bs-tab[data-kind="botweb"] .bs-body').click()
    const view = page.locator('.bw-view')
    await expect(view).toBeVisible()
    const g = (await guestOf(env, '/soft'))!
    await b.call('PUT', '/api/settings', { ...(await b.call('GET', '/api/settings')), trustedDomains: ['127.0.0.1'] }) // allowed: no card per act, so the steps fit inside the 4 s hold
    await sleep(4300)
    const snap = '$snapshotId'
    put(env, { 'tp-soft': { match: 'tp soft hold', steps: [step({ action: 'read_page' }), step({ action: 'hover', ref: r['Hover target'], snapshotId: snap }, 2500), step({ action: 'select', ref: r['Colour'], snapshotId: snap, text: 'Green' }), step({ action: 'drag', ref: r['Item'], toRef: r['Drop here'], snapshotId: snap }), step({ action: 'resize', text: 'phone' }), step({ action: 'appearance', text: 'dark' }), step({ action: 'dialog', accept: false }), step({ action: 'status' }), step({ action: 'console' }), step({ action: 'wait_for', text: 'Lab', amount: 2 }), step({ action: 'hover', ref: r['Hover target'], snapshotId: snap }, 5500)] } })
    await inGuest(env, g, 'scrollTo(0,0)')
    const n0 = (await b.outputs()).filter(Boolean).length
    await b.start('tp soft hold')
    await b.until(n0 + 1)
    await ownerClick(page, env, view, g, '#hv')
    await b.until(n0 + 11)
    const o = (await b.outputs()).filter(Boolean).slice(n0)
    // A ref act meets the owner's input as a stale snapshot (their input bumps the tab's epoch, exactly as for click); the rest meet the hold itself.
    for (const i of [1, 2, 3]) expect(o[i], `act ${i} inside the hold`).toMatch(/^The owner is using this tab right now, so nothing was done|^That snapshotId is stale/)
    for (const i of [4, 5, 6]) expect(o[i], `act ${i} inside the hold`).toMatch(SOFT)
    expect(o[7], 'status is a read').toMatch(/held by: the owner \(using it right now\)/)
    expect(o[8], 'console is a read').not.toMatch(SOFT); expect(o[9], 'wait_for is a read').toMatch(/^Found text/)
    expect(await inGuest<string>(env, g, 'sel.value'), 'the select did not change').toBe('r')
    expect(await inGuest<number>(env, g, 'innerWidth')).toBeGreaterThan(500)
    await b.idle()
  } finally { b.stop() }
})

test('a handed owner tab: hover, select, wait_for and status work; upload, dialog, console, resize and appearance are refused', async ({ page, env }) => {
  test.setTimeout(400_000)
  const b = await bot(page, env)
  try {
    await page.reload(); await page.locator('.rail').waitFor()
    await page.locator(`.rail [data-id="${b.id}"]`).first().click()
    await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
    await page.keyboard.press(`${MOD}+t`)
    const nt = page.getByTestId('newtab').getByRole('combobox')
    await nt.waitFor({ timeout: 5000 })
    await nt.fill(`${base()}/mine`); await nt.press('Delete'); await nt.press('Enter')
    await expect.poll(() => guestOf(env, '/mine'), { timeout: 20_000 }).not.toBeNull()
    const g = (await guestOf(env, '/mine'))!
    await page.evaluate(([bot, guest]) => window.desktop.botweb!.handTab(bot as string, guest as number), [b.id, g] as const)
    await expect(page.locator('.wtb-drive')).toContainText('is driving')
    const snap = '$snapshotId'
    put(env, { 'tp-h1': { match: 'tp handed read', steps: [step({ action: 'take_owner_tab', tabId: `o${g}` }), step({ action: 'read_page' })] } })
    const o1 = await b.run('tp handed read')
    const r = refs(o1.at(-1) ?? '', ['Hover target', 'Colour'])
    put(env, { 'tp-h2': { match: 'tp handed go', steps: [step({ action: 'take_owner_tab', tabId: `o${g}` }), step({ action: 'read_page' }), step({ action: 'hover', ref: r['Hover target'], snapshotId: snap }), step({ action: 'read_page' }), step({ action: 'select', ref: r['Colour'], snapshotId: snap, text: 'Green' }), step({ action: 'wait_for', text: 'Lab', amount: 2 }), step({ action: 'status' }), step({ action: 'read_page' }), step({ action: 'upload', ref: r['Colour'], snapshotId: snap, text: 'notes/hello.txt' }), step({ action: 'dialog', accept: false }), step({ action: 'console' }), step({ action: 'resize', text: 'phone' }), step({ action: 'appearance', text: 'dark' })] } })
    const dark = () => inGuest<boolean>(env, g, `matchMedia('(prefers-color-scheme: dark)').matches`)
    const darkBefore = await dark()
    const o = await b.run('tp handed go')
    expect(o, JSON.stringify(o)).toHaveLength(13)
    expect(o[2], 'hover works on a handed tab').toMatch(/^Hovered/)
    expect(o[4], 'select works').toMatch(/^Done: Choose/)
    expect(o[5]).toMatch(/^Found text/); expect(o[6]).toMatch(/this is the owner's own tab, handed to you/)
    for (const i of [8, 9, 10, 11, 12]) expect(o[i], `refused ${i}`).toMatch(NOT_HANDED)
    expect(await inGuest<string>(env, g, 'sel.value'), 'select changed the owner page').toBe('g')
    expect(await inGuest<number>(env, g, 'innerWidth'), 'resize never reached the owner page').toBeGreaterThan(500)
    expect(await dark(), 'appearance never reached the owner page').toBe(darkBefore)
  } finally { b.stop() }
})

test('a Bot cannot paste, copy or cut through the owner\'s clipboard, and shift+a and ctrl+a still work', async ({ page, env }) => {
  test.setTimeout(400_000)
  const MARK = 'clip-marker-Zq9-owner-copied-secret'
  const prev = await env.app.evaluate(({ clipboard }) => clipboard.readText())
  await env.app.evaluate(({ clipboard }, m) => clipboard.writeText(m), MARK)
  const b = await bot(page, env)
  try {
    put(env, { 'tp-clip-open': { match: 'tp clip open', steps: [step({ action: 'tab_new', url: `${base()}/clip` }), step({ action: 'read_page' })] } })
    await page.reload(); await page.locator('.rail').waitFor()
    await page.locator(`.rail [data-id="${b.id}"]`).first().click()
    await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
    await page.keyboard.press(`${MOD}+i`)
    const opened = await b.run('tp clip open')
    const note = refs(opened.at(-1) ?? '', ['Note'])['Note']
    expect(note).toBeTruthy()
    await page.locator('.bs-tab[data-kind="botweb"] .bs-body').click()
    await expect(page.locator('.bw-view')).toBeVisible()
    const g = (await guestOf(env, '/clip'))!
    const snap = '$snapshotId', read = step({ action: 'read_page' })
    put(env, { 'tp-clip': { match: 'tp clip paste', steps: [read, step({ action: 'click', ref: note, snapshotId: snap }), step({ action: 'key', keys: 'ctrl+v' }), step({ action: 'key', keys: 'meta+v' }), step({ action: 'key', keys: 'cmd+shift+v' }), step({ action: 'key', keys: 'ctrl+shift+v' }), read] } })
    const outs = await b.run('tp clip paste')
    expect(JSON.stringify(outs), 'the owner\'s clipboard text never reached a read').not.toContain(MARK)
    expect(await inGuest<string>(env, g, 'a.value'), 'nothing was pasted into the field').toBe('')
    // shift+a types "A", ctrl+a selects all, copy and cut change nothing on the clipboard.
    put(env, { 'tp-keys': { match: 'tp clip keys', steps: [read, step({ action: 'click', ref: note, snapshotId: snap }), step({ action: 'key', keys: 'shift+a' }), step({ action: 'key', keys: 'ctrl+a' }), step({ action: 'key', keys: 'ctrl+c' }), step({ action: 'key', keys: 'meta+x' }), read] } })
    await b.run('tp clip keys')
    expect(await inGuest<string>(env, g, 'a.value'), 'shift+a typed "A", and cut did not remove it').toBe('A')
    expect(await inGuest<number[]>(env, g, '[a.selectionStart, a.selectionEnd]'), 'ctrl+a selected all').toEqual([0, 1])
    expect(await env.app.evaluate(({ clipboard }) => clipboard.readText()), 'copy and cut never touched the owner\'s clipboard').toBe(MARK)
  } finally {
    b.stop()
    await env.app.evaluate(({ clipboard }, t) => clipboard.writeText(t), prev)
  }
})

test('a Bot\'s clicks in a resized tab never count as the owner, and the owner\'s Take over gives the tab its own size back', async ({ page, env }) => {
  test.setTimeout(400_000)
  const b = await bot(page, env)
  try {
    put(env, { 'tp-rz-open': { match: 'tp rz open', steps: [step({ action: 'tab_new', url: `${base()}/rz` }), step({ action: 'read_page' })] } })
    await page.reload(); await page.locator('.rail').waitFor()
    await listen(page)
    await page.locator(`.rail [data-id="${b.id}"]`).first().click()
    await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
    await page.keyboard.press(`${MOD}+i`)
    const opened = await b.run('tp rz open')
    const count = refs(opened.at(-1) ?? '', ['Count'])['Count']
    expect(count).toBeTruthy()
    await page.locator('.bs-tab[data-kind="botweb"] .bs-body').click()
    await expect(page.locator('.bw-view')).toBeVisible()
    const g = (await guestOf(env, '/rz'))!
    const dims = () => inGuest<number[]>(env, g, '[innerWidth, innerHeight]')
    const snap = '$snapshotId', read = step({ action: 'read_page' })
    put(env, { 'tp-rz': { match: 'tp rz clicks', steps: [step({ action: 'resize', text: 'phone' }), ...Array.from({ length: 5 }, () => [read, step({ action: 'click', ref: count, snapshotId: snap })]).flat(), step({ action: 'status' }, 12_000)] } })
    const n0 = (await b.outputs()).filter(Boolean).length
    await b.start('tp rz clicks')
    await b.until(n0 + 11)
    expect(await dims(), 'the tab is at the phone size').toEqual([390, 844])
    const o = (await b.outputs()).filter(Boolean).slice(n0)
    expect(o.filter((x) => /owner is using|stale/.test(x)), 'no click was refused').toEqual([])
    expect(await inGuest<string>(env, g, 'cn.textContent'), 'the five clicks landed under the emulated viewport').toBe('5')
    expect(await b.oi(), 'no Bot click registered as the owner under an emulated viewport').toBe(0)
    // The owner takes the tab (the explicit Take over): the Bot's size and colours are gone.
    await b.call('POST', `/api/boathouse-browser/${b.id}/control`, { on: true, tab: `t${g}` })
    await expect.poll(async () => (await dims())[0]! > 600, { message: 'Take over restores the tab\'s own size (it was 390 wide)', timeout: 10_000 }).toBe(true)
    await b.call('POST', `/api/boathouse-browser/${b.id}/control`, { on: false, tab: `t${g}` })
    await b.idle()
  } finally { b.stop() }
})
