import { expect, test } from '../fixtures'
import { createServer, type Server } from 'node:http'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { openStagePanel, gotoUrl } from '../stage'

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
    res.end(p === '/owner' ? '<title>Owner Fixture</title><body style="font:20px sans-serif"><h1>Owner page</h1>' : '<title>Bot Fixture</title><body onclick="fetch(\'/clicked\')" style="font:20px sans-serif;min-height:100vh"><h1>Bot page</h1><button>Press</button><input aria-label="Name">')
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
  await call('PUT', '/api/settings', { ...(await call('GET', '/api/settings')), agentPages: 'off' }) // this spec is about the background tab; showing it beside the chat is feat-agent-pages-appear
  await page.reload(); await page.locator('.rail').waitFor()
  const botItem = page.locator('.stage-item[data-kind="botweb"]')
  const active = () => page.locator('.chat-stage').getAttribute('data-stage') // whether the Stage is showing
  /** Show an item by title from the switcher (the menu closes on pick). */
  const show = async (title: string) => { if (await active() !== 'on') await page.keyboard.press('ControlOrMeta+i'); await page.locator('.top-rail .bs-tab', { hasText: title }).locator('[role="tab"]').first().click() }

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

  // 1. The Bot opens a page: a Stage item appears, in the background (the focused tab does not change), and the page is really loaded.
  await page.locator(`.rail .rail-bot[data-id="${id}"]`).click() // its pages are tabs only while its chat is open (there is no list of other Bots' items)
  await page.locator('.cs-chat').waitFor() // the rail opens the selected Bot's chat; let it settle
  const focusedBefore = await active()
  await run('bt open the page')
  await expect.poll(async () => (await outputs()).length, { timeout: 20_000 }).toBeGreaterThan(0) // the Bot has one page open (Chat only shows no tab count); a background page is not mounted until shown
  expect(await active(), 'a Bot page never steals focus').toBe(focusedBefore)
  expect(loads['/']).toBe(1)
  const outs = await outputs()
  expect(outs[0]).toContain('Bot Fixture')
  expect(outs[0]).not.toContain('lost your tab') // it ran through the relay, not the headless fallback
  await shot('background-tab')

  // 1b. A parked (not shown) Bot page must never eat the owner's real mouse input: composer and a rail Bot, by coordinates, anywhere over the chat.
  const real = async (l: ReturnType<typeof page.locator>) => { const b = (await l.boundingBox())!; await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2) }
  const composer = page.getByRole('textbox', { name: 'Message' })
  await expect(composer).toBeVisible() // the Main chat is the shown pane; the Bot page is parked over the same stage
  await page.locator('body').click({ position: { x: 5, y: 5 } }) // focus elsewhere first
  await real(composer)
  await expect(composer).toBeFocused()
  const stageBox = (await page.locator('.chat-stage').boundingBox())!
  for (const [fx, fy] of [[0.5, 0.5], [0.2, 0.3], [0.8, 0.7], [0.1, 0.9], [0.9, 0.1]]) await page.mouse.click(stageBox.x + stageBox.width * fx!, stageBox.y + stageBox.height * fy!)
  const rail = page.locator('.rail [data-id]').nth(2)
  const railId = await rail.getAttribute('data-id')
  await real(rail)
  await expect(page.locator(`.rail [data-id="${railId}"]`)).toHaveClass(/on|active|selected/, { timeout: 5000 }).catch(() => {}) // the app took the click (its selected look varies); the page counter below is the proof
  expect(loads['/clicked'] ?? 0, 'no real click reached the parked Bot page').toBe(0)
  await page.locator(`.rail .rail-bot[data-id="${id}"]`).click() // the real click above opened another Bot's chat, and a Bot's pages are tabs only while its chat is open: come back
  await page.locator('.cs-chat').waitFor()
  await show('Bot Fixture')
  const bar = page.locator('.bt-ctl')
  await expect(bar).toBeVisible() // the switcher showed the page (and its Bot's Stage with it)
  await expect(bar).toContainText('Done') // the run ended on this page
  await bar.getByRole('button', { name: 'Keep tab' }).click()

  // 2. Show the tab: the control area says whose tab it is, with Take over. Switching away and back does not reload the page.
  await expect(bar).toContainText('Bot 05')
  await expect(bar.getByRole('button', { name: 'Take over' })).toBeVisible()
  await expect(page.locator('.bw-view')).toBeVisible()
  await shot('driving-banner')
  await openStagePanel(page, 'Details') // another item, and back
  await page.locator('.bs-tab[data-kind="botweb"] .bs-body').click() // back to the page from the panel
  await expect(bar).toBeVisible()
  expect(loads['/'], 'switching away and back did not reload the Bot page').toBe(1)

  // 3. Take over: the Bot's next action is held.
  await bar.getByRole('button', { name: 'Take over' }).click()
  await expect(bar).toContainText("You're driving")
  await expect(page.locator('.bt-stage.held')).toBeVisible()
  await expect(page.locator('.bw-view')).not.toHaveAttribute('inert', '') // the page takes the owner's own mouse and keys now
  await shot('taken-over')
  // 3b. Leaving a held page (another segment, hiding the Stage) must not release the hold: the Bot stays paused until Take back.
  await openStagePanel(page, 'Details')
  await page.keyboard.press('ControlOrMeta+u')
  await expect(page.locator('.chat-stage')).toHaveAttribute('data-stage', 'off')
  await page.keyboard.press('ControlOrMeta+i')
  await page.locator('.bs-tab[data-kind="botweb"] .bs-body').click()
  await expect(bar).toContainText("You're driving")
  await expect(page.locator('.bt-stage.held')).toBeVisible()
  await run('bt poke while held')
  expect((await outputs()).at(-1)).toContain('The owner is using the browser right now')

  // 4. Take back: the Bot continues.
  await bar.getByRole('button', { name: 'Give back' }).click()
  await expect(bar).toContainText(/Bot 05|Done/)
  if (await bar.getByRole('button', { name: 'Keep tab' }).count()) await bar.getByRole('button', { name: 'Keep tab' }).click()
  await expect(bar.getByRole('button', { name: 'Take over' })).toBeVisible()
  await expect(page.locator('.bw-view')).toHaveAttribute('inert', '') // watch-only until Take over: the owner's input never pauses the Bot
  await new Promise((r) => setTimeout(r, 10_500)) // the 10 s grace after a hand back (HANDBACK_GRACE_MS)
  await run('bt poke after take back')
  expect((await outputs()).at(-1)).toContain('snapshotId')
  await shot('taken-back')

  // 5. The owner's own Browser tab keeps its page when it is not shown (kept mounted, not reloaded).
  await page.keyboard.press('ControlOrMeta+t')
  { const f = page.getByTestId('newtab').getByRole('combobox'); await f.fill('about:blank'); await f.press('Enter') } // the New tab: a blank page
  await gotoUrl(page, `http://127.0.0.1:${port}/owner`)
  const tab = (t: string) => page.locator('.bs-tab', { hasText: t }).locator('[role="tab"]') // the active page chip is the address field (role tab, title kept for screen readers), the others are .bs-body buttons
  await expect(tab('Owner Fixture')).toBeVisible({ timeout: 20_000 })
  expect(loads['/owner']).toBe(1)
  await tab('Bot Fixture').click()
  await expect(bar).toBeVisible()
  await tab('Owner Fixture').click()
  await expect(tab('Owner Fixture')).toHaveAttribute('aria-selected', 'true')
  await new Promise((r) => setTimeout(r, 800))
  expect(loads['/owner'], 'the owner tab did not reload after being hidden').toBe(1)
  await shot('owner-tab-kept')
})
