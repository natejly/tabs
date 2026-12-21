import { createServer, type Server } from 'node:http'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { deflateSync } from 'node:zlib'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import type { Locator, Page } from '@playwright/test'
import { expect, test, SHOWN_CHAT, shownChat } from '../fixtures'
import { gotoUrl, openNewTab, openSessions, setLayout } from '../stage'

// BG-DD capture-only spec (not committed to the product tree; a copy lives under audit-1219/prs/BG-DD-shots/). Every surface BG-DD moved onto <Button>, one shot each.
// BGDD_SHOTS=<dir> BGDD_LABEL=before|after. Names: <label>/<surface>-<project>[-reduce-transparency].png
const dir = process.env.BGDD_SHOTS!
const label = process.env.BGDD_LABEL ?? 'after'
const out = join(dir, label)
mkdirSync(out, { recursive: true })

const mod = 'ControlOrMeta'
const hdr = (token: string) => ({ authorization: `Bearer ${token}`, 'content-type': 'application/json' })
/** A valid 120x80 PNG (a gradient), built here with zlib so the app accepts it. */
function makePng(): Buffer {
  const w = 120, h = 80
  const raw = Buffer.alloc((w * 4 + 1) * h)
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; for (let x = 0; x < w; x++) { const o = y * (w * 4 + 1) + 1 + x * 4; raw[o] = 40 + x; raw[o + 1] = 120; raw[o + 2] = 200 - y; raw[o + 3] = 255 } }
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
  const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
  const chunk = (type: string, data: Buffer) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]) }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}
const png = makePng()
const imgPath = join(tmpdir(), 'bgdd-shot.png')
writeFileSync(imgPath, png)

async function snap(page: Page, name: string, target?: Locator) {
  const file = `${out}/${name}-${test.info().project.name}.png`
  await (target ?? page).screenshot({ path: file })
  console.log('SHOT', file)
}
/** Reduce Transparency: the media query through CDP, plus the class main sets from nativeTheme (vibrancy off -> glass-solid). */
async function reduceTransparency(page: Page) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] })
  await page.evaluate(() => { const r = document.documentElement; r.classList.remove('vibrant'); r.classList.add('glass-solid') })
  await page.waitForTimeout(300)
  return async () => {
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: 'no-preference' }] })
    await page.evaluate(() => { const r = document.documentElement; r.classList.remove('glass-solid') })
  }
}
async function openBot(page: Page, name: string) {
  await page.keyboard.press(`${mod}+k`)
  await page.locator('.palette input').fill(name)
  await page.keyboard.press('Enter')
  await expect(shownChat(page).composer).toBeVisible()
}
const send = async (page: Page, text: string) => { const box = page.getByRole('textbox', { name: 'Message' }); await box.fill(text); await box.press('Enter') }

test.beforeEach(({}, info) => { info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }) })
let srv: Server
let port = 0
test.beforeAll(async () => {
  srv = createServer((req, res) => {
    res.setHeader('content-type', 'text/html')
    if ((req.url ?? '').includes('favicon')) { res.statusCode = 404; return void res.end() }
    res.end('<title>Docs Fixture</title><body style="font:20px sans-serif;padding:24px"><h1>Docs Fixture</h1><p>A local page under the address bar.</p>')
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })

test('browser: address bar chip, star, bookmarks bar, failing-star error toast', async ({ page, env }) => {
  test.setTimeout(120_000)
  test.skip(test.info().project.name.includes('nokeys'))
  const s = await (await fetch(`${env.url}/api/settings`, { headers: hdr(env.token) })).json()
  await fetch(`${env.url}/api/settings`, { method: 'PUT', headers: hdr(env.token), body: JSON.stringify({ ...s, showBookmarksBar: true }) })
  for (const [i, t] of ['Docs', 'Tabs repo', 'News', 'Weather', 'A folder'].entries()) {
    const r = await fetch(`${env.url}/api/bookmarks`, { method: 'POST', headers: hdr(env.token), body: JSON.stringify(i === 4 ? { kind: 'folder', title: t, parent: 'bar' } : { title: t, url: `http://127.0.0.1:${port}/${i}`, parent: 'bar' }) })
    expect(r.ok).toBe(true)
  }
  await page.reload()
  await page.locator('.rail').waitFor()
  await openBot(page, 'Bot 01')
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press(`${mod}+i`)
  await openNewTab(page)
  await gotoUrl(page, `http://127.0.0.1:${port}/`)
  const web = page.locator('.stage-item[data-kind="web"]:not(.kept)')
  await expect(web.getByTestId('omnibox')).toBeVisible({ timeout: 20_000 })
  await setLayout(page, 'full')
  if ((page.viewportSize()?.width ?? 1600) < 900 && await page.locator('.cs-chat').isVisible()) await page.locator('.top-rail [data-testid="chat-identity"]').click()
  if ((page.viewportSize()?.width ?? 1600) < 900) { await page.getByText('Docs Fixture').first().click().catch(() => {}); await page.locator('.top-rail .tr-layout[data-layout-btn="full"]').click({ timeout: 1500 }).catch(() => {}) }
  await page.waitForTimeout(800)
  await expect(page.getByTestId('bookmarks-bar')).toBeVisible()
  await page.waitForTimeout(1200)
  await snap(page, 'browser-window')
  await snap(page, 'address-bar', web.getByTestId('omnibox'))
  await snap(page, 'bookmarks-bar', page.getByTestId('bookmarks-bar'))
  // the star, then a failing write for the error toast with Dismiss
  await page.evaluate(() => { const o = window.fetch.bind(window); window.fetch = async (i: any, init?: any) => { const u = String(typeof i === 'string' ? i : i.url ?? i.href); if ((init?.method ?? 'GET') === 'POST' && u.includes('/api/bookmarks')) return new Response(JSON.stringify({ error: 'The bookmark could not be saved.' }), { status: 500, headers: { 'content-type': 'application/json' } }); return o(i, init) } })
  const star = web.getByRole('button', { name: 'Bookmark this page' }).first()
  if (await star.count()) { await star.click(); await page.waitForTimeout(700) }
  await snap(page, 'toast-error-with-dismiss-window')
  const toast = page.locator('[data-sileo-toast]').first()
  if (await toast.count()) await snap(page, 'toast-error-with-dismiss', toast)
  const restore = await reduceTransparency(page)
  await snap(page, 'browser-window-reduce-transparency')
  await restore()
})

test('chat: stash button, reply chip, message thumbs, draw-on-picture swatches', async ({ page }) => {
  test.setTimeout(120_000)
  test.skip(test.info().project.name.includes('nokeys'))
  await openBot(page, 'Bot 02')
  const box = page.getByRole('textbox', { name: 'Message' })
  await box.fill('First draft to stash')
  await box.press(`${mod}+s`)
  await box.fill('Second draft to stash')
  await box.press(`${mod}+s`)
  await page.waitForTimeout(600)
  await snap(page, 'stash-toast-window')
  await snap(page, 'stash-button', page.locator(`${SHOWN_CHAT} .composer-wrap`))
  const stash = page.locator(`${SHOWN_CHAT} .composer-wrap`).getByRole('button', { name: /stash/i }).first()
  if (await stash.count()) { await stash.click(); await page.waitForTimeout(400); await snap(page, 'stash-menu-window'); await page.keyboard.press('Escape') }
  // a picture: attach, open the annotator
  await page.locator(`${SHOWN_CHAT} input[type=file]`).first().setInputFiles(imgPath)
  const draw = page.locator(`${SHOWN_CHAT} .annot-open`).first()
  await expect(draw).toBeVisible({ timeout: 15_000 })
  await draw.click()
  await page.waitForTimeout(600)
  await snap(page, 'image-annotator-swatches-window')
  const sw = page.locator('.img-annot-swatch').first()
  if (await sw.count()) await snap(page, 'image-annotator-swatches', page.locator('.img-annot-swatch').first().locator('xpath=..'))
  await page.keyboard.press('Escape')
  const cancel = page.getByRole('button', { name: 'Cancel' })
  if (await cancel.count()) await cancel.first().click().catch(() => {})
  await box.fill('Here is a picture')
  await box.press('Enter')
  const thumb = page.locator(`${SHOWN_CHAT} .thumb-btn`).first()
  await expect(thumb).toBeVisible({ timeout: 30_000 })
  await expect(page.locator(`${SHOWN_CHAT} .msg-user`).last()).toBeVisible()
  await page.waitForTimeout(1500)
  await snap(page, 'message-thumbs', thumb.locator('xpath=ancestor::*[contains(@class,"msg-user")][1]'))
  await snap(page, 'message-thumbs-window')
  // reply chip: hover the last entry and press Reply
  const entry = page.locator(`${SHOWN_CHAT} .msg-user`).last()
  await entry.hover()
  const reply = page.locator(`${SHOWN_CHAT} .reply-btn`).last()
  await reply.click({ force: true })
  await expect(page.locator(`${SHOWN_CHAT} .reply-chip`)).toBeVisible()
  await snap(page, 'reply-chip', page.locator(`${SHOWN_CHAT} .composer-wrap`))
  await snap(page, 'reply-chip-window')
  const restore = await reduceTransparency(page)
  await snap(page, 'reply-chip-window-reduce-transparency')
  await restore()
})

test('chat [nokeys]: banners and a toast together', async ({ page, env }) => {
  test.setTimeout(90_000)
  test.skip(!test.info().project.name.includes('nokeys'))
  await page.addInitScript(() => { const o = window.fetch.bind(window); window.fetch = async (i: any, init?: any) => { const u = new URL(String(typeof i === 'string' ? i : i.url ?? i.href), location.href); if (u.pathname === '/api/providers' && (init?.method ?? 'GET') === 'GET') return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } }); return o(i, init) } })
  await page.reload()
  await page.locator('.rail').waitFor()
  await openBot(page, 'Bot 03')
  const banners = page.getByTestId('composer-banners')
  await expect(banners).toBeVisible({ timeout: 20_000 })
  await snap(page, 'composer-banner-window')
  await snap(page, 'composer-banner', banners)
  // a toast beside the banner: fail the send
  await page.evaluate(() => { const o = window.fetch.bind(window); window.fetch = async (i: any, init?: any) => { const u = String(typeof i === 'string' ? i : i.url ?? i.href); if ((init?.method ?? 'GET') === 'POST' && /\/api\/agents\/[^/]+\/(messages|send|chat)/.test(u)) return new Response(JSON.stringify({ error: 'The server refused the message.' }), { status: 500, headers: { 'content-type': 'application/json' } }); return o(i, init) } })
  await send(page, 'hello')
  await page.waitForTimeout(1500)
  await snap(page, 'banner-and-toast-window')
  const restore = await reduceTransparency(page)
  await snap(page, 'banner-and-toast-window-reduce-transparency')
  await restore()
  void env
})

test('code session: context ring, commit chip, Files crumbs', async ({ page, env }) => {
  test.setTimeout(120_000)
  test.skip(test.info().project.name.includes('nokeys'))
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: hdr(env.token) })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  const events = [
    { kind: 'note', text: 'Owner: add a greeting helper', from: 'owner', first: true },
    { kind: 'text', text: 'Committed as `a1b2c3d` and merged with [the thread](tabs://thread/x). See also [commit](https://github.com/o/r/commit/0123456789abcdef0123456789abcdef01234567).' },
    { kind: 'result', costUsd: 0.4, turns: 1, durationMs: 20_000, subtype: 'success' },
  ]
  await page.addInitScript(({ agentId, sessionId, events }: any) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const ev = events.map((e: any, i: number) => ({ seq: i + 1, at: now - (events.length - i) * 2000, ...e }))
    const session = () => ({ id: 's1', agentId, repoId: 'r1', cwd: '/repo', title: 'Add greeting helper', prompt: 'p', source: 'agent', engine: 'claude-code', model: 'claude-sonnet-4-5', branch: 'cc/add-greeting-helper', state: 'idle', live: false, files: ['src/greeting.ts'], costUsd: 0.42, turns: 2, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 200_000, startedAt: now - 60_000, result: { at: now, base: 'origin/main' }, context: { pct: 62, tokens: 124000, max: 200000 }, ccMode: 'default' })
    const tree = [{ name: 'src', path: 'src', type: 'dir' }, { name: 'README.md', path: 'README.md', type: 'file', size: 12 }]
    window.fetch = async (input: any, init?: any) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      const p = u.pathname
      if (p === `/api/agents/${agentId}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 'sys-1', agentId, sessionId, createdAt: now, body: { kind: 'event_line', text: 'Started a coding session: Add greeting helper', open: { kind: 'code', id: 's1' } } }] })
      if (p === '/api/claude-code/sessions') return json([session()])
      if (p === '/api/claude-code/sessions/s1') return json(session())
      if (p === '/api/claude-code/sessions/s1/events') return json(ev.filter((e: any) => e.seq > Number(u.searchParams.get('after') ?? 0)))
      if (p.startsWith('/api/claude-code/sessions/s1/git')) return json({ branch: 'cc/add-greeting-helper', base: 'main', forge: { kind: 'github', label: 'GitHub', noun: 'pull request' }, dirty: false, changed: [], changedCount: 0, working: false, hooks: false, upstream: false, ahead: 0, behind: 0, pushed: false, can: { commit: 'Nothing to commit.' }, next: null })
      if (/\/api\/coding\/terminals/.test(p)) return json(p === '/api/coding/terminals' ? [] : { ok: true })
      if (p.startsWith('/api/claude-code/sessions/s1/files')) return json({ entries: tree, path: u.searchParams.get('path') ?? '', text: '# Readme\n', binary: false, truncated: false })
      return orig(input, init)
    }
  }, { agentId: env.throwaway, sessionId, events })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await page.waitForTimeout(1200)
  await snap(page, 'event-line-sysline-window')
  const sys = page.locator('button.sysline').first()
  if (await sys.count()) await snap(page, 'event-line-sysline', sys)
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press(`${mod}+i`)
  await setLayout(page, 'full')
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s1"]').click()
  const tab = page.getByTestId('code-session')
  await expect(tab).toBeVisible({ timeout: 20_000 })
  await page.waitForTimeout(1500)
  await snap(page, 'code-session-window')
  const ring = tab.locator('.ctx-btn').first()
  if (await ring.count()) await snap(page, 'context-ring', ring.locator('xpath=ancestor::*[contains(@class,"composer")][1]'))
  const sha = tab.locator('.ct-sha').first()
  if (await sha.count()) await snap(page, 'commit-chip', sha.locator('xpath=..'))
  const chip = tab.locator('.md-chip').first()
  if (await chip.count()) await snap(page, 'thread-chip', chip.locator('xpath=..'))
  // Files view crumbs
  const files = tab.getByRole('button', { name: /^Files$/ }).first()
  if (await files.count()) { await files.click().catch(() => {}); await page.waitForTimeout(800); await snap(page, 'files-view-window') }
  const restore = await reduceTransparency(page)
  await snap(page, 'code-session-window-reduce-transparency')
  await restore()
})
