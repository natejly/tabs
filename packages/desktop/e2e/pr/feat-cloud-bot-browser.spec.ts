import { createServer, type Server } from 'node:http'
import { readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import type { Page } from '@playwright/test'
import WebSocket from 'ws'
import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// Cloud web use: a Bot set to "The server (cloud)" browses in a Chromium on the server computer even while the app is open, keeps its page there,
// and the owner watches it live in the Browser tab and takes over (clicks and keys are forwarded). Real headless Chromium with its own temp profile on a local page, no internet.
// The relay choice: a second (fake) desktop is listed by name and can be chosen in Settings > Browser > "Bot tabs open on".
const WORD = 'cloud-page-marker-71c2'
let srv: Server, port = 0, typed = ''
test.beforeAll(async () => {
  srv = createServer((req, res) => {
    if (req.method === 'POST') { let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => { typed = b; res.end('ok') }); return }
    res.setHeader('content-type', 'text/html')
    res.end(`<!doctype html><title>Cloud page</title><body style="margin:0;font:16px sans-serif"><h1>${WORD}</h1>
<input id="n" aria-label="Note" autocomplete="off" style="position:absolute;left:10%;top:30%;width:60%;height:12vh;font-size:5vh" oninput="fetch('/t',{method:'POST',body:this.value})">`)
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })
let before = ''
test.beforeEach(async ({ env }) => { before = readFileSync(env.fakeScript, 'utf8') })
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

type Env = { url: string; token: string; fakeScript: string }
const mkApi = (env: Env) => {
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  return async (m: string, p: string, body?: unknown): Promise<any> => { const r = await fetch(env.url + p, { method: m, headers: auth, body: body === undefined ? undefined : JSON.stringify(body) }); if (!r.ok) throw new Error(`${m} ${p} ${r.status} ${await r.text()}`); return r.status === 204 ? undefined : r.json() }
}

async function openTab(page: Page) {
  await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill('Bot 05'); await page.keyboard.press('Enter')
  await expect(page.locator('.palette')).toHaveCount(0)
  await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill('open the bot'); await page.locator('.palette').getByText("Open the Bot's browser").click()
  await expect(page.locator('.bt')).toBeVisible()
}
async function clickAt(page: Page, fx: number, fy: number) {
  const el = page.locator('.bt-frame')
  const b = (await el.boundingBox())!
  const [nw, nh] = await el.evaluate((i: HTMLImageElement) => [i.naturalWidth, i.naturalHeight])
  const k = Math.min(b.width / nw!, b.height / nh!), w = nw! * k, h = nh! * k
  await page.mouse.click(b.x + (b.width - w) / 2 + fx * w, b.y + (b.height - h) / 2 + fy * h)
}

test('cloud mode: the Bot browses on the server with the app open, the owner watches and takes over', async ({ page, env }) => {
  test.setTimeout(180_000)
  const api = mkApi(env)
  const id = ((await api('GET', '/api/agents')) as { id: string; name: string }[]).find((b) => b.name === 'Bot 05')!.id
  await api('PUT', '/api/plugins/boathouse-browser/enabled', { enabled: true })
  const a = (await api('GET', '/api/agents')).find((b: { id: string }) => b.id === id)
  await api('PATCH', `/api/agents/${id}`, { plugins: [...new Set([...(a.plugins ?? []), 'boathouse-browser'])] })
  const cur = await api('GET', '/api/settings')
  await api('PUT', '/api/settings', { ...cur, loop: { ...cur.loop, toolSearch: 'off' } }) // the scripted model calls the tool directly, not through tool_search
  expect((await api('GET', `/api/boathouse-browser/${id}/backend`)).effective).toBe('auto')
  await api('PUT', `/api/boathouse-browser/${id}/backend`, { backend: 'cloud' })
  expect(await api('GET', `/api/boathouse-browser/${id}/backend`)).toMatchObject({ backend: 'cloud', effective: 'cloud', appConnected: true })

  const site = `http://127.0.0.1:${port}/`
  writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), 'cloud go': { match: 'cloud go', steps: [{ tool: 'boathouse_browser', input: { action: 'navigate', url: site } }, { tool: 'boathouse_browser', input: { action: 'get_text' } }] } }))
  await page.reload(); await page.locator('.rail').waitFor()
  await api('POST', '/api/sendPrompt', { agentId: id, messageId: crypto.randomUUID(), text: 'cloud go' })
  let on = true
  void (async () => { while (on) { for (const ap of await api('GET', '/api/approvals').catch(() => [])) await api('POST', `/api/approvals/${ap.approvalId}/resolve`, { resolution: 'allow-once', actionHash: ap.actionHash }).catch(() => {}); await new Promise((r) => setTimeout(r, 300)) } })()
  const outs = async () => ((await api('GET', `/api/agents/${id}/transcript`)).entries as { body: { kind: string; name?: string; output?: string } }[]).filter((e) => e.body.kind === 'tool_call' && e.body.name === 'boathouse_browser').map((e) => e.body.output ?? '')
  await expect.poll(async () => (await outs()).some((o) => o.includes(WORD)), { timeout: 90_000, message: 'tool outputs' }).toBe(true).catch(async (e) => { console.log('OUTS', JSON.stringify(await outs())); throw e })
  on = false
  // It ran on the server (not as a tab in the open app), and said nothing about losing a desktop.
  expect((await api('GET', `/api/boathouse-browser/${id}/backend`)).running).toBe('cloud')
  expect((await outs()).join('\n')).not.toContain('lost your tab')

  // The owner watches it from the app: the live picture, with the page's address.
  await openTab(page)
  await expect(page.locator('.bt-frame')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('[data-testid=omnibox] .ab-shown')).toContainText('127.0.0.1')
  // and takes over: a click and keys reach the server-side page.
  await page.locator('.bt').getByRole('button', { name: /^Take over/ }).click()
  await expect.poll(async () => (await api('GET', '/api/boathouse-browser/status')).browsers.find((b: { agentId: string }) => b.agentId === id)?.held).toBe(true)
  await clickAt(page, 0.3, 0.36)
  await page.keyboard.type('owner typed this')
  await expect.poll(() => typed, { timeout: 10_000 }).toBe('owner typed this')
  await page.locator('.bt').getByRole('button', { name: /^Give back/ }).click().catch(() => {})
  await api('POST', `/api/boathouse-browser/${id}/control`, { on: false }).catch(() => {})
  await api('POST', `/api/boathouse-browser/${id}/stop`)
  await api('PUT', `/api/boathouse-browser/${id}/backend`, { backend: null })
  await api('PUT', '/api/settings', cur)
})

test('relay choice: a second computer is listed by name and can be chosen for Bot tabs', async ({ page, env }) => {
  test.setTimeout(90_000)
  const api = mkApi(env)
  const ws = new WebSocket(`${env.url.replace(/^http/, 'ws')}/api/boathouse-browser/relay`, [`bearer.${env.token}`, 'device.e2elaptop01'])
  await new Promise<void>((r, j) => { ws.once('open', () => r()); ws.once('error', j) })
  ws.send(JSON.stringify({ ev: 'hello', name: 'E2E Laptop' }))
  try {
    await expect.poll(async () => (await api('GET', '/api/boathouse-browser/devices')).devices.map((d: { name: string }) => d.name), { timeout: 10_000 }).toContain('E2E Laptop')
    expect((await api('GET', '/api/boathouse-browser/devices')).devices.length).toBeGreaterThanOrEqual(2) // the app and the laptop: neither replaced the other
    await page.reload(); await page.locator('.rail').waitFor()
    await openSettingsPage(page, 'Browser')
    await page.getByRole('tab', { name: 'Browser' }).first().click().catch(() => {})
    const pick = page.getByTestId('bot-tabs-on')
    await expect(pick).toBeVisible({ timeout: 15_000 })
    await pick.getByRole('combobox').click()
    await page.getByRole('option', { name: 'E2E Laptop' }).click()
    await expect.poll(async () => (await api('GET', '/api/boathouse-browser/devices')).preferred?.name).toBe('E2E Laptop')
    await pick.getByRole('combobox').click()
    await page.getByRole('option', { name: 'Most recently used computer' }).click()
    await expect.poll(async () => (await api('GET', '/api/boathouse-browser/devices')).preferred).toBe(null)
  } finally { ws.close() }
})
