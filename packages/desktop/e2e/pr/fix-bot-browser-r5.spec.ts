import { expect, test, SHOWN_CHAT } from '../fixtures'
import { createServer, type Server } from 'node:http'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { openSettingsPage } from '../settingsNav'

// r5-deep findings on the Bot's browser: pages survive leaving the Bot (#1), approvals show the whole address and offer the host (#4),
// the 6-page cap is announced (#5), and the take-over, point-mode and tab-strip rough edges (P3).
const SHOTS = '/private/tmp/claude-501/-Users-natejly-Desktop-personal-agent-app/67520788-5d3d-433c-9154-4751f76db0ac/scratchpad/browser-r5-fix-shots'
let srv: Server, port = 0
const loads: Record<string, number> = {}
test.beforeAll(async () => {
  srv = createServer((req, res) => {
    const p = (req.url ?? '/').split('?')[0]!
    loads[p] = (loads[p] ?? 0) + 1
    res.setHeader('content-type', 'text/html')
    res.end(`<title>Page ${p}</title><body style="font:20px sans-serif;min-height:100vh"><h1>Page ${p}</h1><input aria-label="Name" id="n">`)
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })
let before = ''
test.beforeEach(async ({ env }) => { before = readFileSync(env.fakeScript, 'utf8') })
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

const step = (input: Record<string, unknown>) => ({ tool: 'boathouse_browser', input })

async function setup(env: { url: string; token: string; fakeScript: string }, script: Record<string, unknown>) {
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const call = async (m: string, p: string, body?: unknown) => { const r = await fetch(env.url + p, { method: m, headers: auth, body: body === undefined ? undefined : JSON.stringify(body) }); if (!r.ok) throw new Error(`${m} ${p} ${r.status} ${await r.text()}`); return r.json() as Promise<any> }
  const bots = await call('GET', '/api/agents')
  const id = bots.find((b: { name: string }) => b.name === 'Bot 05').id as string
  const other = bots.find((b: { name: string }) => b.name === 'Bot 01').id as string
  await call('PUT', '/api/plugins/boathouse-browser/enabled', { enabled: true })
  const a = bots.find((b: { id: string }) => b.id === id)
  await call('PATCH', `/api/agents/${id}`, { plugins: [...new Set([...(a.plugins ?? []), 'boathouse-browser'])] })
  writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(readFileSync(env.fakeScript, 'utf8')), ...script }))
  /** Sends a prompt and waits for the run to end. `approve`: resolve the asks as `allow-once`; false leaves them waiting. */
  const run = async (text: string, approve = true) => {
    await call('POST', '/api/sendPrompt', { agentId: id, messageId: crypto.randomUUID(), text })
    const t0 = Date.now()
    for (;;) {
      if (approve) for (const ap of await call('GET', '/api/approvals')) await call('POST', `/api/approvals/${ap.approvalId}/resolve`, { resolution: 'allow-once', actionHash: ap.actionHash }).catch(() => {})
      const st = (await call('GET', '/api/agents')).find((b: { id: string }) => b.id === id).status
      if (st === 'idle' && Date.now() - t0 > 1500) break
      if (!approve && Date.now() - t0 > 4000) break
      if (Date.now() - t0 > 90_000) throw new Error('the run did not finish')
      await new Promise((r) => setTimeout(r, 400))
    }
  }
  const outputs = async (): Promise<string[]> => ((await call('GET', `/api/agents/${id}/transcript`)).entries as { body: { kind: string; name?: string; output?: string } }[]).filter((e) => e.body.kind === 'tool_call' && e.body.name === 'boathouse_browser').map((e) => e.body.output ?? '')
  return { id, other, call, run, outputs }
}

test('#1 a Bot page keeps its address and state across Settings, Bot switch, Stage layout and Stage close', async ({ page, env, theme }) => {
  test.setTimeout(240_000)
  mkdirSync(SHOTS, { recursive: true })
  const { id, other, run } = await setup(env, { 'r5-open': { match: 'r5 open pages', steps: [step({ action: 'tab_new', url: `http://127.0.0.1:${port}/one` }), step({ action: 'navigate', url: `http://127.0.0.1:${port}/two` })] } })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator(`.rail .rail-bot[data-id="${id}"]`).click()
  await page.locator('.cs-chat').waitFor()
  await run('r5 open pages')
  const view = page.locator('.bw-view')
  const at = () => view.evaluate((el) => (el as unknown as { getURL(): string }).getURL())
  await expect.poll(at, { timeout: 20_000 }).toContain('/two')
  // Type into the page: a reload would lose it.
  await view.evaluate((el) => (el as unknown as { executeJavaScript(s: string): Promise<unknown> }).executeJavaScript("document.getElementById('n').value='kept'"))
  const loadsBefore = loads['/two']
  const check = async (what: string) => {
    await expect.poll(at, { message: `${what}: the page is still on /two`, timeout: 10_000 }).toContain('/two')
    expect(await view.evaluate((el) => (el as unknown as { executeJavaScript(s: string): Promise<string> }).executeJavaScript("document.getElementById('n').value")), `${what}: typed text survives (no reload)`).toBe('kept')
    expect(loads['/two'], `${what}: no second load`).toBe(loadsBefore)
  }
  const back = async () => { await page.locator(`.rail .rail-bot[data-id="${id}"]`).click(); await page.locator('.cs-chat').waitFor() }
  // Settings round trip.
  await openSettingsPage(page, 'general'); await page.waitForTimeout(800); await back(); await check('after Settings')
  // Another Bot and back.
  await page.locator(`.rail .rail-bot[data-id="${other}"]`).click(); await page.waitForTimeout(800); await back(); await check('after switching Bots')
  // Stage layout: show, hide, show again (the page stays mounted) and a panel beside it.
  await page.keyboard.press('ControlOrMeta+i'); await page.waitForTimeout(500); await page.keyboard.press('ControlOrMeta+i'); await page.waitForTimeout(500); await check('after closing and reopening the Stage')
  await page.screenshot({ path: `${SHOTS}/after-1-return-${theme}.png` })
})

test('#4 the approval card cuts an address in the middle and keeps the whole one in its tooltip; #5 the cap says what it closed', async ({ page, env, theme }) => {
  test.setTimeout(300_000)
  mkdirSync(SHOTS, { recursive: true })
  const long = `http://127.0.0.1:${port}/orders/2026/11/a-rather-long-segment/that/keeps/going/on/page-end`
  const steps = Array.from({ length: 8 }, (_, i) => step({ action: 'tab_new', url: `http://127.0.0.1:${port}/p${i + 1}` }))
  const { id, call, run, outputs } = await setup(env, {
    'r5-long': { match: 'r5 long address', steps: [step({ action: 'tab_new', url: long })] },
    'r5-many': { match: 'r5 many pages', steps },
  })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator(`.rail .rail-bot[data-id="${id}"]`).click()
  await page.locator('.cs-chat').waitFor()
  // #4: the card waits; its one line is cut in the middle, the title holds the full address, and the host is not repeated.
  await run('r5 long address', false)
  const one = page.locator(`${SHOWN_CHAT} .approval .approval-one`).last()
  await expect(one).toBeVisible({ timeout: 20_000 })
  expect(await one.textContent()).toContain('…')
  expect(await one.textContent()).toContain('page-end')
  expect(await one.getAttribute('title')).toContain(long)
  await page.screenshot({ path: `${SHOTS}/after-4-approval-${theme}.png` })
  // No chat-wide "Allow host" here: after outside content the gate offers no standing allow, so a tainted turn asks per tab.
  await expect(page.getByRole('button', { name: /for this chat/i })).toHaveCount(0)
  for (const ap of await call('GET', '/api/approvals')) await call('POST', `/api/approvals/${ap.approvalId}/resolve`, { resolution: 'allow-once', actionHash: ap.actionHash }).catch(() => {})
  await expect.poll(async () => (await call('GET', '/api/agents')).find((b: { id: string }) => b.id === id).status, { timeout: 60_000 }).toBe('idle')
  await expect(page.locator(`${SHOWN_CHAT} .approval.pending`)).toHaveCount(0) // answered: the card leaves the chat
  // #5: eight pages against a cap of six: two are closed, and both the owner and the Bot are told.
  await run('r5 many pages')
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await expect(page.locator('.top-rail .bs-tab[data-kind="botweb"]')).toHaveCount(6, { timeout: 30_000 }) // Chat only shows no tab count
  await expect(page.locator('[data-sileo-toast]', { hasText: /closed the oldest/ }).first()).toBeVisible({ timeout: 20_000 }) // a toast now, not a chat row
  expect((await outputs()).join('\n')).toMatch(/Closed tab t\d+.*to stay within 6 tabs\. Open it again with navigate/)
  await page.screenshot({ path: `${SHOTS}/after-5-cap-${theme}.png` })
})

test('P3 one hand-back control while you hold a page; point mode keeps its label on screen', async ({ page, env, theme }) => {
  test.setTimeout(240_000)
  mkdirSync(SHOTS, { recursive: true })
  const { id, run } = await setup(env, { 'r5-hold': { match: 'r5 hold page', steps: [step({ action: 'tab_new', url: `http://127.0.0.1:${port}/hold` })] } })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator(`.rail .rail-bot[data-id="${id}"]`).click()
  await page.locator('.cs-chat').waitFor()
  await run('r5 hold page')
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await expect(page.locator('.top-rail .bs-tab[data-kind="botweb"]')).toHaveCount(1, { timeout: 20_000 })
  await page.locator('.top-rail .bs-tab[data-kind="botweb"] .bs-body').first().click()
  const ctl = page.locator('.bt-ctl:visible')
  if (await ctl.getByRole('button', { name: 'Keep tab' }).count()) await ctl.getByRole('button', { name: 'Keep tab' }).click() // the run ended on this page
  await ctl.getByRole('button', { name: 'Take over' }).click()
  await expect(ctl).toContainText('You have control')
  const bar = page.locator('[data-testid="held-bar"]:visible')
  await expect(bar).toBeVisible()
  await expect(bar.getByRole('button'), 'the banner only says it; Give back lives in the toolbar').toHaveCount(0)
  await expect(page.getByRole('button', { name: /hand back/i })).toHaveCount(0)
  await expect(bar).not.toContainText('is waiting') // the Bot is idle
  await page.screenshot({ path: `${SHOTS}/after-p3-takeover-${theme}.png` })
  // Point mode over a sparse page: the label sits inside the box, in the layer.
  await page.getByRole('button', { name: 'Point at an element' }).click()
  const layer = page.locator('.bw-pick')
  await expect(layer).toBeVisible()
  const lb = (await layer.boundingBox())!
  await page.mouse.move(lb.x + lb.width / 2, lb.y + lb.height - 40)
  const tag = page.locator('.pick-tag')
  await expect(tag).toBeVisible({ timeout: 10_000 })
  const tb = (await tag.boundingBox())!
  expect(tb.y + tb.height, 'the label is not cut off at the bottom edge').toBeLessThanOrEqual(lb.y + lb.height)
  expect(tb.y).toBeGreaterThanOrEqual(lb.y)
  await page.screenshot({ path: `${SHOTS}/after-p3-point-${theme}.png` })
  await page.keyboard.press('Escape')
})
