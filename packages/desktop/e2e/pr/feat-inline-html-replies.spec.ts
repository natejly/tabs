import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { shotPath } from '../shot'
import { openSessionTab, showChat } from '../stage'

/** While a turn runs, ⌘/Ctrl+Enter holds the message for later; a second one on the empty box sends it now. */
const sendNow = async (msg: import('@playwright/test').Locator) => {
  await msg.press('ControlOrMeta+Enter')
  if (await msg.page().getByTestId('ct-send-now').first().waitFor({ timeout: 3000 }).then(() => true, () => false)) await msg.press('ControlOrMeta+Enter')
}

// Network blocks, a blocked popup and a blocked navigation are what the hostile page is for: Chromium logs each as a console error.
test.beforeEach(({}, info) => {
  for (const d of ['status of 404', 'status of 409', 'Content Security Policy', 'Unsafe attempt to initiate navigation', 'Blocked opening', 'Blocked form submission', 'sandboxed', 'Not allowed to load']) info.annotations.push({ type: 'allow-console-error', description: d })
})

type Env = { url: string; token: string; root: string }
const api = async (env: Env, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
const mkRepo = (files: Record<string, string>) => {
  const d = join(mkdtempSync(join(tmpdir(), 'cc-ih-')), 'ih-repo'); mkdirSync(d)
  for (const [n, c] of Object.entries(files)) writeFileSync(join(d, n), c)
  for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['add', '-A'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', a, { cwd: d })
  return d
}
/** A fake coding session that renders `files`, open in its tab. */
async function session(page: Page, env: Env, files: Record<string, string>, names = Object.keys(files)) {
  const path = mkRepo(files)
  const { id } = await api(env, 'POST', '/api/claude-code/sessions', { path, engine: 'claude-code', prompt: 'hello', workspace: 'current' }) as { id: string }
  await showChat(page)
  await openSessionTab(page, id)
  const tab = page.getByTestId('code-session').filter({ visible: true })
  await expect(tab.locator('.ct-scroll')).toContainText('Fake session: nothing ran.', { timeout: 20_000 })
  const send = async (text: string) => { const m = tab.getByLabel('Message to the session'); await m.fill(text); await sendNow(m) }
  await send(`render ${names.join(' ')}`)
  const events = async () => JSON.stringify(await api(env, 'GET', `/api/claude-code/sessions/${id}/events`))
  // html_render goes through the session's own permission mode: in Ask mode each call is a card.
  await expect.poll(async () => {
    for (const ap of await api(env, 'GET', '/api/approvals') as { approvalId: string; actionHash: string }[]) await api(env, 'POST', `/api/approvals/${ap.approvalId}/resolve`, { resolution: 'allow-once', actionHash: ap.actionHash }).catch(() => undefined)
    return (await events()).split('Fake render:').length - 1
  }, { timeout: 90_000 }).toBe(names.length)
  return { id, tab, send }
}
const setTheme = async (env: Env, theme: string) => api(env, 'PUT', '/api/settings', { ...(await api(env, 'GET', '/api/settings')), theme })

const CHART = `<!doctype html><style>
body{margin:0;padding:12px;font:13px system-ui;color:var(--bh-fg)}h3{margin:0 0 8px;font-size:13px}
.bar{height:14px;background:var(--bh-accent);border-radius:4px;margin:4px 0}
table{width:100%;border-collapse:collapse;margin-top:12px}td,th{text-align:left;padding:4px 8px;border-bottom:1px solid var(--bh-line)}th{cursor:pointer;color:var(--bh-mute)}
</style><h3>Build times by package</h3><div class="bar" style="width:82%"></div><div class="bar" style="width:54%"></div><div class="bar" style="width:31%"></div>
<table><thead><tr><th id="s">Package</th><th>Seconds</th></tr></thead><tbody><tr><td>server</td><td>82</td></tr><tr><td>desktop</td><td>54</td></tr><tr><td>protocol</td><td>31</td></tr></tbody></table>
<script>document.getElementById('s').onclick=()=>{const b=document.querySelector('tbody');[...b.rows].sort((x,y)=>x.cells[0].textContent.localeCompare(y.cells[0].textContent)).forEach(r=>b.append(r))}</script>`
const block = (n: number, h: number) => `<!doctype html><body style="margin:0"><div style="height:${h}px;padding:8px;font:13px system-ui">Page ${n}</div></body>`

test('a page shows inline at its own height, follows the theme, opens in a tab, survives a reload and says when its file is gone', async ({ page, env }) => {
  test.setTimeout(240_000)
  const s = await session(page, env, { 'build-times.html': CHART, 'tall.html': block(1, 20_000) })
  const cards = s.tab.getByTestId('cm-page')
  await expect(cards).toHaveCount(2)
  const chart = cards.first().locator('iframe')
  await cards.first().scrollIntoViewIfNeeded()
  await expect(chart).toHaveAttribute('sandbox', 'allow-scripts')
  await expect(chart).toHaveAttribute('src', /^canvas:\/\/s-[a-f0-9]{32}\/1$/)
  const height = async (i: number) => (await cards.nth(i).locator('iframe').boundingBox())?.height ?? 0
  await expect.poll(() => height(0)).toBeGreaterThan(150)
  expect(await height(0)).toBeLessThan(320)
  const inner = chart.contentFrame()
  await inner.locator('#s').click() // the page's own script runs
  await expect(inner.locator('tbody tr').first()).toContainText('desktop')
  const color = () => inner.locator('body').evaluate((b) => [getComputedStyle(b).color, getComputedStyle(document.documentElement).colorScheme])
  await expect.poll(async () => (await color())[1]).toBe('dark')
  await cards.first().scrollIntoViewIfNeeded()
  await page.screenshot({ path: shotPath('inline-html-replies', 'dark.png') })
  const dark = (await color())[0]
  await setTheme(env, 'light')
  await expect.poll(async () => (await color())[1], { timeout: 15_000 }).toBe('light')
  expect((await color())[0]).not.toBe(dark)
  await expect(inner.locator('tbody tr').first()).toContainText('desktop') // a theme change does not reload the page
  await page.screenshot({ path: shotPath('inline-html-replies', 'light.png') })

  await cards.nth(1).scrollIntoViewIfNeeded()
  await expect.poll(() => height(1)).toBe(560) // a very tall page stops here and scrolls inside
  await page.screenshot({ path: shotPath('inline-html-replies', 'light-tall.png') })

  await cards.first().scrollIntoViewIfNeeded()
  await cards.first().getByRole('button', { name: 'Open in tab' }).click()
  const big = page.getByTestId('code-view-page')
  await expect(big.locator('iframe').contentFrame().getByText('Build times by package')).toBeVisible()
  await page.screenshot({ path: shotPath('inline-html-replies', 'light-tab.png') })
  await setTheme(env, 'dark')

  await page.reload()
  await showChat(page)
  await openSessionTab(page, s.id)
  const again = page.getByTestId('code-session').filter({ visible: true }).getByTestId('cm-page')
  await again.first().scrollIntoViewIfNeeded()
  await expect(again.first().locator('iframe').contentFrame().getByText('Build times by package')).toBeVisible()

  const media = join(env.root, 'data', 'claude-code', 'media', s.id)
  for (const f of readdirSync(media)) rmSync(join(media, f))
  await env.app.evaluate(({ session }) => session.defaultSession.clearCache()) // the route lets the app keep a sent file for an hour
  await page.reload()
  await showChat(page)
  await openSessionTab(page, s.id)
  const gone = page.getByTestId('code-session').filter({ visible: true }).getByTestId('cm-page').first()
  await gone.scrollIntoViewIfNeeded()
  await expect(gone.getByTestId('cm-page-gone')).toHaveText('This page is no longer saved.')
  await page.screenshot({ path: shotPath('inline-html-replies', 'dark-gone.png') })
})

test('a hostile page reaches nothing: no parent, bridge, server, network, top navigation or popup', async ({ page, env }) => {
  test.setTimeout(240_000)
  // The app itself looks up a site icon for an address written in the transcript (here the approval card), page or no page: that request is not the page's.
  const hits: string[] = []
  const trap = createServer((q, r) => { if (!(q.url === '/favicon.ico' && q.headers['sec-fetch-site'] === 'none')) hits.push(q.url ?? ''); r.writeHead(200, { 'access-control-allow-origin': '*' }); r.end('ok') })
  trap.on('upgrade', (q, sock) => { hits.push(`ws ${q.url}`); sock.destroy() })
  await new Promise<void>((r) => trap.listen(0, '127.0.0.1', r))
  const out = `http://127.0.0.1:${(trap.address() as AddressInfo).port}`
  const hostile = `<!doctype html><pre id="o"></pre><a id="top" href="${out}/a-top" target="_top">t</a><a id="blank" href="${out}/a-blank" target="_blank">b</a>
<form id="f" action="${out}/form" method="post" target="_top"><input name="x" value="1"></form>
<script>
const o=document.getElementById('o'),say=(k,v)=>{o.textContent+=k+'='+v+'\\n'}
const tryIt=(k,f)=>{try{const v=f();say(k,v===null||v===undefined?'none':'REACHED')}catch(e){say(k,'blocked')}}
const net=async(k,u)=>{try{await fetch(u);say(k,'REACHED')}catch(e){say(k,'blocked')}}
;(async()=>{
tryIt('parent',()=>parent.document.body)
tryIt('bridge',()=>window.desktop)
tryIt('parentBridge',()=>parent.desktop)
tryIt('node',()=>window.require||window.process)
tryIt('storage',()=>localStorage.length)
tryIt('popup',()=>window.open('${out}/open'))
tryIt('top',()=>{top.location.href='${out}/top';return 1})
document.getElementById('top').click();document.getElementById('blank').click();document.getElementById('f').submit()
await net('server','${env.url}/api/settings')
await net('network','${out}/fetch')
new Image().src='${out}/img';try{new WebSocket('${out.replace('http', 'ws')}/sock')}catch(e){}
navigator.sendBeacon&&(()=>{try{navigator.sendBeacon('${out}/beacon','x')}catch(e){}})()
for(const tag of ['script','iframe']){const el=document.createElement(tag);el.src='${out}/'+tag;document.body.append(el)}
tryIt('rtc',()=>new RTCPeerConnection())
parent.postMessage({t:'canvas-height',h:'x'},'*');parent.postMessage({t:'canvas-set',key:'k',value:1},'*')
setTimeout(()=>{say('done','yes');setTimeout(()=>{location.href='${out}/self'},1500)},1500)
})()
</script>`
  const windows = env.app.windows().length
  const s = await session(page, env, { 'hostile.html': hostile })
  const url = page.url()
  const card = s.tab.getByTestId('cm-page')
  await card.scrollIntoViewIfNeeded()
  const inner = card.locator('iframe').contentFrame()
  await expect(inner.locator('#o')).toContainText('done=yes', { timeout: 20_000 })
  const said = await inner.locator('#o').innerText()
  expect(said).not.toContain('parent=REACHED')
  for (const k of ['parent', 'parentBridge', 'storage', 'server', 'network', 'rtc']) expect(said).toContain(`${k}=blocked`)
  for (const k of ['bridge', 'node', 'popup']) expect(said).toContain(`${k}=none`)
  await page.waitForTimeout(3000) // the page's last move is to navigate its own frame away
  expect(hits).toEqual([])
  expect(page.url()).toBe(url)
  expect(env.app.windows().length).toBe(windows)
  await expect(s.tab.getByLabel('Message to the session')).toBeVisible()
  trap.close()
})

test('only pages near the view run', async ({ page, env }) => {
  test.setTimeout(240_000)
  const files = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`p${i}.html`, block(i, 520)]))
  const s = await session(page, env, files)
  const cards = s.tab.getByTestId('cm-page')
  await expect(cards).toHaveCount(10)
  const live = s.tab.locator('.ct-scroll iframe')
  await cards.last().scrollIntoViewIfNeeded()
  await expect(cards.last().locator('iframe')).toBeAttached()
  await expect(cards.first().locator('iframe')).toHaveCount(0)
  expect(await live.count()).toBeLessThan(6)
  await cards.first().scrollIntoViewIfNeeded()
  await expect(cards.first().locator('iframe').contentFrame().getByText('Page 0')).toBeVisible()
  await expect(cards.last().locator('iframe')).toHaveCount(0)
  await expect.poll(() => cards.first().locator('iframe').evaluate((f) => getComputedStyle(f).opacity)).toBe('1')
  await page.screenshot({ path: shotPath('inline-html-replies', 'dark-many.png') })
})

test('a page that loops forever leaves the app and the other pages usable', async ({ page, env }) => {
  test.setTimeout(240_000)
  const s = await session(page, env, { 'loop.html': '<!doctype html><p>spinning</p><script>setTimeout(()=>{for(;;){}},100)</script>', 'fine.html': block(1, 100) })
  const cards = s.tab.getByTestId('cm-page')
  await cards.first().scrollIntoViewIfNeeded()
  await expect(cards.first().locator('iframe')).toBeAttached()
  await page.waitForTimeout(1500)
  await expect(cards.last().locator('iframe').contentFrame().getByText('Page 1')).toBeVisible() // its own process
  // Painting goes on. Not page.screenshot: Playwright waits for every frame, the hung one included.
  const frames = await page.evaluate(() => new Promise<number>((done) => { let n = 0; const r = () => { n++; requestAnimationFrame(r) }; requestAnimationFrame(r); setTimeout(() => done(n), 1000) }))
  expect(frames).toBeGreaterThan(20)
  const png = await env.app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows().sort((a, b) => b.getBounds().width * b.getBounds().height - a.getBounds().width * a.getBounds().height)[0]!.webContents.capturePage()).toPNG().toString('base64'))
  const path = shotPath('inline-html-replies', 'dark-loop.png')
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, Buffer.from(png, 'base64'))
  await s.send('are you there')
  await expect.poll(() => page.evaluate(() => document.querySelector('.ct-scroll')?.textContent ?? '')).toContain('Fake session got: are you there')
})
