import { expect, test } from '../fixtures'
import { createServer, type Server } from 'node:http'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import type { Page } from '@playwright/test'
import { dismissAddress, gotoUrl } from '../stage'

// The Bot tab states from Browser-Tabs-States: Needs you (amber dot, inline Allow/Deny bar), Done (check, Keep tab / Close), Unread (blue dot), steering from the
// Steps drawer, and handing your tab to a Bot by menu or by dragging it onto the rail. Fixture pages and a mocked model only. The draft bar's logic is unit-tested
// (browserStates.test.ts): no fixture produces a Gmail approval.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/qa-ux'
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
  { const f = page.getByPlaceholder(/^Search or type an address/); await f.fill('about:blank'); await f.press('Enter') } // the New tab: a blank page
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

test('a waiting draft is the only prompt: no needs-you pill, Take over and Stop live in the info popover', async ({ page, env, theme, size: vp }) => {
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
  await expect(page.getByRole('group', { name: 'Control' })).toHaveCount(0)
  await page.getByRole('button', { name: 'About this browser' }).click()
  const pop = page.getByRole('dialog', { name: 'About this browser' })
  await expect(pop.getByRole('button', { name: 'Take over' })).toBeVisible()
  await expect(pop.getByRole('button', { name: 'Stop Bot 10' })).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/followup-draft-${vp.width > 1000 ? '1440' : '900'}-${theme}.png` })
})

test('Switch panel side puts focus back in the composer', async ({ page }) => {
  await page.locator('.rail-bot').first().click()
  await page.keyboard.press(`${MOD}+n`)
  await page.locator('.palette input').fill('>switch panel')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeFocused()
})
