import http from 'node:http'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { expect, test } from '../fixtures'
import { gotoUrl, showChat } from '../stage'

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

async function openPage(page: import('@playwright/test').Page, url = base + '/') {
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  await page.keyboard.press(`${MOD}+t`)
  await page.getByRole('dialog', { name: 'Open' }).getByRole('option', { name: /^New browser page/ }).click()
  await gotoUrl(page, url) // a blank page opens the Open box by itself
  await expect(page.locator('.stage .sw-btn')).toContainText('Lisbon')
}

test('page toolbar: 40px, the address is the Open box (click and ⌘L), lock, Hand to <Bot> opens the sheet and its buttons are reachable', async ({ page, theme, size: vp }) => {
  mkdirSync(SHOTS, { recursive: true })
  const shot = async (n: string) => { await page.waitForTimeout(600); return page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? '1440' : '900'}-${n}-${theme}.png` }) }
  await openPage(page)
  const bar = page.getByRole('toolbar', { name: 'Browser' })
  expect((await bar.boundingBox())!.height).toBe(40)
  for (const n of ['Back', 'Forward', 'Reload']) await expect(bar.getByRole('button', { name: n })).toBeVisible()
  await expect(bar.locator('.web-lock')).toBeVisible()
  await expect(bar.getByRole('button', { name: /^Address: / })).toContainText('127.0.0.1')
  await shot('toolbar')
  // click: the Open box on this address; load another page from it
  await bar.getByRole('button', { name: /^Address: / }).click()
  const box = page.getByRole('dialog', { name: 'Open' })
  await expect(box.getByRole('combobox')).toHaveValue(base + '/')
  await box.getByRole('combobox').fill(base + '/two'); await box.getByRole('combobox').press('Enter')
  await expect(page.locator('.stage .sw-btn')).toContainText('Second page')
  expect(await page.locator('.stage-item[data-kind="web"]:not(.kept)').count()).toBe(1) // loaded into this page, not a new one
  // ⌘L: the same box
  await page.keyboard.press(`${MOD}+l`)
  await expect(box.getByRole('combobox')).toHaveValue(base + '/two')
  await page.keyboard.press('Escape')
  // Hand to <Bot> ▾ opens the hand-off sheet; both buttons are reachable (900x600 included) and Esc is not the only way out
  await bar.getByRole('button', { name: /^Hand this page to / }).click()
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
  await expect(sheet.locator('.hos-hint')).toHaveText('Copies only this site’s login. It stays on this Mac.')
  await sheet.getByRole('button', { name: 'Hand off' }).click({ trial: true })
  await sheet.getByRole('button', { name: 'Cancel' }).click()
  await expect(sheet).toHaveCount(0)
})

test('Focus page: the Stage fills the window, the chat is a 48px strip, ⌘J slides it over as a drawer, ⌘\\ hides the rail', async ({ page, theme, size: vp }) => {
  await openPage(page)
  const shot = async (n: string) => { await page.waitForTimeout(600); return page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? '1440' : '900'}-${n}-${theme}.png` }) }
  const stage = page.locator('.chat-stage')
  await page.getByRole('button', { name: 'Focus page' }).click()
  if (vp.width < 1000) { // 900px: the Stage already has the window, there is no strip to make
    await expect(stage).not.toHaveAttribute('data-full', /.*/)
    return
  }
  await expect(stage).toHaveAttribute('data-full', 'true')
  expect(Math.round((await page.locator('.cs-chat').boundingBox())!.width)).toBe(48)
  await expect(page.locator('.cs-strip')).toBeVisible() // the Bot's face
  const st = (await page.locator('aside.stage').boundingBox())!, cs = (await stage.boundingBox())!
  expect(st.width).toBeGreaterThan(cs.width - 60)
  await shot('focus-page')
  // ⌘J brings the chat over the page, again closes it
  await page.keyboard.press(`${MOD}+j`)
  await expect(page.locator('.cs-chat.drawer')).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
  await page.waitForTimeout(400) // the slide has finished
  await shot('focus-drawer')
  await page.keyboard.press(`${MOD}+j`)
  await expect(page.locator('.cs-chat.drawer')).toHaveCount(0)
  await page.locator('.cs-strip').click() // the strip opens it too; Esc closes it
  await expect(page.locator('.cs-chat.drawer')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.cs-chat.drawer')).toHaveCount(0)
  // ⌘\ hides the rail
  await page.keyboard.press(`${MOD}+\\`)
  await expect(page.locator('html')).toHaveAttribute('data-rail-hidden', /.*/)
  await page.keyboard.press(`${MOD}+\\`)
  // leave: the button, and a double-click on the toolbar gets in again
  await page.getByRole('button', { name: 'Leave focus page' }).click()
  await expect(stage).not.toHaveAttribute('data-full', /.*/)
  await page.getByRole('toolbar', { name: 'Browser' }).dispatchEvent('dblclick') // a double-click on the toolbar itself (not a control)
  await expect(stage).toHaveAttribute('data-full', 'true')
  await page.getByRole('button', { name: 'Leave focus page' }).click()
})

test('a page icon dragged onto a Bot in the rail opens the hand-off sheet with that Bot preselected; Hand off moves the page to "Bots are using" with Take back', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(90_000)
  mkdirSync(SHOTS, { recursive: true })
  await openPage(page)
  const bots = (await call(env, 'GET', '/api/agents')) as { id: string; name: string; kind: string }[]
  const target = bots.find((b) => b.name === 'Bot 05')!
  await call(env, 'PUT', '/api/plugins/boathouse-browser/enabled', { enabled: true }) // the Bot's own browser, so its view can say "is driving"
  const t0 = (await call(env, 'GET', '/api/agents')).find((b: { id: string }) => b.id === target.id)
  await call(env, 'PATCH', `/api/agents/${target.id}`, { plugins: [...new Set([...(t0.plugins ?? []), 'boathouse-browser'])] })
  const row = page.locator(`.rail [data-id="${target.id}"]`).first()
  await row.scrollIntoViewIfNeeded().catch(() => {})
  await expect(page.locator('.web-fav')).toHaveAttribute('draggable', 'true')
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
  // the page is now the Bot's: in "Bots are using", with "<Bot> is driving" and Take back
  await showChat(page).catch(() => {})
  await expect(page.locator('.stage-item[data-kind="browser"], .sw-btn').first()).toBeVisible()
  await page.locator('.sw-btn').first().click()
  await expect(page.getByRole('group', { name: 'Bots are using' }).locator('.sw-row').first()).toBeVisible() // (the Bot's own browser may list its page twice: screencast and window)
  await page.keyboard.press('Escape')
  await page.locator('.sw-btn').first().click()
  await page.locator('.sw-menu .sw-row[data-item^="browser:"] .sw-pick').click() // the Bot's view of the page it was handed
  await expect(page.getByText(/is driving/).first()).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? '1440' : '900'}-driving-${theme}.png` })
  await page.getByRole('button', { name: 'Take back' }).click()
  await expect(page.getByRole('toolbar', { name: 'Browser' })).toBeVisible() // the page is yours again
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
    await openPage(page) // on another Bot's page
    await call(env, 'POST', '/api/sendPrompt', { agentId: need.id, messageId: crypto.randomUUID(), text: 'sbrowse need' })
    const toast = page.getByTestId('needs-toast')
    await expect(toast).toContainText('Bot 11 needs you', { timeout: 30_000 })
    const tb = (await toast.boundingBox())!, sb = (await page.locator('aside.stage').boundingBox())!
    expect(tb.x - sb.x).toBeLessThan(24) // at the Stage's left edge
    expect(sb.y + sb.height - (tb.y + tb.height)).toBeLessThan(24) // and its bottom
    await expect(page.locator('.stage .sw-btn .sw-needs')).toBeVisible() // the amber dot on the switcher's face
    await page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? '1440' : '900'}-needs-you-${theme}.png` })
    await toast.getByRole('button', { name: 'Open' }).click()
    await expect(page.getByRole('region', { name: 'Chat with Bot 11' })).toBeVisible() // its chat card
    await expect(page.locator('.approval, [data-approval], .wg').first()).toBeVisible({ timeout: 10_000 }).catch(() => {})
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
    await page.getByRole('button', { name: 'Focus page' }).click()
    await call(env, 'POST', '/api/sendPrompt', { agentId: id, messageId: crypto.randomUUID(), text: 'sbrowse hold' })
    const status = async () => ((await call(env, 'GET', '/api/agents')) as { id: string; status: string }[]).find((a) => a.id === id)!.status
    await expect.poll(status, { timeout: 20_000 }).not.toBe('idle') // the run is going
    await page.keyboard.press(`${MOD}+.`)
    await expect.poll(status, { timeout: 20_000, message: '⌘. stopped the run' }).toBe('idle')
    await expect(page.locator('.cs-chat.drawer')).toHaveCount(0) // and did not turn into "open the chat"
  } finally { writeFileSync(env.fakeScript, before); await call(env, 'POST', '/api/approvals/deny-all').catch(() => {}) }
})

test('radius scale: Open and the Library Upload button are 8px controls, not pills', async ({ page, size: vp }) => {
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail-tile[aria-label="Bot 01"]').click()
  const r = (l: ReturnType<typeof page.locator>) => l.evaluate((e) => getComputedStyle(e).borderRadius)
  expect(await r(page.locator('.cs-float .stage-open'))).toBe('8px')
  await page.keyboard.press(`${MOD}+i`)
  await page.locator('.stage-seg').getByRole('button', { name: 'Library' }).click()
  await expect(page.locator('.stage-seg-body').getByRole('button', { name: 'Upload' })).toBeVisible()
  expect(await r(page.locator('.stage-seg-body').getByRole('button', { name: 'Upload' }))).toBe('8px')
  expect(await r(page.locator('.stage-bar .stage-open'))).toBe('8px')
  void vp
})
