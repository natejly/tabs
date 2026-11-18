import { expect, test } from '../fixtures'
import { createServer, type Server } from 'node:http'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'

// Tab control (browser-mode PR 2.2): control is per tab. A click on a page the Bot drives opens the Take over prompt (Esc and Keep watching dismiss it);
// Take over holds that tab only, with a Held bar and Done, hand back; the Bot's other tab stays free. Local fixture pages and a mocked model only.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/feat-tab-control'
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

test('tab control: Take over prompt, Held bar on that tab only, Done hand back', async ({ page, env, theme, size: vp }) => {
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
  put({
    'tc-open': { match: 'tc open', steps: [step({ action: 'tab_new', url: one }), step({ action: 'tab_new', url: two }), step({ action: 'read_page' })] },
    'tc-drive': { match: 'tc drive', steps: [step({ action: 'read_page' }, 40_000)] },
  })
  await page.reload(); await page.locator('.rail').waitFor()
  const approve = setInterval(() => { void call('GET', '/api/approvals').then((l: { approvalId: string; actionHash: string }[]) => l.forEach((ap) => call('POST', `/api/approvals/${ap.approvalId}/resolve`, { resolution: 'allow-once', actionHash: ap.actionHash }).catch(() => {}))).catch(() => {}) }, 400)
  try {
    const status = async () => (await call('GET', '/api/agents')).find((b: { id: string }) => b.id === id).status as string
    const idle = async () => { for (let i = 0; i < 150; i++) { if ((await status()) === 'idle' && i > 3) return; await new Promise((r) => setTimeout(r, 400)) } throw new Error('the run did not finish') }
    const start = (text: string) => call('POST', '/api/sendPrompt', { agentId: id, messageId: crypto.randomUUID(), text })
    await page.locator(`.rail [data-id="${id}"]`).first().click()
    await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
    await page.keyboard.press(`${MOD}+i`)
    await start('tc open'); await idle()
    const tabs = page.locator('.bs-tab[data-kind="botweb"]')
    await expect(tabs).toHaveCount(2, { timeout: 20_000 })
    // The Bot's current tab is the second one (Hotels): it drives there.
    await tabs.nth(1).locator('.bs-body').click()
    await expect(page.locator('.bw-view')).toHaveCount(2)
    await start('tc drive')
    await expect(page.getByTestId('act-edge')).toBeVisible({ timeout: 30_000 })
    const stage = page.locator('.bt-stage')
    const sb = (await stage.boundingBox())!
    const prompt = page.getByTestId('take-over-prompt')

    // A click on the driven page asks first; Esc and Keep watching dismiss it.
    await expect(prompt).toHaveCount(0)
    await page.mouse.click(sb.x + 200, sb.y + 150)
    await expect(prompt).toBeVisible()
    await expect(prompt).toContainText('Bot 05 is driving.')
    await page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? '1600' : '900'}-take-over-prompt-${theme}.png` })
    await page.keyboard.press('Escape')
    await expect(prompt).toHaveCount(0)
    await page.mouse.click(sb.x + 200, sb.y + 150)
    await prompt.getByRole('button', { name: 'Keep watching' }).click()
    await expect(prompt).toHaveCount(0)
    await expect(page.getByTestId('held-bar')).toHaveCount(0)

    // Take over: this tab only is held. The Held bar offers Done, hand back.
    await page.mouse.click(sb.x + 200, sb.y + 150)
    await prompt.getByRole('button', { name: 'Take over' }).click()
    const bar = page.locator('[data-testid="held-bar"]:visible') // a tab you are not on stays mounted, hidden
    await expect(bar).toBeVisible({ timeout: 15_000 })
    await expect(bar).toContainText('Your turn. Bot 05 is waiting.')
    await expect(page.locator('.bw-view[inert]')).toHaveCount(1) // the other page stays view-only; this one takes your clicks
    await expect(page.getByTestId('act-edge')).toHaveCount(0)
    await page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? '1600' : '900'}-held-bar-${theme}.png` })

    // The Bot's other tab is not held: switching to it shows no Held bar.
    await tabs.nth(0).locator('.bs-body').click()
    await expect(bar).toHaveCount(0)
    await tabs.nth(1).locator('.bs-body').click()
    await expect(bar).toBeVisible()

    // Done, hand back releases it.
    await bar.getByRole('button', { name: 'Done, hand back' }).click()
    await expect(bar).toHaveCount(0, { timeout: 15_000 })
  } finally { clearInterval(approve); await call('POST', '/api/interrupt', { agentId: id }).catch(() => {}) }
})
