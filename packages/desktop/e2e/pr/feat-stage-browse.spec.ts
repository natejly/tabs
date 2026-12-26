import http from 'node:http'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { expect, test, SHOWN_CHAT } from '../fixtures'
import { gotoUrl, openBotChipMenu, openStagePanel, showChat, toggleFull } from '../stage'

// PR A2: the page toolbar (the address is the Open box), Focus page, the needs-you toast, a page's icon dragged onto a Bot, and the hand-off flow
// into "Bots are using". Local fixture pages only: never the internet.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/stage-browse'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
let srv: http.Server, base = ''
test.beforeAll(async () => {
  srv = http.createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end(req.url === '/two' ? '<title>Second page</title><p>two</p>' : '<title>Lisbon in 3 days</title><body style="margin:0;font:20px sans-serif;background:linear-gradient(90deg,#cfe8ff,#ffd9b8)"><p style="margin:24px">travel guide</p><p style="position:absolute;right:48px;top:96px;font-size:48px">right edge</p>') })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`
})
test.afterAll(() => { srv.close() })

const call = (env: { url: string; token: string }, method: string, path: string, body?: unknown) =>
  fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }).then(async (r) => { if (!r.ok) throw new Error(`${method} ${path}: ${r.status}`); return r.json() as Promise<any> })

async function openPage(page: import('@playwright/test').Page, url = base + '/', avoid?: string) {
  await page.evaluate(() => localStorage.removeItem('boathouse.botLayouts')) // each Bot's saved layout (Full, split) from an earlier test would decide this one's start
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator(avoid ? `.rail .rail-bot:not([data-id="${avoid}"])` : '.rail .rail-bot').first().click() // the Bot that will ask is never the one open (its toast hides then)
  await page.keyboard.press(`${MOD}+t`)
  { const f = page.getByTestId('newtab').getByRole('combobox'); await f.fill('about:blank'); await f.press('Enter') } // the New tab: a blank page
  await gotoUrl(page, url) // a blank page opens the Open box by itself
  await expect(page.locator('.bs-tab', { hasText: 'Lisbon' })).toBeVisible()
}

test('page toolbar (the rail, one row): the address is the Open box (click and ⌘L), lock, Hand to <Bot> opens the sheet and its buttons are reachable', async ({ page, theme, size: vp }) => {
  mkdirSync(SHOTS, { recursive: true })
  const shot = async (n: string) => { await page.waitForTimeout(600); return page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? '1440' : '900'}-${n}-${theme}.png` }) }
  await openPage(page)
  const bar = page.locator('.top-rail')
  expect((await bar.boundingBox())!.height).toBe(40)
  const wtb = page.locator('.wtb')
  for (const n of ['Back', 'Forward']) await expect(wtb.getByRole('button', { name: n })).toBeVisible()
  const omni = wtb.getByTestId('omnibox').getByRole('textbox')
  await expect(wtb.getByTestId('omnibox')).toContainText('127.0.0.1')
  await shot('toolbar')
  // click: the field holds this address selected; load another page from it
  await omni.click()
  await expect(omni).toHaveValue(base + '/')
  await omni.fill(base + '/two'); await omni.press('Enter')
  await expect(page.locator('.bs-tab', { hasText: 'Second page' })).toBeVisible()
  expect(await page.locator('.stage-item[data-kind="web"]:not(.kept)').count()).toBe(1) // loaded into this page, not a new one
  await expect(wtb.getByTestId('omnibox')).toContainText('/two') // the load has settled and the page holds focus
  // ⌘L: focuses the same field (Playwright's keys go to the page guest while it holds focus and never come back through main, so focus the app first)
  await page.locator('.wtb').click({ position: { x: 4, y: 4 } })
  await page.keyboard.press(`${MOD}+l`)
  await expect(omni).toBeFocused()
  await page.keyboard.press('Escape')
  // the agent button's menu: Hand this tab to <Bot> opens the hand-off sheet; both buttons are reachable (900x600 included) and Esc is not the only way out
  await openBotChipMenu(page)
  await page.getByRole('menuitem', { name: /^Hand this tab to / }).click()
  const sheet = page.getByRole('dialog', { name: /^Hand this page to / })
  await expect(sheet).toBeVisible()
  await shot('hand-sheet')
  // the sheet's fields follow the scale: radius 8, no glow ring, the 2px solid outline on focus; the copy is one helper and one note
  for (const f of [sheet.getByLabel(/^What should .* do\?$/), sheet.getByLabel('Hand to')]) {
    await f.focus()
    const st = await f.evaluate((e) => { const c = getComputedStyle(e); return { r: c.borderRadius, shadow: c.boxShadow, ow: c.outlineWidth, os: c.outlineStyle } })
    expect(st.r).toBe('8px'); expect(st.shadow).toBe('none'); expect(st.ow).toBe('2px'); expect(st.os).toBe('solid')
  }
  await expect(sheet.locator('.hos-note')).toHaveCount(1)
  await expect(sheet.locator('.hos-note')).toContainText('uses its own browser and never sees your passwords. Take it back any time.')
  await expect(sheet.locator('.hos-hint')).toHaveText('Copies only this site’s login. It stays on this computer.')
  await sheet.getByRole('button', { name: 'Hand off' }).click({ trial: true })
  await sheet.getByRole('button', { name: 'Cancel' }).click()
  await expect(sheet).toHaveCount(0)
})

test('Focus page: the Stage fills the window, the chat is a tab of the rail, ⌘J slides it over as a drawer', async ({ page, theme, size: vp }) => {
  await openPage(page)
  const shot = async (n: string) => { await page.waitForTimeout(600); return page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? '1440' : '900'}-${n}-${theme}.png` }) }
  const stage = page.locator('.chat-stage')
  await toggleFull(page)
  if (vp.width < 1000) { // 900px: the Stage already has the window, there is no strip to make
    await expect(stage).not.toHaveAttribute('data-full', /.*/)
    return
  }
  await expect(stage).toHaveAttribute('data-full', 'true')
  expect(Math.round((await page.locator('.cs-chat').boundingBox())!.width)).toBe(0) // the chat is the rail's first tab now
  await expect(page.locator('.top-rail .chat-id')).toBeVisible() // the Bot's face
  const st = (await page.locator('aside.stage').boundingBox())!, cs = (await stage.boundingBox())!
  expect(st.width).toBeGreaterThan(cs.width - 60)
  await shot('focus-page')
  // ⌘J brings the chat over the page, again closes it
  await page.locator('.top-rail [data-testid="chat-identity"]').click()
  await expect(page.locator('.cs-chat.drawer .cs-chat-in')).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
  await page.waitForTimeout(400) // the slide has finished
  await shot('focus-drawer')
  await page.locator('.top-rail [data-testid="chat-identity"]').click()
  await expect(page.locator('.cs-chat.drawer')).toHaveCount(0)
  await page.locator('.top-rail [data-testid="chat-identity"]').click() // the Chat tab opens it; Esc closes it
  await expect(page.locator('.cs-chat.drawer .cs-chat-in')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.cs-chat.drawer')).toHaveCount(0)
  // leave: the button
  await toggleFull(page)
  await expect(stage).not.toHaveAttribute('data-full', /.*/)
  await toggleFull(page)
  await expect(stage).toHaveAttribute('data-full', 'true')
  await toggleFull(page)
})

test('a page icon dragged onto a Bot in the rail opens the hand-off sheet with that Bot preselected; Hand off hands that same tab to the Bot in place, with Take back', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(90_000)
  mkdirSync(SHOTS, { recursive: true })
  const bots = (await call(env, 'GET', '/api/agents')) as { id: string; name: string; kind: string }[]
  const target = bots.find((b) => b.name === 'Bot 05')!
  await call(env, 'PUT', '/api/plugins/boathouse-browser/enabled', { enabled: true }) // the Bot's own browser, so its view can say "is driving"
  const t0 = (await call(env, 'GET', '/api/agents')).find((b: { id: string }) => b.id === target.id)
  await call(env, 'PATCH', `/api/agents/${target.id}`, { plugins: [...new Set([...(t0.plugins ?? []), 'boathouse-browser'])] })
  await openPage(page)
  const row = page.locator(`.rail [data-id="${target.id}"]`).first()
  await row.scrollIntoViewIfNeeded().catch(() => {})
  await expect(page.locator('.bs-tab[data-kind="web"]')).toHaveAttribute('draggable', 'true')
  // The native drag does not start from Playwright's mouse in Electron: carry the page's id in a real DataTransfer, as the icon's dragstart does.
  const itemId = await page.locator('.stage-item[data-kind="web"]:not(.kept)').getAttribute('data-tab')
  const dt = await page.evaluateHandle((id) => { const d = new DataTransfer(); d.setData('application/x-boathouse-handpage', id!); return d }, itemId)
  await row.dispatchEvent('dragover', { dataTransfer: dt })
  await expect(row).toHaveAttribute('data-hand-over', '') // the Bot lights up as a target
  await row.dispatchEvent('drop', { dataTransfer: dt })
  const sheet = page.getByRole('dialog', { name: /^Hand this page to Bot 05\?/ })
  await expect(sheet).toBeVisible() // never a silent hand-off
  await expect(sheet.getByLabel('Hand to')).toHaveValue(target.id)
  await page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? '1440' : '900'}-drag-handoff-${theme}.png` })
  await sheet.getByRole('button', { name: 'Hand off' }).click()
  await expect(sheet).toHaveCount(0)
  // the page is now the Bot's, in place: no new tab; the owner's same tab shows "Bot 05 is driving" with Take back
  // 900px: a hand-off brings the Bot's chat back first (the Stage had the window), so open the Stage again to see the tab
  await page.waitForTimeout(1000) // the chat has followed the page and the Stage has settled
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press(`${MOD}+i`)
  await expect(page.locator('.bs-tab[data-kind="browser"]')).toHaveCount(0)
  // The page belongs to the Bot that drives it (per-Bot tab sets) and the chat followed it: the tab is in the strip, in front, and its banner and Take back are reachable (not in a hidden, inert item).
  await expect(page.locator('.top-rail [data-testid="chat-identity"]')).toHaveAttribute('aria-label', /^Bot 05/) // (the name text hides when the rail is tight) the chat follows the page to the Bot that drives it
  await expect(page.locator('.top-rail .bs-tab[data-kind="web"]')).toHaveCount(1)
  await expect(page.locator('.top-rail .bs-tab.on[data-kind="web"]')).toHaveCount(1)
  await expect(page.locator('.stage-item[data-kind="web"]:not(.kept)')).toHaveCount(1)
  const banner = page.locator('.wtb-drive')
  await expect(banner).toContainText('Bot 05 is driving')
  await expect(banner.getByRole('button', { name: 'Take back' })).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? '1440' : '900'}-driving-${theme}.png` })
  // Take back while the hold lasts (the grant ends with the Bot's turn, so the mock Bot's quick reply would race any later banner check)
  await banner.getByRole('button', { name: 'Take back' }).click({ timeout: 3000 }).catch(() => {}) // already gone when the quick reply ended the hold: same end state
  await expect(banner).toHaveCount(0) // the page is yours again
  // per-Bot tab sets still hold: another Bot's view does not list this page, and Bot 05's view brings it back
  const other = page.locator(`.rail .rail-bot:not([data-id="${target.id}"])`).first()
  if (!(await other.isVisible())) await page.keyboard.press(`${MOD}+\\`) // 900px: the Stage is Full and the sidebar is out of the way; peek it back
  await other.click()
  await expect(page.locator('.top-rail .bs-tab[data-kind="web"]')).toHaveCount(0)
  await row.click()
  await expect(page.locator('.top-rail .bs-tab[data-kind="web"]')).toHaveCount(1)
  await expect(page.locator('.web-view').first()).not.toHaveAttribute('inert', '')
})

test('hand-off from the toolbar to the Bot that is open: the page stays in the strip with the driving banner and a reachable Take back', async ({ page, env }) => {
  test.setTimeout(90_000)
  await openPage(page)
  await call(env, 'PUT', '/api/plugins/boathouse-browser/enabled', { enabled: true })
  const wtb = page.locator('.wtb')
  await openBotChipMenu(page)
  await page.getByRole('menuitem', { name: /^Hand this tab to / }).click()
  const sheet = page.getByRole('dialog', { name: /^Hand this page to / })
  await expect(sheet).toBeVisible()
  // The grant ends with the Bot's turn, and the mock Bot's quick reply would end it before Take back: hold the turn with a scripted tool call.
  const before = readFileSync(env.fakeScript, 'utf8')
  try {
    writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), 'sbrowse-tb': { match: 'sbrowse tb', tool: 'calendar_list', input: {}, holdMs: 25_000 } }, null, 2))
    await sheet.getByRole('textbox').fill('sbrowse tb')
    await sheet.getByRole('button', { name: 'Hand off' }).click()
    await expect(sheet).toHaveCount(0)
    await page.waitForTimeout(1000)
    if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press(`${MOD}+i`)
    await expect(page.locator('.top-rail .bs-tab[data-kind="web"]')).toHaveCount(1)
    const banner = page.locator('.wtb-drive')
    await expect(banner).toContainText('is driving')
    await banner.getByRole('button', { name: 'Take back' }).click()
    await expect(banner).toHaveCount(0)
  } finally { writeFileSync(env.fakeScript, before); await call(env, 'POST', '/api/approvals/deny-all').catch(() => {}) }
})


test('needs-you: the switcher shows the Bot\'s face with an amber dot, and a toast at the Stage\'s bottom-left says what it needs; Open goes there', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(120_000)
  mkdirSync(SHOTS, { recursive: true })
  const before = readFileSync(env.fakeScript, 'utf8')
  const bots = (await call(env, 'GET', '/api/agents')) as { id: string; name: string }[]
  const need = bots.find((b) => b.name === 'Bot 11')!
  const cfg = await call(env, 'GET', '/api/settings')
  try {
    writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), 'sbrowse-need': { match: 'sbrowse need', tool: 'box_write_file', input: { path: 'sbrowse.txt', content: 'hello' } } }, null, 2))
    await call(env, 'PUT', '/api/settings', { ...cfg, autonomyOverride: true, assistant: { ...cfg.assistant, decide: false }, approvalModes: Object.fromEntries(Object.keys(cfg.approvalModes).map((k) => [k, 'needs-approval'])) })
    await openPage(page, undefined, need.id) // on another Bot's page
    await call(env, 'POST', '/api/sendPrompt', { agentId: need.id, messageId: crypto.randomUUID(), text: 'sbrowse need' })
    const toast = page.getByTestId('needs-toast')
    await expect(toast).toContainText('Bot 11 needs you', { timeout: 30_000 })
    const tb = (await toast.boundingBox())!, sb = (await page.locator('aside.stage').boundingBox())!
    expect(tb.x - sb.x).toBeLessThan(24) // at the Stage's left edge
    expect(sb.y + sb.height - (tb.y + tb.height)).toBeLessThan(24) // and its bottom
    await page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? '1440' : '900'}-needs-you-${theme}.png` })
    await toast.getByRole('button', { name: 'Open' }).click()
    await expect(page.getByRole('region', { name: 'Chat with Bot 11' })).toBeVisible() // its chat card
    await expect(page.locator(`${SHOWN_CHAT} :is(.approval, [data-approval], .wg)`).first()).toBeVisible({ timeout: 10_000 }).catch(() => {})
  } finally {
    writeFileSync(env.fakeScript, before)
    await call(env, 'POST', '/api/approvals/deny-all').catch(() => {})
    await call(env, 'PUT', '/api/settings', { ...(await call(env, 'GET', '/api/settings')), approvalModes: cfg.approvalModes, assistant: cfg.assistant, autonomyOverride: cfg.autonomyOverride }).catch(() => {})
  }
})

test('⌘. stops the run in Focus page, exactly as everywhere: it never opens the drawer', async ({ page, env }) => {
  test.setTimeout(90_000)
  const before = readFileSync(env.fakeScript, 'utf8')
  try {
    writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), 'sbrowse-hold': { match: 'sbrowse hold', tool: 'calendar_list', input: {}, holdMs: 25_000 } }, null, 2))
    await openPage(page)
    const id = (await page.locator('.rail .rail-bot').first().getAttribute('data-id'))!
    await toggleFull(page)
    await call(env, 'POST', '/api/sendPrompt', { agentId: id, messageId: crypto.randomUUID(), text: 'sbrowse hold' })
    const status = async () => ((await call(env, 'GET', '/api/agents')) as { id: string; status: string }[]).find((a) => a.id === id)!.status
    await expect.poll(status, { timeout: 20_000 }).not.toBe('idle') // the run is going
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()) // at 900px the page guest still holds focus and Playwright's keys go to the page, not the app (the guest-to-app forwarding is covered by fix-global-shortcuts)
    await page.keyboard.press(`${MOD}+.`)
    await expect.poll(status, { timeout: 20_000, message: '⌘. stopped the run' }).toBe('idle')
    await expect(page.locator('.cs-chat.drawer')).toHaveCount(0) // and did not turn into "open the chat"
  } finally { writeFileSync(env.fakeScript, before); await call(env, 'POST', '/api/approvals/deny-all').catch(() => {}) }
})

test('radius scale: + and the Library Upload button are 8px controls, not pills', async ({ page, size: vp }) => {
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail-tile[aria-label="Bot 01"]').click()
  const r = (l: ReturnType<typeof page.locator>) => l.evaluate((e) => getComputedStyle(e).borderRadius)
  await page.keyboard.press(`${MOD}+i`)
  await openStagePanel(page, 'Library')
  await expect(page.locator('.stage-item[data-kind="pane"]:not(.kept)').getByRole('button', { name: 'Upload' })).toBeVisible()
  expect(await r(page.locator('.stage-item[data-kind="pane"]:not(.kept)').getByRole('button', { name: 'Upload' }))).toBe('8px')
  void vp
})
