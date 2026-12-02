import http from 'node:http'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { expect, test } from '../fixtures'
import { gotoUrl, openBotChipMenu } from '../stage'

// The web tab's toolbar row is Chrome-like: back, forward, reload, the omnibox pill, then one agent button (Ask / driving). The New tab page draws the same pill.
// Local fixtures only; a search never leaves the machine (the webview's loadURL is stubbed to record the address).
const SHOTS = '/Users/natejly/Desktop/personal-agent/app/.claude/worktrees/qa-shots/omnibox-row'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
let srv: http.Server, base = ''
test.beforeAll(async () => {
  srv = http.createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end(req.url === '/two' ? '<title>Second page</title><p>two</p>' : '<title>Lisbon in 3 days</title><body style="margin:0;background:#9cf"><p>one</p>') })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`
})
test.afterAll(() => { srv.close() })
const call = (env: { url: string; token: string }, method: string, path: string, body?: unknown) =>
  fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }).then(async (r) => { if (!r.ok) throw new Error(`${method} ${path}: ${r.status}`); return r.json() })

let scriptBefore = ''
test.afterEach(async ({ env }) => { if (scriptBefore) writeFileSync(env.fakeScript, scriptBefore); scriptBefore = ''; await fetch(`${env.url}/api/approvals/deny-all`, { method: 'POST', headers: { authorization: `Bearer ${env.token}` } }).catch(() => {}) })
test('omnibox row: type a URL, type words, Esc, ⌘L, the agent menu and takeover, the New tab pill, the webview fills its slot', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(180_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = (n: string) => page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? 'large' : 'small'}-${n}-${theme}.png` })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  await page.keyboard.press(`${MOD}+t`)
  const ntp = page.getByTestId('newtab').getByTestId('omnibox')
  await expect(ntp).toBeVisible() // the New tab page draws the same pill
  await expect(ntp.getByRole('combobox')).toHaveAttribute('placeholder', /^Search \w+.* or type a URL$/)
  await shot('newtab')
  { const f = page.getByTestId('newtab').getByRole('combobox'); await f.fill('about:blank'); await f.press('Enter') }
  const item = page.locator('.stage-item[data-kind="web"]:not(.kept)')
  const omni = item.getByTestId('omnibox').getByRole('textbox')
  await expect(omni).toBeFocused() // a blank page asks where to go
  await gotoUrl(page, base + '/')
  await expect(page.locator('.bs-tab', { hasText: 'Lisbon' })).toBeVisible()
  const bar = item.getByTestId('omnibox')
  await expect(bar.locator('.ab-shown strong')).toContainText('127.0.0.1') // host emphasised, the rest dimmed
  await shot('page')

  // typing a URL navigates (one real fixture load), words become a search URL (recorded, never loaded)
  await omni.click()
  await expect(omni).toHaveValue(base + '/')
  await expect.poll(() => omni.evaluate((e: HTMLInputElement) => e.selectionStart === 0 && e.selectionEnd === e.value.length)).toBe(true) // selected all
  await omni.fill(`127.0.0.1:${new URL(base).port}/two`); await omni.press('Enter')
  await expect(page.locator('.bs-tab', { hasText: 'Second page' })).toBeVisible()
  await page.evaluate(() => { const w = document.querySelector('webview.web-view') as any; w.loadURL = (u: string) => { (window as any).__loaded = u; return Promise.resolve() } })
  await omni.click(); await omni.fill('lisbon trip ideas'); await omni.press('Enter')
  expect(await page.evaluate(() => (window as any).__loaded)).toMatch(/^https:\/\/[^/]+\/.*[?&]q=lisbon%20trip%20ideas$/)

  // Esc restores the page's address; ⌘L focuses and selects
  await omni.click(); await omni.fill('half typed')
  await page.keyboard.press('Escape')
  await expect(omni).not.toBeFocused()
  await expect(omni).toHaveValue(`${base}/two`)
  await page.keyboard.press(`${MOD}+l`)
  await expect(omni).toBeFocused() // (focus is in the app here, not the page guest: Playwright's keys do not reach the app from a focused guest)
  await expect.poll(() => omni.evaluate((e: HTMLInputElement) => e.selectionEnd! - e.selectionStart!)).toBeGreaterThan(5)
  await page.keyboard.press('Escape')

  // the webview fills its slot: the toolbar ends where the stage begins, the page covers the stage (±2px)
  const geo = async () => {
    const tb = (await item.locator('.wtb').boundingBox())!, st = (await item.locator('.web-stage').boundingBox())!, wv = (await item.locator('webview.web-view').boundingBox())!, it = (await item.boundingBox())!
    return { gap: st.y - (tb.y + tb.height), w: Math.abs(wv.width - st.width), h: Math.abs(wv.height - st.height), bottom: Math.abs(st.y + st.height - (it.y + it.height)) }
  }
  const g = await geo()
  expect(Math.abs(g.gap)).toBeLessThanOrEqual(3); expect(g.w).toBeLessThanOrEqual(2); expect(g.h).toBeLessThanOrEqual(2); expect(g.bottom).toBeLessThanOrEqual(2)

  // the agent button: its menu asks, hands over, or picks another Bot (a list, never text)
  const bots = (await call(env, 'GET', '/api/agents')) as { id: string; name: string; kind: string }[]
  const agent = item.locator('.wtb .wtb-agent')
  const mine = ((await page.getByTestId('chat-identity').first().getAttribute('aria-label')) ?? '').replace(/ — details$/, '').replace(/, \d+ Bots?$/, '') // the selected Bot: the chip always shows it (the toolbar's in Split and Chat only; in Full the top rail's carries Ask and Hand off)
  const target = bots.find((b) => b.name === mine)!
  await call(env, 'PUT', '/api/plugins/boathouse-browser/enabled', { enabled: true })
  const t0 = (await call(env, 'GET', '/api/agents')).find((b: { id: string }) => b.id === target.id)
  await call(env, 'PATCH', `/api/agents/${target.id}`, { plugins: [...new Set([...(t0.plugins ?? []), 'boathouse-browser'])] })
  const inToolbar = await agent.isVisible()
  if (inToolbar) { await expect(agent).not.toContainText('Ask'); await expect(agent).toHaveAccessibleName(`${mine}: hand off or ask about this page`) }
  await openBotChipMenu(page)
  await expect(page.getByRole('menuitem', { name: /^Ask .* about this page/ })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Choose another Bot' })).toHaveCount(0) // the chip is the selected Bot, never a picker
  await shot('agent-menu')
  await page.keyboard.press('Escape')
  await openBotChipMenu(page)
  await page.getByRole('menuitem', { name: new RegExp(`^Hand this tab to ${mine}`) }).click()
  const sheet = page.getByRole('dialog', { name: new RegExp(`^Hand this page to ${mine}\\?`) })
  // The grant ends with the Bot's turn, and the mock Bot's quick reply would end it before Take back: hold the turn with a scripted tool call.
  scriptBefore = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(scriptBefore), 'obrow-hold': { match: 'obrow hold', tool: 'calendar_list', input: {}, holdMs: 25_000 } }))
  await sheet.getByRole('textbox').fill('obrow hold')
  await sheet.getByRole('button', { name: 'Hand off' }).click()
  await expect(sheet).toHaveCount(0)
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press(`${MOD}+i`)
  const drive = item.locator('.wtb-drive')
  await expect(drive).toContainText(`${mine} is driving`) // the slot now shows the driving state
  await expect(agent).toHaveCount(0)
  await expect(item.locator('.web-view')).not.toHaveAttribute('inert', '') // shared: the owner can use it while the Bot drives
  await shot('driving')
  const g2 = await geo()
  expect(g2.w).toBeLessThanOrEqual(2); expect(g2.h).toBeLessThanOrEqual(2)
  await drive.getByRole('button', { name: 'Take back' }).click()
  await expect(drive).toHaveCount(0)
  await expect(agent).toHaveCount(1) // back (hidden in Full, where the rail's chip has it)
  await expect(item.locator('.web-view')).not.toHaveAttribute('inert', '')
})
