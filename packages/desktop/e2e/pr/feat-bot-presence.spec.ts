import { toggleFull } from '../stage'
import { expect, test } from '../fixtures'
import { createServer, type Server } from 'node:http'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'

// Bot presence (browser-mode PR 2.1): while a Bot drives its tab the page gets a thin solid Bot-colored edge (no glow) and the Bot's cursor, and in browse
// (Focus page) a stop pill with Stop. Local fixture page and a mocked model only.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/feat-bot-presence'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
let srv: Server, port = 0
test.beforeAll(async () => {
  srv = createServer((_req, res) => {
    res.setHeader('content-type', 'text/html')
    res.end('<!doctype html><title>Lamp shop</title><body style="margin:0;font:20px sans-serif;background:#fff"><h1 style="margin:24px">Add a lamp</h1><button style="margin:24px;padding:12px 24px;font-size:20px">Add to cart</button>')
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })
let before = ''
test.beforeEach(async ({ env }) => { before = readFileSync(env.fakeScript, 'utf8') })
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

const step = (input: Record<string, unknown>, holdMs?: number) => ({ tool: 'boathouse_browser', input, ...(holdMs ? { holdMs } : {}) })

test('Bot presence: solid edge and cursor while it drives, stop pill in browse, Stop ends the run', async ({ page, env, theme, size: vp }) => {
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
  const url = `http://127.0.0.1:${port}/`
  const put = (extra: Record<string, unknown>) => writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), ...extra }))
  put({ 'bp-open': { match: 'bp open', steps: [step({ action: 'tab_new', url }), step({ action: 'read_page' })] } })
  await page.reload(); await page.locator('.rail').waitFor()
  const approve = setInterval(() => { void call('GET', '/api/approvals').then((l: { approvalId: string; actionHash: string }[]) => l.forEach((ap) => call('POST', `/api/approvals/${ap.approvalId}/resolve`, { resolution: 'allow-once', actionHash: ap.actionHash }).catch(() => {}))).catch(() => {}) }, 400)
  try {
    const status = async () => (await call('GET', '/api/agents')).find((b: { id: string }) => b.id === id).status as string
    const idle = async () => { for (let i = 0; i < 150; i++) { if ((await status()) === 'idle' && i > 3) return; await new Promise((r) => setTimeout(r, 400)) } throw new Error('the run did not finish') }
    const start = (text: string) => call('POST', '/api/sendPrompt', { agentId: id, messageId: crypto.randomUUID(), text })
    await page.locator(`.rail [data-id="${id}"]`).first().click()
    await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
    await page.keyboard.press(`${MOD}+i`)
    await start('bp open'); await idle()
    const botTab = page.locator('.bs-tab[data-kind="botweb"]')
    await expect(botTab).toHaveCount(1, { timeout: 20_000 })
    const out = ((await call('GET', `/api/agents/${id}/transcript`)).entries as { body: { kind: string; name?: string; output?: string } }[]).filter((e) => e.body.kind === 'tool_call' && e.body.name === 'boathouse_browser').map((e) => e.body.output ?? '')
    const ref = /\[(\w+)\] button "Add to cart"/.exec(out.at(-1) ?? '')?.[1]
    expect(ref, 'read_page listed the button').toBeTruthy()
    put({ 'bp-drive': { match: 'bp drive', steps: [step({ action: 'read_page' }), step({ action: 'click', ref, snapshotId: '$snapshotId' }, 1500), step({ action: 'read_page' }, 25_000)] } })
    await botTab.locator('.bs-body').click()
    await expect(page.locator('.bw-view')).toBeVisible()
    await start('bp drive')

    // Driving: a 2px solid edge in the Bot's color with no shadow, and the cursor with the Bot's face on the page.
    const edge = page.getByTestId('act-edge')
    await expect(edge).toBeVisible({ timeout: 25_000 })
    const css = await edge.evaluate((e) => { const c = getComputedStyle(e); return { w: c.borderTopWidth, s: c.borderTopStyle, shadow: c.boxShadow, bg: c.backgroundImage } })
    expect(css).toMatchObject({ w: '2px', s: 'solid', shadow: 'none', bg: 'none' })
    await expect(page.getByTestId('act-cursor')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('act-cursor').locator('.bw-cursor-face')).toBeVisible()
    await expect(page.getByTestId('stop-pill')).toHaveCount(0) // split view keeps Stop in the toolbar

    // Browse (Focus page): the pill at the bottom centre of the page.
    await toggleFull(page)
    const pill = page.getByTestId('stop-pill')
    if (vp.width > 1000) {
      await expect(pill).toBeVisible()
      await expect(pill).toContainText('Bot 05 is driving')
      const pb = (await pill.boundingBox())!, vb = (await page.locator('.bw-view').boundingBox())!
      expect(Math.abs(pb.x + pb.width / 2 - (vb.x + vb.width / 2))).toBeLessThan(4)
      expect(pb.y + pb.height).toBeGreaterThan(vb.y + vb.height - 40)
      await page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? '1600' : '900'}-driving-pill-${theme}.png` })
      await pill.getByRole('button', { name: 'Stop Bot 05' }).click()
      await expect(pill).toHaveCount(0, { timeout: 20_000 })
      await expect(page.getByTestId('act-edge')).toHaveCount(0)
    }
  } finally { clearInterval(approve); await call('POST', '/api/interrupt', { agentId: id }).catch(() => {}) }
})
