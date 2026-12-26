import { expect, test } from '../fixtures'
import { createServer, type Server } from 'node:http'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import type { Page } from '@playwright/test'
import { dismissAddress, gotoUrl } from '../stage'

// The Bot tab states from Browser-Tabs-States: Needs you (amber dot, inline Allow/Deny bar), Done (check, Keep tab / Close), Unread (blue dot), steering from the
// Steps drawer, and handing your tab to a Bot by menu or by dragging it onto the rail. Fixture pages and a mocked model only. The draft bar's logic is unit-tested
// (browserStates.test.ts): no fixture produces a Gmail approval.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/browser-tabs'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
let srv: Server, port = 0
test.beforeAll(async () => {
  srv = createServer((req, res) => {
    res.setHeader('content-type', 'text/html')
    res.end(`<!doctype html><title>Shop ${(req.url ?? '/').slice(1) || 'home'}</title><body style="margin:0;font:20px sans-serif"><h1 style="margin:24px">Lamp</h1><button style="margin:24px;padding:12px 24px;font-size:20px">Add to cart</button>`)
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })
let before = ''
test.beforeEach(async ({ env }) => { before = readFileSync(env.fakeScript, 'utf8') })
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

const api = (env: { url: string; token: string }) => async (m: string, p: string, body?: unknown) => {
  const r = await fetch(env.url + p, { method: m, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${m} ${p} ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
const step = (input: Record<string, unknown>, holdMs?: number) => ({ tool: 'boathouse_browser', input, ...(holdMs ? { holdMs } : {}) })
async function newPage(page: Page): Promise<void> {
  await page.keyboard.press(`${MOD}+t`)
  { const f = page.getByTestId('newtab').getByRole('combobox'); await f.fill('about:blank'); await f.press('Enter') } // the New tab: a blank page
  await dismissAddress(page)
}
async function botReady(call: ReturnType<typeof api>, name: string): Promise<string> {
  const id = (await call('GET', '/api/agents')).find((b: { name: string }) => b.name === name).id
  await call('PUT', '/api/plugins/boathouse-browser/enabled', { enabled: true })
  const a = (await call('GET', '/api/agents')).find((b: { id: string }) => b.id === id)
  await call('PATCH', `/api/agents/${id}`, { plugins: [...new Set([...(a.plugins ?? []), 'boathouse-browser'])] })
  await call('POST', `/api/boathouse-browser/${id}/stop`).catch(() => {})
  return id
}

test('Bot tab states: Unread and Done after a run, Needs you with Deny and Allow, and steering from Steps', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(300_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = (name: string) => page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? '1440' : '900'}-${name}-${theme}.png` })
  const call = api(env)
  const id = await botReady(call, 'Bot 08')
  const url = `http://127.0.0.1:${port}/`
  const put = (extra: Record<string, unknown>) => writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), ...extra }))
  put({ 'ts-open': { match: 'ts open', steps: [step({ action: 'tab_new', url }), step({ action: 'read_page' })] } })
  await page.reload(); await page.locator('.rail').waitFor()
  const approveAll = async () => { for (const ap of await call('GET', '/api/approvals')) await call('POST', `/api/approvals/${ap.approvalId}/resolve`, { resolution: 'allow-once', actionHash: ap.actionHash }).catch(() => {}) }
  const status = async () => (await call('GET', '/api/agents')).find((b: { id: string }) => b.id === id).status as string
  const settle = async (approve: boolean) => { for (let i = 0; i < 150; i++) { if (approve) await approveAll(); if ((await status()) === 'idle' && i > 3) return; await new Promise((r) => setTimeout(r, 400)) } throw new Error('the run did not finish') }
  const start = (text: string) => call('POST', '/api/sendPrompt', { agentId: id, messageId: crypto.randomUUID(), text })
  const outputs = async (): Promise<string[]> => ((await call('GET', `/api/agents/${id}/transcript`)).entries as { body: { kind: string; name?: string; output?: string } }[]).filter((e) => e.body.kind === 'tool_call' && e.body.name === 'boathouse_browser').map((e) => e.body.output ?? '')

  await page.locator(`.rail [data-id="${id}"]`).first().click()
  await page.keyboard.press(`${MOD}+i`)
  await newPage(page) // your own page is in front while the Bot works
  const mine = page.locator('.bs-tab[data-kind="web"] .bs-body').first()
  const botTab = page.locator('.bs-tab[data-kind="botweb"]')
  const ctl = page.locator('.bt-ctl')

  // Unread and Done: the run ends in a tab you are not looking at.
  await start('ts open'); await settle(true)
  await expect(botTab).toHaveCount(1, { timeout: 20_000 })
  await expect(botTab).toHaveAttribute('data-unread', 'true')
  await expect(botTab).toHaveAttribute('data-done', 'true')
  await expect(botTab.locator('.bs-ud')).toBeVisible()
  await expect(botTab.locator('.bs-dot.done')).toBeVisible()
  await shot('unread')
  await botTab.locator('.bs-body').click()
  await expect(botTab).not.toHaveAttribute('data-unread', 'true') // opening clears the dot
  await expect(ctl).toContainText('Done')
  await expect(ctl.getByRole('button', { name: 'Keep tab' })).toBeVisible()
  await shot('done')
  await ctl.getByRole('button', { name: 'Keep tab' }).click()
  await expect(ctl).not.toContainText('Done')
  await expect(botTab).not.toHaveAttribute('data-done', 'true')

  // Needs you: a click on a page that is not on your allowed list asks first.
  const ref = /\[(\w+)\] button "Add to cart"/.exec((await outputs()).at(-1) ?? '')?.[1]
  expect(ref).toBeTruthy()
  put({ 'ts-ask': { match: 'ts ask', steps: [step({ action: 'read_page' }), step({ action: 'click', ref, snapshotId: '$snapshotId' })] } })
  await start('ts ask')
  const bar = page.getByRole('group', { name: 'Bot 08 needs you' })
  await expect(bar).toBeVisible({ timeout: 30_000 })
  await expect(bar).toContainText(/Bot 08 wants to click "Add to cart" on 127\.0\.0\.1/)
  await expect(botTab).toHaveAttribute('data-needs', 'true')
  await expect(botTab.locator('.bs-dot.needs')).toBeVisible()
  await expect(botTab.locator('.bs-under.needs')).toBeVisible()
  await expect(ctl).toContainText('Needs you')
  await shot('needs-you')
  await bar.getByRole('button', { name: 'Deny' }).click()
  await expect(bar).toHaveCount(0, { timeout: 15_000 })
  expect(await call('GET', '/api/approvals')).toHaveLength(0)
  await settle(false)
  await start('ts ask')
  await expect(bar).toBeVisible({ timeout: 30_000 })
  await bar.getByRole('button', { name: 'Allow' }).click() // the same approval the chat card shows
  await expect(bar).toHaveCount(0, { timeout: 15_000 })
  await settle(false)
  expect((await outputs()).at(-1)).toContain('Click "Add to cart"') // the result names the control, not its ref (653e4972)

  // Steering: Tell <Bot> sends into its chat while the run goes on.
  put({ 'ts-slow': { match: 'ts slow', steps: [step({ action: 'read_page' }), step({ action: 'read_page' }, 20_000)] } })
  await start('ts slow')
  await expect(ctl).toContainText('Bot 08 is driving', { timeout: 20_000 })
  await ctl.locator('xpath=following-sibling::button[contains(., "Steps")]').click()
  const tell = page.getByRole('textbox', { name: 'Tell Bot 08' })
  await tell.fill('stay on the lamp page')
  await tell.press('Enter')
  await expect.poll(async () => JSON.stringify((await call('GET', `/api/agents/${id}/transcript`)).entries).includes('stay on the lamp page'), { timeout: 15_000 }).toBe(true)
  expect(await status(), 'steering does not stop the run').not.toBe('idle')
  await expect(ctl.getByRole('button', { name: 'Stop Bot 08' })).toBeVisible()
  await shot('steer')
  await call('POST', '/api/interrupt', { agentId: id })
  await call('POST', `/api/boathouse-browser/${id}/stop`).catch(() => {})
  void mine
})

test('Hand to a Bot: right-click a tab, or drag it onto a Bot in the rail; both open the hand-off sheet', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(180_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = (name: string) => page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? '1440' : '900'}-${name}-${theme}.png` })
  const call = api(env)
  const bots = (await call('GET', '/api/agents')) as { id: string; name: string }[]
  const target = bots.find((b) => b.name === 'Bot 09')!
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  await page.keyboard.press(`${MOD}+i`)
  await newPage(page)
  await gotoUrl(page, `http://127.0.0.1:${port}/`)
  const tab = page.locator('.bs-tab[data-kind="web"]').filter({ hasText: 'Shop' })
  await expect(tab).toBeVisible()

  // The tab menu: Hand to…, then the Bot.
  await tab.click({ button: 'right' })
  const menu = page.getByRole('menu', { name: 'Tab menu' })
  await expect(menu).toBeVisible()
  await menu.getByRole('menuitem', { name: 'Hand to…' }).click()
  const hand = page.getByRole('menu', { name: 'Hand to' })
  await expect(hand).toBeVisible()
  await shot('hand-menu')
  await hand.getByRole('menuitem', { name: 'Bot 09' }).click()
  const sheet = page.getByRole('dialog', { name: /^Hand this page to Bot 09\?/ })
  await expect(sheet).toBeVisible() // never a silent hand-off
  await expect(sheet.getByLabel('Hand to')).toHaveValue(target.id)
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)

  // Drag the tab onto the Bot in the rail: dropping opens the sheet with that Bot picked.
  const rail = page.locator(`.rail [data-id="${target.id}"]`).first()
  await rail.scrollIntoViewIfNeeded().catch(() => {})
  await tab.dragTo(rail)
  const dropped = page.getByRole('dialog', { name: /^Hand this page to Bot 09\?/ })
  await expect(dropped).toBeVisible() // never a silent hand-off
  await expect(dropped.getByLabel('Hand to')).toHaveValue(target.id)
  await shot('hand-drag')
  await page.keyboard.press('Escape')
})

test('Draft to send: a drafted message already in the approval shows with Edit and Send; Send resolves the same approval with the edited text', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(240_000)
  mkdirSync(SHOTS, { recursive: true })
  const call = api(env)
  const id = await botReady(call, 'Bot 10')
  const url = `http://127.0.0.1:${port}/`
  writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), 'td-open': { match: 'td open', steps: [step({ action: 'tab_new', url }), step({ action: 'read_page' })] } }))
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator(`.rail [data-id="${id}"]`).first().click()
  await page.keyboard.press(`${MOD}+i`)
  await call('POST', '/api/sendPrompt', { agentId: id, messageId: crypto.randomUUID(), text: 'td open' })
  for (let i = 0; i < 100; i++) {
    for (const ap of await call('GET', '/api/approvals')) await call('POST', `/api/approvals/${ap.approvalId}/resolve`, { resolution: 'allow-once', actionHash: ap.actionHash }).catch(() => {})
    if (i > 3 && (await call('GET', '/api/agents')).find((b: { id: string }) => b.id === id).status === 'idle') break
    await new Promise((r) => setTimeout(r, 400))
  }
  const botTab = page.locator('.bs-tab[data-kind="botweb"]')
  await expect(botTab).toHaveCount(1, { timeout: 20_000 })
  await botTab.locator('.bs-body').click()
  // No fixture raises a Gmail approval, so the two reads the bar makes are answered here with one: the pending list, and its transcript entry (the approval's own review data).
  const approvalId = 'draft-1'
  // (Playwright cannot route Electron's requests, so the window's own fetch is wrapped.)
  await page.evaluate(([agent, aid]) => {
    const w = window as unknown as { fetch: typeof fetch; __draft: { pending: boolean; resolved: unknown } }
    const real = w.fetch.bind(w)
    w.__draft = { pending: true, resolved: null }
    const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { 'content-type': 'application/json' } })
    w.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const u = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const m = (init?.method ?? 'GET').toUpperCase()
      const d = w.__draft
      if (d.pending && m === 'GET' && /\/api\/approvals$/.test(u)) return json([{ approvalId: aid, agentId: agent, botId: agent, toolName: 'gmail_send', surface: 'outbound', title: 'Send an email', summary: 'Email to sam@example.com', createdAt: Date.now(), href: '', inline: true, actionHash: 'h1' }])
      if (d.pending && m === 'GET' && u.includes(`/api/agents/${agent}/transcript`) && u.includes('limit=40')) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 'e1', agentId: agent, sessionId: 's', ts: Date.now(), body: { kind: 'approval', approvalId: aid, status: 'pending', toolName: 'gmail_send', surface: 'outbound', title: 'Send an email', actionHash: 'h1', review: { type: 'google.compose', data: { to: ['sam@example.com'], subject: 'Lisbon trip', body: 'Hi Sam, here are the dates for the Lisbon trip.' } } } }] })
      if (u.includes(`/api/approvals/${aid}/resolve`)) { d.resolved = JSON.parse(String(init?.body ?? '{}')); d.pending = false; return json({ ok: true }) }
      return real(input, init)
    }
  }, [id, approvalId])
  const resolved = () => page.evaluate(() => (window as unknown as { __draft: { resolved: { resolution?: string; edits?: { body?: string } } | null } }).__draft.resolved)
  const bar = page.getByRole('group', { name: 'Bot 10 needs you' })
  await expect(bar).toBeVisible({ timeout: 20_000 })
  await expect(bar).toContainText('Bot 10 drafted a message to sam@example.com')
  await expect(bar).toContainText('Lisbon trip')
  await expect(bar.getByRole('button', { name: 'Edit' })).toBeVisible(); await expect(bar.getByRole('button', { name: 'Send' })).toBeVisible()
  await expect(bar.getByRole('button', { name: 'Deny' })).toHaveCount(0)
  await page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? '1440' : '900'}-draft-${theme}.png` })
  await bar.getByRole('button', { name: 'Edit' }).click()
  await bar.getByRole('textbox', { name: 'Edit the draft' }).fill('Hi Sam, the dates moved to May.')
  await bar.getByRole('button', { name: 'Send' }).click()
  await expect.poll(async () => (await resolved())?.resolution).toBe('allow-once')
  expect((await resolved())!.edits).toEqual({ body: 'Hi Sam, the dates moved to May.' })
  await expect(bar).toHaveCount(0, { timeout: 15_000 })
  await call('POST', `/api/boathouse-browser/${id}/stop`).catch(() => {})
})
