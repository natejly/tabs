import { expect, test } from '../fixtures'
import { createServer, type Server } from 'node:http'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import type { Page } from '@playwright/test'

// Real headless Chromium (own temp profile, never the owner's Chrome) opened by the plugin on a local page: no internet.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/browser-tab'
const PAGE = `<!doctype html><title>Request a quote</title><body style="margin:0;background:#F6F5F2;font:16px sans-serif">
<form onsubmit="return false" style="position:absolute;left:10%;top:10%;width:60%"><input id="n" autocomplete="off" style="width:100%;height:10vh;font-size:5vh" oninput="fetch('/state',{method:'POST',body:this.value})">
<button type="submit" style="margin-top:2vh;height:10vh;font-size:5vh">Send request</button></form>`
let srv: Server, port = 0, typed = ''
const ENTRIES = { 'browser press enter': { match: 'browser press enter', tool: 'boathouse_browser', input: { action: 'key', keys: 'Enter' } } }
let before = ''
test.beforeAll(async () => {
  srv = createServer((req, res) => {
    if (req.method === 'POST') { let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => { typed = b; res.end('ok') }); return }
    if (req.url === '/state') return void res.end(typed)
    res.setHeader('content-type', 'text/html'); res.end(PAGE)
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })
test.beforeEach(async ({ env }) => {
  before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ ...ENTRIES, ...JSON.parse(before) }, null, 2))
})
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

test('Browser tab shell: Bot pages open as tabs, the always-asks card, steps', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(120_000)
  mkdirSync(SHOTS, { recursive: true })
  const size = vp.width > 1000 ? 'large' : 'small'
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const call = async (m: string, p: string, body?: unknown) => { const r = await fetch(env.url + p, { method: m, headers: auth, body: body === undefined ? undefined : JSON.stringify(body) }); if (!r.ok) throw new Error(`${m} ${p} ${r.status} ${await r.text()}`); return r.json() as Promise<any> }
  const id = (await call('GET', '/api/agents')).find((b: { name: string }) => b.name === 'Bot 05').id
  // Off by default: the page says how to turn it on. An earlier spec in the same worker may have turned the plugin on (server state outlives a test), so start from off.
  await call('PUT', '/api/plugins/boathouse-browser/enabled', { enabled: false })
  { const a0 = (await call('GET', '/api/agents')).find((b: { id: string }) => b.id === id); await call('PATCH', `/api/agents/${id}`, { plugins: (a0.plugins ?? []).filter((p: string) => p !== 'boathouse-browser') }) }
  await page.reload(); await page.locator('.rail').waitFor()
  await page.keyboard.press('ControlOrMeta+n'); await page.locator('.palette input').fill('Bot 05'); await page.keyboard.press('Enter')
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
  await page.keyboard.press('ControlOrMeta+n'); await page.locator('.palette input').fill('open the bot'); await page.locator('.palette').getByText("Open the Bot's browser").click()
  await expect(page.getByText('Browser is off')).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/${size}-off-${theme}.png` })

  // Turn it on (hidden window: headless) for this Bot, start it on the local page.
  await call('PUT', '/api/plugins/boathouse-browser/enabled', { enabled: true })
  const a = (await call('GET', '/api/agents')).find((b: { id: string }) => b.id === id)
  await call('PATCH', `/api/agents/${id}`, { plugins: [...new Set([...(a.plugins ?? []), 'boathouse-browser'])] })
  const st = await call('GET', '/api/settings')
  await call('PUT', '/api/settings', { ...st, plugins: { ...(st.plugins ?? {}), 'boathouse-browser': { window: 'hidden' } } })
  await page.reload(); await page.locator('.rail').waitFor()
  await openTab(page)
  await expect(page.getByText(/browser is not open|has not opened a page yet/)).toBeVisible() // the host mounts in App (#1188): the empty state flips from "not open" to "has not opened a page yet" once it registers
  await page.screenshot({ path: `${SHOTS}/${size}-closed-${theme}.png` })
  await page.getByRole('button', { name: 'Start browser' }).click({ timeout: 1500 }).catch(() => {}) // gone once the desktop host is up; the open call below starts it either way
  await call('POST', `/api/boathouse-browser/${id}/open`, { url: `http://127.0.0.1:${port}/` })
  // In the desktop app the Bot's pages are real tabs in this window (feat-bot-browser-tabs covers Take over and typing); the Browser tab is the shell: address, chips, steps. The screencast frame is the non-desktop fallback.
  await expect(page.locator('.bw-view')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('[data-testid=omnibox] .ab-shown')).toContainText('127.0.0.1')
  await page.getByRole('button', { name: 'About this browser' }).click() // "Asks first" is in the ⓘ popover, not a chip
  await expect(page.getByRole('dialog', { name: 'About this browser' })).toContainText('Asks first.')
  await page.keyboard.press('Escape')
  await expect(page.locator('.bs-tab[data-kind="botweb"]')).toHaveCount(1) // the Bot's page is a tab of the strip too
  await page.screenshot({ path: `${SHOTS}/${size}-driving-${theme}.png` })
  void typed; void clickAt

  await page.waitForTimeout(11_000) // the Bot's grace period after a handback
  // The Bot presses Enter in a form: always asks, inline in the drawer.
  await call('POST', '/api/sendPrompt', { agentId: id, messageId: crypto.randomUUID(), text: 'browser press enter' }) // the browser is the active workspace tab: the composer is on the thread tab
  const card = page.getByRole('group', { name: /needs you/i }) // the inline bar under the toolbar (the chat card resolves the same approval)
  await expect(card).toBeVisible({ timeout: 30_000 })
  await expect(card).toContainText(/wants to/i)
  await page.screenshot({ path: `${SHOTS}/${size}-approval-${theme}.png` })
  await card.getByRole('button', { name: 'Allow' }).click()
  await expect(card).toHaveCount(0, { timeout: 15_000 })
  const drawer = page.locator('.bt-drawer')
  await expect(drawer).toHaveCount(0, { timeout: 10_000 }) // the pending card owns the drawer until it is answered
  await page.locator('.bt').getByRole('button', { name: /^Steps/ }).click()
  await expect(drawer).toBeVisible()
  await expect(page.locator('.bt-steps')).toContainText('Pressed a key')
  await page.screenshot({ path: `${SHOTS}/${size}-steps-${theme}.png` })
  await page.locator('.bt').getByRole('button', { name: /^Steps/ }).click()
  await expect(drawer).toHaveCount(0)
  // Closing the tab while holding hands the browser back.
  await page.locator('.bt').getByRole('button', { name: /^Take over/ }).click()
  await expect.poll(async () => (await call('GET', '/api/boathouse-browser/status')).browsers[0].held).toBe(true)
  // The tab's own close button, not ⌘W: after Take over the keyboard is in the Bot's page, which does not forward the shortcut, so the key press landed or not by timing.
  await page.locator('.bs-tab[data-kind="botweb"] .bs-x').click()
  await expect(page.locator('.bs-tab[data-kind="botweb"]')).toHaveCount(0)
  await expect.poll(async () => (await call('GET', '/api/boathouse-browser/status')).browsers[0]?.held ?? false, { timeout: 15_000 }).toBe(false)
  // The omnibox offers "Open in <Bot>'s browser" for a web address once the kind is registered, and it opens this tab.
  await page.keyboard.press('ControlOrMeta+n')
  const omni = page.getByRole('dialog', { name: 'Open anything' })
  await expect(omni).toBeVisible()
  await omni.getByRole('combobox').fill('http://93.184.216.34/quote')
  await omni.getByRole('option', { name: /Open in Bot 05's browser/ }).click()
  await expect(page.locator('.bt')).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/${size}-omnibox-tab-${theme}.png` })
  await call('POST', `/api/boathouse-browser/${id}/stop`)
})

async function openTab(page: Page) {
  await page.keyboard.press('ControlOrMeta+n'); await page.locator('.palette input').fill('Bot 05'); await page.keyboard.press('Enter')
  await expect(page.locator('.palette')).toHaveCount(0)
  await page.keyboard.press('ControlOrMeta+n'); await page.locator('.palette input').fill('open the bot'); await page.locator('.palette').getByText("Open the Bot's browser").click()
  await expect(page.locator('.bt')).toBeVisible()
}
/** A point on the shown page as a fraction of the picture (the frame fills the stage, contained). */
async function clickAt(page: Page, fx: number, fy: number) {
  const el = page.locator('.bt-frame')
  const b = (await el.boundingBox())!
  const [nw, nh] = await el.evaluate((i: HTMLImageElement) => [i.naturalWidth, i.naturalHeight])
  const k = Math.min(b.width / nw!, b.height / nh!), w = nw! * k, h = nh! * k
  await page.mouse.click(b.x + (b.width - w) / 2 + fx * w, b.y + (b.height - h) / 2 + fy * h)
}
