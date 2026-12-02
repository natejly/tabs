import { createServer, type Server } from 'node:http'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { showChat } from '../stage'

// Bot tabs are watch-only until Take over now (fix: spectate without pausing the Bot), so the Bot-tab owner-input cases are skipped; handed owner tabs keep shared control.
// B1: the owner and a Bot share a tab with no button pressed first. Neither webview is inert; desktop main tells the owner's real input from the Bot's CDP input and tells the server,
// which pauses the Bot's ACTS on that tab (reads still work) until the owner has been idle for 4 s. 127.0.0.1 fixture pages, a scripted model, no real site, no provider key.
const SHOTS = '/Users/natejly/Desktop/personal-agent/app/.claude/worktrees/qa-shots/browser-co-drive'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const SOFT = /^The owner is using this tab right now, so nothing was done/
const SECRET = 'hunter2-Zq9-secret'
let srv: Server, port = 0
test.use({ keys: false })
test.beforeAll(async () => {
  srv = createServer((req, res) => {
    const p = (req.url ?? '/').split('?')[0]!
    res.setHeader('content-type', 'text/html')
    if (p === '/focus') return void res.end('<!doctype html><title>Focus grabber</title><input id="f" autofocus aria-label="Grabber"><script>setInterval(()=>{f.focus();window.focus()},30)</script>')
    res.end(`<!doctype html><title>Work ${p}</title><body style="margin:0;font:20px sans-serif;background:#fff;color:#111"><h1 style="margin:12px">Work ${p}</h1>
<button id="b" style="margin:12px;padding:12px 24px;font-size:20px" onclick="n.textContent=+n.textContent+1">Press</button> <span id="n">0</span><br>
<input id="a" aria-label="Note" style="margin:12px;width:300px;height:36px;font-size:20px"><br>
<input id="pw" type="password" aria-label="Secret" style="margin:12px;width:300px;height:36px;font-size:20px"><div style="height:4000px">tall</div>
<script>window.k=[];addEventListener('keydown',e=>k.push(e.key));window.w=0;addEventListener('wheel',()=>w++,{passive:true})</script>`)
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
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

async function bot(page: Page, env: Env) {
  const call = async (m: string, p: string, body?: unknown): Promise<any> => {
    const r = await fetch(env.url + p, { method: m, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error(`${m} ${p} ${r.status} ${await r.text()}`)
    return r.json()
  }
  const id = (await call('GET', '/api/agents')).find((b: { name: string }) => b.name === 'Bot 05').id
  const approve = setInterval(() => { void call('GET', '/api/approvals').then((l: { approvalId: string; actionHash: string }[]) => l.forEach((ap) => call('POST', `/api/approvals/${ap.approvalId}/resolve`, { resolution: 'allow-once', actionHash: ap.actionHash }).catch(() => {}))).catch(() => {}) }, 400)
  const status = async () => (await call('GET', '/api/agents')).find((b: { id: string }) => b.id === id).status as string
  const idle = async () => { for (let i = 0; i < 400; i++) { if ((await status()) === 'idle' && i > 3) return; await sleep(400) } throw new Error('the run did not finish') }
  const start = (text: string) => call('POST', '/api/sendPrompt', { agentId: id, messageId: crypto.randomUUID(), text })
  const outputs = async (): Promise<string[]> => ((await call('GET', `/api/agents/${id}/transcript?limit=2000`)).entries as { body: { kind: string; name?: string; output?: string } }[]).filter((e) => e.body.kind === 'tool_call' && e.body.name === 'boathouse_browser').map((e) => e.body.output ?? '')
  const run = async (text: string) => { const n = (await outputs()).filter(Boolean).length; await start(text); await idle(); await sleep(1500); return (await outputs()).filter(Boolean).slice(n) }
  /** Waits until this many outputs exist in all (a step of a running script has finished). */
  const until = async (n: number) => { for (let i = 0; i < 300 && (await outputs()).filter(Boolean).length < n; i++) await sleep(100) }
  /** Reports the app saw as the owner's real input (the renderer is told by main for every report it also sends the server). */
  const oi = () => page.evaluate(() => (window as unknown as { __oi: number }).__oi)
  return { call, id, run, start, idle, outputs, until, oi, stop: () => { clearInterval(approve); void call('POST', '/api/interrupt', { agentId: id }).catch(() => {}) } }
}
const listen = (page: Page) => page.evaluate(() => { const w = window as unknown as { __oi: number }; w.__oi = 0; window.desktop.botweb!.onOwnerInput(() => { w.__oi++ }) })

/** A real click or key from the owner: the host window's own pointer and keyboard routed into the webview by Chromium, exactly as a mouse would. */
async function ownerClick(page: Page, env: Env, view: ReturnType<Page['locator']>, guest: number, sel: string) {
  await inGuest(env, guest, 'scrollTo(0,0)') // the control is in view
  const r = JSON.parse(await inGuest<string>(env, guest, `JSON.stringify(document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect())`)) as { x: number; y: number; width: number; height: number }
  const b = (await view.boundingBox())!
  const z = await env.app.evaluate(({ webContents }, i) => webContents.fromId(i as number)!.getZoomFactor(), guest) // a zoomed page lays out in CSS px, the window in device px
  const x = b.x + (r.x + r.width / 2) * z, y = b.y + (r.y + r.height / 2) * z
  await page.mouse.move(x, y); await page.mouse.click(x, y)
}

/** Click a field as the owner until the page says it is focused, then type: a keystroke sent before focus lands is lost. */
async function ownerType(page: Page, env: Env, view: ReturnType<Page['locator']>, guest: number, sel: string, text: string) {
  const q = JSON.stringify(sel)
  let why = ''
  for (let i = 0; i < 6; i++) {
    await ownerClick(page, env, view, guest, sel)
    await view.evaluate((el) => (el as HTMLElement).focus()) // host focus on the webview as well as the page's own
    await sleep(700)
    await page.keyboard.type(text)
    for (let k = 0; k < 15; k++) { // keystrokes cross two processes: give them a moment to land before judging
      if ((await inGuest<string>(env, guest, `document.querySelector(${q}).value`)).includes(text)) return
      await sleep(100)
    }
    why = JSON.stringify({ attempt: i, field: await inGuest(env, guest, `[document.activeElement&&document.activeElement.id, document.hasFocus(), document.querySelector(${q}).value]`), host: await page.evaluate(() => { const ids = (e: Element | null) => (e as unknown as { getWebContentsId?(): number } | null)?.getWebContentsId?.(); return { active: [document.activeElement?.tagName, ids(document.activeElement)], all: [...document.querySelectorAll('webview')].map((w) => [w.className, ids(w), (w as HTMLElement).getBoundingClientRect().width, w.hasAttribute('inert')]) } }), wc: await env.app.evaluate(({ webContents }, g) => { const w = webContents.fromId(g as number)!; return [w.isFocused(), w.hostWebContents?.isFocused(), w.getZoomFactor()] }, guest), inert: await view.getAttribute('inert') })
    await inGuest(env, guest, `document.querySelector(${q}).value=''`)
  }
  throw new Error(`the owner's keystrokes never reached ${sel}: ${why}`)
}

/**
 * Owner keystrokes straight into the guest's input pipeline (webContents.sendInputEvent: the same RenderWidgetHost path a key takes, and the one `input-event` reports), for the handed-tab test.
 * Evidence (hunt logs): in about 1 full run in 4 the host window's keyboard route into that one webview dropped every key (the guest saw 0 key-downs over 6 click-and-type attempts, with
 * the field focused and the webview the host's active element) while its clicks arrived; 40 of 40 isolated click-then-type rounds on a plain and a handed tab landed. Our code does not sit on that route.
 */
async function ownerTypeNative(env: Env, guest: number, text: string) {
  await env.app.evaluate(async ({ webContents }, [g, t]) => {
    const w = webContents.fromId(g as number)!
    for (const ch of t as string) for (const type of ['keyDown', 'char', 'keyUp'] as const) { w.sendInputEvent({ type, keyCode: ch }); await new Promise((r) => setTimeout(r, 15)) }
  }, [guest, text] as const)
}

test.skip('Bot tab: the owner clicks, types and scrolls without Take over; the Bot never reads as the owner; acts pause for 4 s, reads do not', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(540_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = (n: string) => page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? 'large' : 'small'}-${n}-${theme}.png` })
  const b = await bot(page, env)
  try {
    put(env, { 'cd-open': { match: 'cd open', steps: [step({ action: 'tab_new', url: `${base()}/work` }), step({ action: 'read_page' })] } })
    await page.reload(); await page.locator('.rail').waitFor()
    await listen(page)
    await page.locator(`.rail [data-id="${b.id}"]`).first().click()
    await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
    await page.keyboard.press(`${MOD}+i`)
    const opened = await b.run('cd open')
    const ref = (name: string) => new RegExp(`\\[(e\\d+)\\] [a-z]+ "${name}"`).exec(opened.at(-1) ?? '')?.[1]
    const [btn, note, secret] = [ref('Press'), ref('Note'), ref('Secret')]
    expect([btn, note, secret].every(Boolean), `read_page listed the controls: ${opened.at(-1)}`).toBe(true)
    const botTab = page.locator('.bs-tab[data-kind="botweb"]')
    await expect(botTab).toHaveCount(1, { timeout: 20_000 })
    // A parked (not shown) Bot page is invisible and full size: it stays inert, so no pointer or Tab can reach it.
    await expect(page.locator('.bw-view')).toHaveAttribute('inert', '')
    expect(await page.locator('.bw-view').evaluate((el) => getComputedStyle(el).pointerEvents)).toBe('none')
    for (let i = 0; i < 12; i++) { await page.keyboard.press('Tab'); expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe('WEBVIEW') }
    await botTab.locator('.bs-body').click()
    const view = page.locator('.bw-view')
    await expect(view).toBeVisible()
    await expect(view, 'a shown Bot page takes the owner\'s pointer and keys with no Take over').not.toHaveAttribute('inert', '')
    const g = (await guestOf(env, '/work'))!
    await expect(page.locator('.bt-ctl')).not.toContainText('You have control')

    // a. The Bot clicks, types text, presses keys (plain, shifted, ctrl) and scrolls, five rounds: none of it reads as the owner, and none of it is refused.
    const round = [step({ action: 'read_page' }), step({ action: 'click', ref: btn, snapshotId: '$snapshotId' }), step({ action: 'read_page' }), step({ action: 'type', ref: note, snapshotId: '$snapshotId', text: 'bot text' }), step({ action: 'key', keys: 'a' }), step({ action: 'key', keys: 'shift+a' }), step({ action: 'key', keys: 'Tab' }), step({ action: 'key', keys: 'ctrl+a' }), step({ action: 'scroll', direction: 'down' }), step({ action: 'scroll', direction: 'up' })]
    put(env, { 'cd-bot': { match: 'cd bot works', steps: Array.from({ length: 5 }, () => round).flat() } })
    const botOuts = await b.run('cd bot works')
    expect(botOuts).toHaveLength(50)
    expect(botOuts.filter((o) => /owner is using/.test(o)), 'no Bot step was refused as if the owner had used the tab').toEqual([])
    expect(await b.oi(), 'no Bot dispatch registered as owner input').toBe(0)
    expect(await inGuest<string>(env, g, 'document.querySelector("#n").textContent'), 'the Bot\'s five clicks really landed').toBe('5')
    expect(await inGuest<number>(env, g, 'k.length'), 'the Bot\'s keys really reached the page').toBeGreaterThanOrEqual(20)

    // b. The owner's real click, keys and wheel land in the page and register (the page proves they arrived; the app proves main reported them).
    await ownerClick(page, env, view, g, '#b')
    await expect.poll(() => b.oi(), { timeout: 5000 }).toBe(1)
    expect(await inGuest<string>(env, g, 'document.querySelector("#n").textContent')).toBe('6')
    await sleep(600)
    await ownerType(page, env, view, g, '#a', 'owner typed')
    await expect.poll(() => inGuest<string>(env, g, 'document.querySelector("#a").value')).toContain('owner typed')
    await sleep(600)
    const bw = (await view.boundingBox())!
    await page.mouse.move(bw.x + 300, bw.y + 300); await page.mouse.wheel(0, 400)
    await expect.poll(() => inGuest<number>(env, g, 'w'), { timeout: 5000 }).toBeGreaterThan(0)
    await expect.poll(() => b.oi()).toBeGreaterThanOrEqual(3)
    await sleep(4300) // let the soft hold lapse before the timed section

    // Timed section. Pacing is the script's own `holdMs` (the wait before a step): the owner clicks right after the first read, then
    //   +2.5 s scroll (refused: inside the 4 s), find (a read: fine), tab_switch/tabs_list (touch no page: fine), key and scroll (refused), then +5.5 s scroll (fine again).
    put(env, { 'cd-soft': { match: 'cd soft hold', steps: [step({ action: 'read_page' }), step({ action: 'scroll', direction: 'down' }, 2500), step({ action: 'find', query: 'Note' }), step({ action: 'tabs_list' }), step({ action: 'key', keys: 'Tab' }), step({ action: 'tab_close' }), step({ action: 'scroll', direction: 'down' }, 5500), step({ action: 'read_page' }, 25_000)] } })
    await inGuest(env, g, 'scrollTo(0,0)') // the controls are in view for the owner's click
    const n0 = (await b.outputs()).filter(Boolean).length
    await b.start('cd soft hold')
    await b.until(n0 + 1)
    await ownerClick(page, env, view, g, '#b')
    // The Bot is paused on this very tab: the mark says whose turn it is, and it does not block the page.
    await expect(page.locator('.bt-ctl')).toContainText("You're driving. Bot 05 is paused.", { timeout: 8000 })
    await shot('you-are-driving')
    await b.until(n0 + 8)
    const o = (await b.outputs()).filter(Boolean).slice(n0)
    expect(o[0]).toContain('snapshotId')
    expect(o[1], 'scroll inside the hold').toMatch(SOFT)
    expect(o[1].split('\n')).toHaveLength(1)
    expect(o[2], 'a read during the soft hold succeeds').toContain('Note')
    expect(o[2]).not.toMatch(SOFT)
    expect(o[3], 'tabs_list is a read').toContain('tabId')
    expect(o[4], 'key inside the hold').toMatch(SOFT)
    expect(o[5], 'tab_close of the held tab').toMatch(SOFT)
    expect(o[6], 'about 4 s after the owner\'s last input the Bot acts again').toBe('Scrolled.')
    expect(await inGuest<number>(env, g, 'window.scrollY'), 'it really scrolled').toBeGreaterThan(0)
    await expect(page.locator('.bt-ctl')).not.toContainText("You're driving")
    await b.idle()
  } finally { b.stop() }
})

test.skip('Bot tab: page script cannot take or release the hold, a Bot cannot release it, the password the owner typed never reaches a read, Take over still blocks reads', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(540_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = (n: string) => page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? 'large' : 'small'}-${n}-${theme}.png` })
  const b = await bot(page, env)
  try {
    put(env, { 'cd-open2': { match: 'cd open two', steps: [step({ action: 'tab_new', url: `${base()}/guarded` }), step({ action: 'read_page' })] } })
    await page.reload(); await page.locator('.rail').waitFor()
    await listen(page)
    await page.locator(`.rail [data-id="${b.id}"]`).first().click()
    await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
    await page.keyboard.press(`${MOD}+i`)
    await b.run('cd open two')
    await page.locator('.bs-tab[data-kind="botweb"]').locator('.bs-body').click()
    const view = page.locator('.bw-view')
    await expect(view).toBeVisible()
    const g = (await guestOf(env, '/guarded'))!
    const spam = `(()=>{window.__spam=setInterval(()=>{const a=document.querySelector('#a');a.click();document.body.click();a.dispatchEvent(new MouseEvent('mousedown',{bubbles:true}));document.dispatchEvent(new KeyboardEvent('keydown',{key:'q',bubbles:true}));window.dispatchEvent(new WheelEvent('wheel',{deltaY:80}))},25)})()`
    const hush = `clearInterval(window.__spam)`

    // c. Page script (element.click, dispatchEvent of mouse, key and wheel events, every 25 ms for 3 s) cannot take the hold: no report, and the Bot still acts.
    await inGuest(env, g, spam)
    await sleep(3000)
    expect(await b.oi(), 'synthetic input is never owner input').toBe(0)
    put(env, { 'cd-free': { match: 'cd free act', steps: [step({ action: 'scroll', direction: 'down' })] } })
    expect((await b.run('cd free act'))[0], 'the Bot acts while the page spams events').toBe('Scrolled.')
    await inGuest(env, g, hush)

    // c/d. The owner's real click takes the hold; page script spam does not release or shorten it, and nothing the Bot calls does either.
    put(env, { 'cd-held': { match: 'cd held acts', steps: [step({ action: 'read_page' }), step({ action: 'tab_switch' }, 1200), step({ action: 'tabs_list' }), step({ action: 'find', query: 'Note' }), step({ action: 'scroll', direction: 'down' }), step({ action: 'key', keys: 'Tab' }), step({ action: 'scroll', direction: 'up' }, 1200), step({ action: 'read_page' }, 6000)] } })
    const n0 = (await b.outputs()).filter(Boolean).length
    await b.start('cd held acts')
    await b.until(n0 + 1)
    await ownerClick(page, env, view, g, '#a')
    await inGuest(env, g, spam) // an adversarial page tries to look like the owner (take) and to clear the hold (release): it does neither
    await page.keyboard.type(SECRET.slice(0, 0)) // (nothing: the password is typed in the next section)
    await b.until(n0 + 7)
    await inGuest(env, g, hush)
    const o = (await b.outputs()).filter(Boolean).slice(n0)
    expect(o[1], 'tab_switch touches no page').not.toMatch(SOFT)
    expect(o[2]).toContain('tabId'); expect(o[3]).toContain('Note')
    expect(o[4], 'scroll still refused after the Bot read, switched tabs and listed them').toMatch(SOFT)
    expect(o[5]).toMatch(SOFT)
    expect(o[6], 'and after page script spam: not released').toMatch(SOFT)
    await b.idle()
    await sleep(4300)

    // Password: the owner types a password into the Bot's page. No read the Bot has returns it.
    await ownerType(page, env, view, g, '#pw', SECRET)
    expect(await inGuest<string>(env, g, 'document.querySelector("#pw").value'), 'the owner really typed it').toBe(SECRET)
    await sleep(4300)
    put(env, { 'cd-pw': { match: 'cd read secret', steps: [step({ action: 'read_page' }), step({ action: 'find', query: 'Secret' }), step({ action: 'get_text' })] } })
    const pw = await b.run('cd read secret')
    expect(pw).toHaveLength(3)
    expect(pw[1]).toContain('Secret') // the field itself is listed ...
    for (const out of pw) expect(out, 'the typed password is not in any read').not.toContain(SECRET)
    expect(JSON.stringify(await b.call('GET', `/api/agents/${b.id}/transcript`))).not.toContain(SECRET)

    // Explicit Take over is unchanged: reads are refused too, and Give back ends it.
    const bar = page.locator('.bt-ctl')
    if (await bar.getByRole('button', { name: 'Keep tab' }).count()) await bar.getByRole('button', { name: 'Keep tab' }).click()
    await bar.getByRole('button', { name: 'Take over' }).click()
    await expect(bar).toContainText('You have control')
    put(env, { 'cd-taken': { match: 'cd read while taken', steps: [step({ action: 'read_page' }), step({ action: 'scroll', direction: 'down' })] } })
    const t = await b.run('cd read while taken')
    expect(t[0]).toMatch(/^The owner is using the browser right now\. Stop and wait/)
    expect(t[1]).toMatch(/^The owner is using the browser right now\. Stop and wait/)
    await shot('take-over-still-holds')
    await bar.getByRole('button', { name: 'Give back' }).click()
  } finally { b.stop() }
})

test('handed owner tab: the owner can still click and type in it while a Bot drives, the Bot pauses, and the Bot stays on the tab\'s site', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(540_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = (n: string) => page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? 'large' : 'small'}-${n}-${theme}.png` })
  const b = await bot(page, env)
  try {
    await page.reload(); await page.locator('.rail').waitFor()
    await listen(page)
    await page.locator(`.rail [data-id="${b.id}"]`).first().click()
    await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
    await page.keyboard.press(`${MOD}+t`)
    const nt = page.getByTestId('newtab').getByRole('combobox')
    await nt.waitFor({ timeout: 5000 })
    await nt.fill(`${base()}/mine`); await nt.press('Delete'); await nt.press('Enter')
    await expect.poll(() => guestOf(env, '/mine'), { timeout: 20_000 }).not.toBeNull()
    const g = (await guestOf(env, '/mine'))!
    // Hand the tab to the Bot (the owner's own gesture in the app window): no more `inert`.
    await page.evaluate(([bot, guest]) => window.desktop.botweb!.handTab(bot as string, guest as number), [b.id, g] as const)
    const banner = page.locator('.wtb-drive')
    await expect(banner).toContainText('Bot 05 is driving')
    const view = page.locator('.web-view').first()
    await expect(view, 'a handed tab is not inert').not.toHaveAttribute('inert', '')
    await ownerClick(page, env, view, g, '#b')
    await expect.poll(() => inGuest<string>(env, g, 'document.querySelector("#n").textContent')).toBe('1') // the owner's click reached the page
    await expect.poll(() => b.oi(), { timeout: 5000 }).toBe(1)
    await expect(banner).toContainText("You're driving. Bot 05 is paused.")
    await sleep(600)
    await ownerClick(page, env, view, g, '#a') // a real click focuses the field
    await expect.poll(() => inGuest<boolean>(env, g, "document.activeElement===document.querySelector('#a')")).toBe(true)
    await ownerTypeNative(env, g, 'mine')
    await expect.poll(() => inGuest<string>(env, g, 'document.querySelector("#a").value')).toBe('mine')
    await expect(banner).toContainText("You're driving. Bot 05 is paused.")
    await shot('handed-you-are-driving') // (after typing: a host screenshot before it is the one thing this test did that the others do not, and the keystrokes after it were intermittently dropped)
    await expect(banner).toContainText('Bot 05 is driving', { timeout: 8000 }) // 4 s after the last input the mark is the quiet one again
    await expect(banner.getByRole('button', { name: 'Take back' })).toBeVisible()
    await shot('handed-bot-driving')

    // The Bot takes the very tab (its card is approved by the harness), reads it, and cannot leave the site. Owner input pauses its acts.
    put(env, { 'cd-handed': { match: 'cd handed tab', steps: [step({ action: 'take_owner_tab', tabId: `o${g}` }), step({ action: 'read_page' }), step({ action: 'navigate', url: `http://localhost:${port}/other` }), step({ action: 'get_text' }), step({ action: 'scroll', direction: 'down' }, 3000), step({ action: 'read_page' }, 25_000)] } })
    const n0 = (await b.outputs()).filter(Boolean).length
    await sleep(4300)
    await b.start('cd handed tab')
    for (let i = 0; i < 200 && !(await b.outputs()).filter(Boolean).slice(-4).some((x) => /handed to you for|Open other sites/.test(x)); i++) await sleep(100) // the site-lock refusal is the step before the one the owner interrupts
    await ownerClick(page, env, view, g, '#b')
    for (let i = 0; i < 300 && !SOFT.test((await b.outputs()).filter(Boolean).at(-1) ?? ''); i++) await sleep(100) // (the transcript read is a window of the latest calls, so read from the end)
    const o = (await b.outputs()).filter(Boolean).slice(-6)
    const all = JSON.stringify(o)
    expect(o.some((x) => x.includes(`Took over the owner's tab t${g}`)), all).toBe(true)
    expect(o.some((x) => x.includes('Note')), 'read_page works').toBe(true)
    expect(o.some((x) => /handed to you for 127\.0\.0\.1|Open other sites in your own tab/.test(x)), 'every grant check stays: the site lock refuses another site').toBe(true)
    expect(o.some((x) => x.includes('Work /mine') && !SOFT.test(x)), 'get_text works').toBe(true)
    expect(o.some((x) => SOFT.test(x)), 'owner input on a handed tab pauses the Bot\'s acts').toBe(true)
    expect(await inGuest<string>(env, g, 'location.href')).toContain('/mine') // nothing moved the owner's tab
    await b.idle()
    await banner.getByRole('button', { name: 'Take back' }).click().catch(() => {})
  } finally { b.stop() }
})

/** The webview element showing guest `g` (a Bot can have several pages mounted, one shown). */
const viewOf = async (page: Page, g: number) => {
  const i = await page.locator('webview').evaluateAll((els, id) => els.findIndex((e) => (e as unknown as { getWebContentsId(): number }).getWebContentsId() === id), g)
  return page.locator('webview').nth(i)
}
const FOCUS_PAGE = '/focus' // served below: autofocus plus a script that calls focus() every 30 ms
const composerTyping = async (page: Page, text: string) => {
  const c = page.getByRole('textbox', { name: 'Message' })
  await c.click()
  await page.keyboard.type(text, { delay: 120 })
  return c
}

test('focus safety: while the Bot navigates its tab to a page that grabs focus in a loop, the chat composer keeps every character the owner types', async ({ page, env, size: vp }) => {
  test.setTimeout(300_000)
  const b = await bot(page, env)
  try {
    put(env, { 'cd-f-open': { match: 'cd focus open', steps: [step({ action: 'tab_new', url: `${base()}/work` })] }, 'cd-f-go': { match: 'cd focus go', steps: [step({ action: 'navigate', url: `${base()}${FOCUS_PAGE}` }, 2500)] } })
    await page.reload(); await page.locator('.rail').waitFor()
    await page.locator(`.rail [data-id="${b.id}"]`).first().click()
    await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
    await page.keyboard.press(`${MOD}+i`)
    await b.run('cd focus open')
    if (vp.width > 1000) { await page.locator('.bs-tab[data-kind="botweb"] .bs-body').click(); await expect(page.locator('.bw-view')).toBeVisible() } // shown, beside the chat (at 900 px the chat and the Stage take turns: the page is mounted but not shown)
    await showChat(page)
    const text = 'the owner keeps typing while the page fights for focus'
    await b.start('cd focus go')
    const c = await composerTyping(page, text)
    await b.idle()
    const g = (await guestOf(env, FOCUS_PAGE))
    expect(g, 'the Bot really loaded the focus-grabbing page').not.toBeNull()
    await expect(c).toHaveValue(text)
  } finally { b.stop() }
})

test('focus safety on a handed owner tab: a Bot navigation neither pulls focus out of the composer nor into the page', async ({ page, env }) => {
  test.setTimeout(300_000)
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
    put(env, { 'cd-h-go': { match: 'cd handed focus', steps: [step({ action: 'take_owner_tab', tabId: `o${g}` }), step({ action: 'navigate', url: `${base()}${FOCUS_PAGE}` }, 2500)] } })
    await showChat(page)
    const text = 'typing in the composer during a navigation'
    await b.start('cd handed focus')
    const c = await composerTyping(page, text)
    await b.idle()
    await expect(c).toHaveValue(text)
    await expect.poll(() => inGuest<string>(env, g, 'location.pathname'), { timeout: 15_000 }).toBe(FOCUS_PAGE)
    // and with nothing focused, the Bot's navigation does not hand the page the keyboard either
    await page.locator('body').click({ position: { x: 5, y: 5 } })
    put(env, { 'cd-h-go2': { match: 'cd handed again', steps: [step({ action: 'take_owner_tab', tabId: `o${g}` }), step({ action: 'navigate', url: `${base()}/mine` })] } }) // (a grant lasts for one run)
    await b.run('cd handed again')
    await expect.poll(() => inGuest<string>(env, g, 'location.pathname'), { timeout: 15_000 }).toBe('/mine')
    expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe('WEBVIEW')
  } finally { b.stop() }
})

test.skip('Browser view: while the owner types in tab A, a Bot read and tab_switch on tab B do not move the view off A, and every character lands', async ({ page, env }) => {
  test.setTimeout(400_000)
  const b = await bot(page, env)
  try {
    put(env, { 'cd-v-a': { match: 'cd view a', steps: [step({ action: 'tab_new', url: `${base()}/work` })] }, 'cd-v-b': { match: 'cd view b', steps: [step({ action: 'tab_new', url: `${base()}/second` })] } })
    await page.reload(); await page.locator('.rail').waitFor()
    await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill('Bot 05'); await page.keyboard.press('Enter')
    await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
    await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill('open the bot'); await page.locator('.palette').getByText("Open the Bot's browser").click()
    await expect(page.locator('.bt')).toBeVisible()
    const last = async () => (await b.outputs()).filter(Boolean).at(-1) ?? '' // (the transcript read is a window of the latest calls: read from the end)
    await b.run('cd view a'); const ta = /tabId (t\d+)/.exec(await last())?.[1]
    await b.run('cd view b'); const tb = /tabId (t\d+)/.exec(await last())?.[1]
    expect(ta && tb).toBeTruthy()
    put(env, { 'cd-v-back': { match: 'cd view back', steps: [step({ action: 'tab_switch', tabId: ta }), step({ action: 'read_page' })] }, 'cd-v-away': { match: 'cd view away', steps: [step({ action: 'read_page', tabId: tb }, 1500), step({ action: 'tab_switch', tabId: tb }, 1500), step({ action: 'find', query: 'x', tabId: tb }, 1500), step({ action: 'read_page', tabId: tb }, 1500)] } })
    await b.run('cd view back')
    const g = Number(ta!.slice(1))
    const view = await viewOf(page, g)
    await expect(view).toBeVisible()
    const stage = page.locator('.bt-stage').last()
    const onStage = async () => { const v = await (await viewOf(page, g)).boundingBox(), st = await stage.boundingBox(); return !!v && !!st && Math.abs(v.x - st.x) < 4 && Math.abs(v.y - st.y) < 4 && v.width > 200 }
    await expect.poll(onStage, { timeout: 10_000 }).toBe(true)
    await inGuest(env, g, 'scrollTo(0,0)')
    for (let i = 0; i < 6; i++) { // the owner is now using A: click until the page says the field has focus
      await ownerClick(page, env, view, g, '#a'); await view.evaluate((el) => (el as HTMLElement).focus()); await sleep(600)
      if (await inGuest<boolean>(env, g, `document.activeElement===document.querySelector('#a')`)) break
    }
    await b.start('cd view away')
    const text = 'abcdefghijklmnopqrstuvwxyz'
    for (const ch of text) { await page.keyboard.type(ch); await sleep(230) } // ~6 s: spans every Bot step on B
    await b.idle()
    expect(await inGuest<string>(env, g, 'document.querySelector("#a").value'), 'every character landed in A').toBe(text)
    expect(await onStage(), 'A stayed on the stage the whole time').toBe(true)
  } finally { b.stop() }
})

for (const zoom of [1.25, 0.8]) {
  test.skip(`zoom ${zoom * 100}%: the Bot's clicks never count as the owner's; the owner's click still does`, async ({ page, env }) => {
    test.setTimeout(400_000)
    const b = await bot(page, env)
    try {
      put(env, { 'cd-z-open': { match: 'cd zoom open', steps: [step({ action: 'tab_new', url: `${base()}/zoomed` }), step({ action: 'read_page' })] } })
      await page.reload(); await page.locator('.rail').waitFor()
      await listen(page)
      await page.locator(`.rail [data-id="${b.id}"]`).first().click()
      await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
      await page.keyboard.press(`${MOD}+i`)
      const opened = await b.run('cd zoom open')
      const btn = /\[(e\d+)\] button "Press"/.exec(opened.at(-1) ?? '')?.[1]
      expect(btn).toBeTruthy()
      await page.locator('.bs-tab[data-kind="botweb"] .bs-body').click()
      const g = (await guestOf(env, '/zoomed'))!
      const view = await viewOf(page, g)
      await expect(view).toBeVisible()
      await env.app.evaluate(({ webContents }, [i, z]) => webContents.fromId(i as number)!.setZoomFactor(z as number), [g, zoom] as const)
      await sleep(500)
      const clicks = Array.from({ length: 6 }, () => [step({ action: 'read_page' }), step({ action: 'click', ref: btn, snapshotId: '$snapshotId' }), step({ action: 'key', keys: 'Enter' })]).flat()
      put(env, { 'cd-z-bot': { match: 'cd zoom clicks', steps: clicks } })
      const outs = await b.run('cd zoom clicks')
      expect(outs.filter((o) => /owner is using/.test(o)), 'no Bot step refused').toEqual([])
      expect(await b.oi(), `Bot clicks and keys at ${zoom * 100}% never registered as the owner`).toBe(0)
      expect(Number(await inGuest<string>(env, g, 'document.querySelector("#n").textContent')), 'the clicks landed').toBeGreaterThanOrEqual(6)
      await sleep(600)
      await ownerClick(page, env, view, g, '#b')
      await expect.poll(() => b.oi(), { timeout: 5000 }).toBe(1)
    } finally {
      // Zoom is kept per host by the Bot's session: left at 80% it made every later 127.0.0.1 page in this worker report a scaled viewport (feat-browser-tool-parity's resize).
      await env.app.evaluate(({ webContents }) => { for (const w of webContents.getAllWebContents()) if (w.getType() === 'webview' && !w.isDestroyed()) w.setZoomFactor(1) }).catch(() => {})
      b.stop()
    }
  })
}

// Last on purpose: it leaves an owner webview focused, which the real-keyboard sections above should not inherit.
test('premise: Electron reports a Bot\'s CDP input exactly like the owner\'s (so the shim must mark its own), and never page-script input', async ({ page, env }) => {
  test.setTimeout(120_000)
  await page.keyboard.press(`${MOD}+t`)
  await page.getByTestId('newtab').getByRole('combobox').waitFor({ timeout: 5000 }).catch(() => {})
  const field = (await page.getByTestId('newtab').getByRole('combobox').isVisible().catch(() => false)) ? page.getByTestId('newtab').getByRole('combobox') : page.getByTestId('omnibox').getByRole('textbox')
  await field.fill(`${base()}/premise`); await field.press('Delete'); await field.press('Enter')
  await expect.poll(() => guestOf(env, '/premise'), { timeout: 20_000 }).not.toBeNull()
  const g = (await guestOf(env, '/premise'))!
  await env.app.evaluate(({ webContents }, i) => { const w = webContents.fromId(i as number)!; const log: string[] = ((globalThis as unknown as { __log: string[] }).__log = []); w.on('input-event', (_e, ev) => { log.push(ev.type) }); if (!w.debugger.isAttached()) w.debugger.attach('1.3') }, g)
  const seen = () => env.app.evaluate(() => (globalThis as unknown as { __log: string[] }).__log.splice(0))
  const cdp = (m: string, p: object) => env.app.evaluate(({ webContents }, [i, m, p]) => webContents.fromId(i as number)!.debugger.sendCommand(m as string, p as object), [g, m, p] as const)
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: 50, y: 60, button: 'left', clickCount: 1 })
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 50, y: 60, button: 'left', clickCount: 1 })
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', text: 'a' })
  await cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 50, y: 60, deltaX: 0, deltaY: 100 })
  await sleep(300)
  const bot = await seen()
  for (const t of ['mouseDown', 'keyDown', 'mouseWheel']) expect(bot, 'CDP input is reported, so main must tell it apart').toContain(t)
  await inGuest(env, g, `(()=>{const a=document.querySelector('#a');a.click();a.dispatchEvent(new MouseEvent('mousedown',{bubbles:true}));a.dispatchEvent(new KeyboardEvent('keydown',{key:'x',bubbles:true}));a.dispatchEvent(new WheelEvent('wheel',{deltaY:50}));document.body.click()})()`)
  await sleep(300)
  expect(await seen(), 'page script never reaches the input pipeline').toEqual([])
  const b = (await page.locator('.web-view').first().boundingBox())!
  await page.mouse.click(b.x + 60, b.y + 60); await page.keyboard.type('b'); await page.mouse.wheel(0, 120)
  await sleep(300)
  const owner = await seen()
  for (const t of ['mouseDown', 'keyDown', 'mouseWheel']) expect(owner).toContain(t)
})
