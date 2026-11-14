import { expect, test } from '../fixtures'
import { createServer, type Server } from 'node:http'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'

// The Bot's browser as a real Boathouse tab (relay -> Electron webview in the Bot's own session). Local fixture pages only: never the internet,
// never the owner's Chrome. Take over holds the Bot (its next action answers HELD), Take back releases it, and switching tabs never reloads a page.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/bot-browser-tabs'
let srv: Server, port = 0
const loads: Record<string, number> = {}
test.beforeAll(async () => {
  srv = createServer((req, res) => {
    const p = (req.url ?? '/').split('?')[0]!
    loads[p] = (loads[p] ?? 0) + 1
    res.setHeader('content-type', 'text/html')
    res.end(p === '/owner' ? '<title>Owner Fixture</title><body style="font:20px sans-serif"><h1>Owner page</h1>' : '<title>Bot Fixture</title><body style="font:20px sans-serif"><h1>Bot page</h1><button>Press</button><input aria-label="Name">')
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })
let before = ''
test.beforeEach(async ({ env }) => { before = readFileSync(env.fakeScript, 'utf8') })
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

test('Bot tab: tab_new opens a background tab with the page; Take over holds the Bot; Take back releases it; switching never reloads', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(240_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = (name: string) => page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? 'large' : 'small'}-${name}-${theme}.png` })
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const call = async (m: string, p: string, body?: unknown) => { const r = await fetch(env.url + p, { method: m, headers: auth, body: body === undefined ? undefined : JSON.stringify(body) }); if (!r.ok) throw new Error(`${m} ${p} ${r.status} ${await r.text()}`); return r.json() as Promise<any> }
  const id = (await call('GET', '/api/agents')).find((b: { name: string }) => b.name === 'Bot 05').id
  await call('PUT', '/api/plugins/boathouse-browser/enabled', { enabled: true })
  const a = (await call('GET', '/api/agents')).find((b: { id: string }) => b.id === id)
  await call('PATCH', `/api/agents/${id}`, { plugins: [...new Set([...(a.plugins ?? []), 'boathouse-browser'])] })
  const url = `http://127.0.0.1:${port}/`
  const step = (input: Record<string, unknown>) => ({ tool: 'boathouse_browser', input })
  const script = JSON.parse(readFileSync(env.fakeScript, 'utf8'))
  writeFileSync(env.fakeScript, JSON.stringify({
    ...script,
    'bt-open': { match: 'bt open the page', steps: [step({ action: 'tab_new', url })] },
    'bt-held': { match: 'bt poke while held', steps: [step({ action: 'read_page' })] },
    'bt-free': { match: 'bt poke after take back', steps: [step({ action: 'read_page' })] },
  }))
  await page.reload(); await page.locator('.rail').waitFor()
  const tabs = page.locator('.wb-tab')
  const active = () => page.locator('.wb-tab.on').innerText().catch(() => '')

  /** Sends a prompt, approves what the Bot asks (a loopback address is never pre-trusted), and waits for the run to end. */
  const run = async (text: string) => {
    await call('POST', '/api/sendPrompt', { agentId: id, messageId: crypto.randomUUID(), text })
    const t0 = Date.now()
    for (;;) {
      for (const ap of await call('GET', '/api/approvals')) await call('POST', `/api/approvals/${ap.approvalId}/resolve`, { resolution: 'allow-once', actionHash: ap.actionHash }).catch(() => {})
      const st = (await call('GET', '/api/agents')).find((b: { id: string }) => b.id === id).status
      if (st === 'idle' && Date.now() - t0 > 1500) break
      if (Date.now() - t0 > 60_000) throw new Error('the run did not finish')
      await new Promise((r) => setTimeout(r, 400))
    }
  }
  const outputs = async (): Promise<string[]> => ((await call('GET', `/api/agents/${id}/transcript`)).entries as { body: { kind: string; name?: string; output?: string } }[]).filter((e) => e.body.kind === 'tool_call' && e.body.name === 'boathouse_browser').map((e) => e.body.output ?? '')

  // 1. The Bot opens a page: a tab appears in the strip, in the background (the focused tab does not change), and the page is really loaded.
  const focusedBefore = await active()
  await run('bt open the page')
  await expect(tabs.filter({ hasText: 'Bot Fixture' })).toHaveCount(1, { timeout: 20_000 })
  expect(await active(), 'a Bot tab never steals focus').toBe(focusedBefore)
  expect(loads['/']).toBe(1)
  const outs = await outputs()
  expect(outs[0]).toContain('Bot Fixture')
  expect(outs[0]).not.toContain('lost your tab') // it ran through the relay, not the headless fallback
  await shot('background-tab')

  // 2. Show the tab: the driving banner and Take over. Switching away and back does not reload the page.
  await tabs.filter({ hasText: 'Bot Fixture' }).click()
  const bar = page.locator('.bw-bar')
  await expect(bar).toContainText('is driving this tab')
  await expect(page.locator('.bw-view')).toBeVisible()
  await shot('driving-banner')
  await tabs.first().click() // another tab (or the first one) and back
  await tabs.filter({ hasText: 'Bot Fixture' }).click()
  await expect(bar).toBeVisible()
  expect(loads['/'], 'switching away and back did not reload the Bot page').toBe(1)

  // 3. Take over: the Bot's next action is held.
  await page.getByRole('button', { name: 'Take over' }).click()
  await expect(bar).toContainText('You are driving')
  await expect(page.locator('.bw')).toHaveAttribute('data-held', '')
  await expect(page.locator('.bw-view')).not.toHaveAttribute('inert', '') // the page takes the owner's own mouse and keys now
  await shot('taken-over')
  await run('bt poke while held')
  expect((await outputs()).at(-1)).toContain('The owner is using the browser right now')

  // 4. Take back: the Bot continues.
  await page.getByRole('button', { name: 'Take back' }).click()
  await expect(bar).toContainText('is driving this tab')
  await expect(page.locator('.bw-view')).toHaveAttribute('inert', '')
  await new Promise((r) => setTimeout(r, 10_500)) // the 10 s grace after a hand back (HANDBACK_GRACE_MS)
  await run('bt poke after take back')
  expect((await outputs()).at(-1)).toContain('snapshotId')
  await shot('taken-back')

  // 5. The owner's own Browser tab keeps its page when it is not shown (kept mounted, not reloaded).
  await page.keyboard.press('Meta+t')
  await page.getByRole('option', { name: /^Browser/ }).first().click()
  const addr = page.getByLabel('Address')
  await addr.fill(`http://127.0.0.1:${port}/owner`)
  await addr.press('Enter')
  await expect(page.locator('.wb-tab.on')).toContainText('Owner Fixture', { timeout: 20_000 })
  expect(loads['/owner']).toBe(1)
  await tabs.filter({ hasText: 'Bot Fixture' }).click()
  await expect(bar).toBeVisible()
  await tabs.filter({ hasText: 'Owner Fixture' }).click()
  await expect(page.locator('.wb-tab.on')).toContainText('Owner Fixture')
  await new Promise((r) => setTimeout(r, 800))
  expect(loads['/owner'], 'the owner tab did not reload after being hidden').toBe(1)
  await shot('owner-tab-kept')
})
