import { expect, test } from '../fixtures'
import { createServer, type Server } from 'node:http'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'

// Bot tab badges (browser-mode PR 2.3): a Bot tab keeps its face and gains a state dot (driving, needs you); an approval carries the tab it waits on, so only
// that tab gets the amber dot and the approval bar. Local fixture pages and a mocked model only.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/feat-bot-tab-badges'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
let srv: Server, port = 0
test.beforeAll(async () => {
  srv = createServer((req, res) => {
    res.setHeader('content-type', 'text/html')
    const two = (req.url ?? '/').startsWith('/two')
    res.end(`<!doctype html><title>${two ? 'Hotels' : 'Lamps'}</title><body style="margin:0;font:20px sans-serif;background:#fff"><h1 style="margin:24px">${two ? 'Lisbon hotels' : 'Add a lamp'}</h1><button style="margin:24px;padding:12px 24px;font-size:20px">Add to cart</button>`)
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })
let before = ''
test.beforeEach(async ({ env }) => { before = readFileSync(env.fakeScript, 'utf8') })
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

const step = (input: Record<string, unknown>, holdMs?: number) => ({ tool: 'boathouse_browser', input, ...(holdMs ? { holdMs } : {}) })

test('tab badges: face plus state dot, Needs you on the tab the approval names, approval bar', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(240_000)
  mkdirSync(SHOTS, { recursive: true })
  const call = async (m: string, p: string, body?: unknown) => {
    const r = await fetch(env.url + p, { method: m, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error(`${m} ${p} ${r.status} ${await r.text()}`)
    return r.json() as Promise<any>
  }
  const id = (await call('GET', '/api/agents')).find((b: { name: string }) => b.name === 'Bot 05').id
  await call('PUT', '/api/plugins/boathouse-browser/enabled', { enabled: true })
  const a = (await call('GET', '/api/agents')).find((b: { id: string }) => b.id === id)
  await call('PATCH', `/api/agents/${id}`, { plugins: [...new Set([...(a.plugins ?? []), 'boathouse-browser'])] })
  const one = `http://127.0.0.1:${port}/`, two = `http://127.0.0.1:${port}/two`
  const put = (extra: Record<string, unknown>) => writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), ...extra }))
  put({ 'tb-open': { match: 'tb open', steps: [step({ action: 'tab_new', url: one }), step({ action: 'tab_new', url: two }), step({ action: 'read_page' })] } })
  await page.reload(); await page.locator('.rail').waitFor()
  const approveAll = async () => { for (const ap of await call('GET', '/api/approvals')) await call('POST', `/api/approvals/${ap.approvalId}/resolve`, { resolution: 'allow-once', actionHash: ap.actionHash }).catch(() => {}) }
  try {
    const status = async () => (await call('GET', '/api/agents')).find((b: { id: string }) => b.id === id).status as string
    const idle = async () => { for (let i = 0; i < 150; i++) { await approveAll(); if ((await status()) === 'idle' && i > 3) return; await new Promise((r) => setTimeout(r, 400)) } throw new Error('the run did not finish') }
    const start = (text: string) => call('POST', '/api/sendPrompt', { agentId: id, messageId: crypto.randomUUID(), text })
    await page.locator(`.rail [data-id="${id}"]`).first().click()
    await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
    await page.keyboard.press(`${MOD}+i`)
    await start('tb open'); await idle()
    const tabs = page.locator('.bs-tab[data-kind="botweb"]')
    await expect(tabs).toHaveCount(2, { timeout: 20_000 })
    const out = ((await call('GET', `/api/agents/${id}/transcript`)).entries as { body: { kind: string; name?: string; output?: string } }[]).filter((e) => e.body.kind === 'tool_call' && e.body.name === 'boathouse_browser').map((e) => e.body.output ?? '')
    const ref = /\[(\w+)\] button "Add to cart"/.exec(out.at(-1) ?? '')?.[1]
    expect(ref, 'read_page listed the button').toBeTruthy()
    put({ 'tb-click': { match: 'tb click', steps: [step({ action: 'click', ref, snapshotId: '$snapshotId' }), step({ action: 'read_page' })] } })
    await tabs.nth(0).locator('.bs-body').click() // watch the other tab: the dot must still land on the Bot's own
    await start('tb click')

    // The click asks. The approval names the tab it waits on.
    let pend: { tabKey?: string; summary: string; title: string } | undefined
    for (let i = 0; i < 60 && !pend; i++) { pend = (await call('GET', '/api/approvals'))[0]; if (!pend) await new Promise((r) => setTimeout(r, 400)) }
    expect(pend, 'the click asked').toBeTruthy()
    expect(pend!.tabKey).toMatch(/^t\d+$/)

    // Only the second tab (Hotels, where the Bot is) is badged; each keeps one face; the first has no dot.
    const hotels = tabs.nth(1), lamps = tabs.nth(0)
    await expect(hotels.locator('.bs-dot.needs')).toBeVisible({ timeout: 15_000 })
    await expect(lamps.locator('.bs-dot')).toHaveCount(0)
    await expect(hotels.locator('.bs-ico').first().locator('canvas, svg, img')).toHaveCount(1)
    await expect(page.locator('.bt-need:visible')).toHaveCount(0) // the Lamps page is in front: the approval bar is not on it

    // Hotels in front: the approval bar, with the card's words, is on the tab the approval names.
    await hotels.locator('.bs-body').click()
    const bar = page.locator('.bt-need:visible')
    await expect(bar).toBeVisible()
    await expect(bar).toContainText('Add to cart')
    await page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? '1600' : '900'}-needs-you-${theme}.png` })

    // Answer it: the dot and the bar go; while the Bot works the tab shows the driving dot.
    await approveAll()
    await expect(page.locator('.bt-need:visible')).toHaveCount(0, { timeout: 15_000 })
    await expect(hotels.locator('.bs-dot.needs')).toHaveCount(0)
    await idle()
    put({ 'tb-hold': { match: 'tb hold', steps: [step({ action: 'read_page' }, 25_000)] } })
    await start('tb hold')
    await expect(hotels.locator('.bs-dot.driving')).toBeVisible({ timeout: 30_000 })
    await expect(lamps.locator('.bs-dot')).toHaveCount(0)
    await page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? '1600' : '900'}-driving-dot-${theme}.png` })
  } finally { await call('POST', '/api/interrupt', { agentId: id }).catch(() => {}); await approveAll().catch(() => {}) }
})
