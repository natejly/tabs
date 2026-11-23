import { expect, test } from '../fixtures'
import { createServer, type Server } from 'node:http'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import type { Page } from '@playwright/test'
import { dismissAddress, dragChip, gotoUrl, openStagePanel } from '../stage'
import { devOn } from '../devMode'

// The Browser segment as a tabbed browser: one strip for your pages and the Bot's, the live page filling the area under one toolbar, the Bot's action
// drawn on the page, a Steps drawer, and the Stage following the open chat when you switch Bots. Local fixture pages only, mocked model.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/browser-tabs'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
let srv: Server, port = 0
test.beforeAll(async () => {
  srv = createServer((req, res) => {
    res.setHeader('content-type', 'text/html')
    res.end(`<!doctype html><title>Fixture ${(req.url ?? '/').slice(1) || 'home'}</title><body style="margin:0;font:20px sans-serif;background:#fff"><h1 style="margin:24px">Add a lamp</h1><button style="margin:24px;padding:12px 24px;font-size:20px">Add to cart</button>`)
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
const tabs = (page: Page) => page.locator('.bs-tab')
const tab = (page: Page, t: string) => page.locator('.bs-tab', { hasText: t })
async function newPage(page: Page): Promise<void> {
  await page.keyboard.press(`${MOD}+t`)
  { const f = page.getByTestId('newtab').getByRole('combobox'); await f.fill('about:blank'); await f.press('Enter') } // the New tab: a blank page
  await dismissAddress(page)
}
async function pickBot(page: Page, name: string): Promise<void> {
  await page.locator('.rail [data-id]', { has: page.locator(`[aria-label="${name}"], [title="${name}"]`) }).first().click().catch(async () => {
    await page.keyboard.press(`${MOD}+n`); await page.locator('.palette input').fill(name); await page.keyboard.press('Enter')
  })
}

test('tab strip: your pages as tabs, + and ⌘T, reorder by drag, middle-click and ⌘W close, Ctrl+Tab steps, 64px then it scrolls', async ({ page, size: vp }) => {
  test.setTimeout(180_000)
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  await page.keyboard.press(`${MOD}+i`)
  await expect(page.locator('.bs-list')).toHaveCount(0) // nothing open: no tabs (just the +)
  await newPage(page); await newPage(page); await newPage(page)
  await expect(tabs(page)).toHaveCount(3)
  expect((await tabs(page).first().boundingBox())!.height).toBe(28)
  expect((await tabs(page).first().boundingBox())!.width).toBeLessThanOrEqual(200)
  await expect(page.getByRole('tablist', { name: 'Browser tabs' })).toHaveCount(1) // (display: contents: the chips and the + scroll in .bs-scroll)
  await expect(page.locator('.bs [role="tab"][aria-selected="true"]')).toHaveCount(1)
  // a chat or file is never a tab
  await expect(page.locator('.bs-tab[data-kind="file"], .bs-tab[data-kind="canvas"]')).toHaveCount(0)

  // Open (after the last tab) opens the Open box into a new page
  await page.getByRole('button', { name: 'New tab', exact: true }).click()
  { const f = page.getByTestId('newtab').getByRole('combobox'); await f.fill('about:blank'); await f.press('Enter') } // the New tab: a blank page
  await dismissAddress(page)
  await expect(tabs(page)).toHaveCount(4)

  // drag the last tab onto the first: it moves to the front
  const ids = async () => tabs(page).evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.tabId))
  const [a, , c, d] = await ids()
  const fits = await page.locator('.bs-scroll').evaluate((el) => el.scrollWidth <= el.clientWidth) // at 128px a chip, a narrow strip shows two chips and scrolls (#1181): only the neighbour is reachable by one drag
  await dragChip(page, tabs(page).nth(3), tabs(page).nth(fits ? 0 : 2))
  if (fits) await expect.poll(async () => (await ids())[0]).toBe(d)
  else await expect.poll(async () => { const o = (await ids()) as string[]; return o.indexOf(d!) < o.indexOf(c!) }).toBe(true)
  expect((await ids()).at(-1)).not.toBe(d)
  void a

  // Ctrl+Tab steps to the next tab in strip order, Ctrl+Shift+Tab back
  const sel = async () => page.locator('.bs-tab.on').getAttribute('data-tab-id')
  const first = (await ids())[0]!
  if (!(await tabs(page).first().evaluate((e) => e.classList.contains('on')))) await tabs(page).first().locator('.bs-body').click() // the active page tab is the address field: its click would open the Open box
  expect(await sel()).toBe(first)
  await page.keyboard.press('Control+Tab')
  expect(await sel()).toBe((await ids())[1])
  await page.keyboard.press('Control+Shift+Tab')
  expect(await sel()).toBe(first)

  // ⌘W closes the active tab; middle-click closes any
  await page.keyboard.press(`${MOD}+w`)
  await expect(tabs(page)).toHaveCount(3)
  await tabs(page).nth(1).click({ button: 'middle' })
  await expect(tabs(page)).toHaveCount(2)

  // many tabs shrink to 32px favicon chips, then the strip scrolls and a chevron lists them all
  const more = 16
  for (let i = 0; i < more; i++) await newPage(page)
  await expect(tabs(page)).toHaveCount(2 + more)
  const idle = tabs(page).filter({ hasNot: page.locator('.on') }).first()
  expect((await idle.boundingBox())!.width).toBeGreaterThanOrEqual(31.5)
  await expect(page.getByRole('button', { name: 'All tabs' })).toBeVisible()
  const list = page.locator('.bs-scroll')
  expect(await list.evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true)
})

test('Bot tabs: face, locked tab with a Bot underline while it drives, one toolbar, the action ring and caption on the page, Steps, hover hint, ⓘ, Stop', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(300_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = (name: string) => page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? '1440' : '900'}-${name}-${theme}.png` })
  const call = api(env)
  const id = (await call('GET', '/api/agents')).find((b: { name: string }) => b.name === 'Bot 05').id
  await call('PUT', '/api/plugins/boathouse-browser/enabled', { enabled: true })
  const a = (await call('GET', '/api/agents')).find((b: { id: string }) => b.id === id)
  await call('PATCH', `/api/agents/${id}`, { plugins: [...new Set([...(a.plugins ?? []), 'boathouse-browser'])] })
  const url = `http://127.0.0.1:${port}/`
  const put = (extra: Record<string, unknown>) => writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), ...extra }))
  put({ 'bt2-open': { match: 'bt2 open', steps: [step({ action: 'tab_new', url }), step({ action: 'read_page' })] } })
  await page.reload(); await page.locator('.rail').waitFor()
  const settle = async () => {
    for (let i = 0; i < 150; i++) {
      for (const ap of await call('GET', '/api/approvals')) await call('POST', `/api/approvals/${ap.approvalId}/resolve`, { resolution: 'allow-once', actionHash: ap.actionHash }).catch(() => {})
      if ((await call('GET', '/api/agents')).find((b: { id: string }) => b.id === id).status === 'idle' && i > 3) return
      await new Promise((r) => setTimeout(r, 400))
    }
    throw new Error('the run did not finish')
  }
  const start = (text: string) => call('POST', '/api/sendPrompt', { agentId: id, messageId: crypto.randomUUID(), text })
  const approve = setInterval(() => { void call('GET', '/api/approvals').then((l: { approvalId: string; actionHash: string }[]) => l.forEach((ap) => call('POST', `/api/approvals/${ap.approvalId}/resolve`, { resolution: 'allow-once', actionHash: ap.actionHash }).catch(() => {}))).catch(() => {}) }, 400) // a loopback page is never pre-trusted: every ask is allowed once
  test.info().annotations.push({ type: 'approver', description: 'interval' })
  const outputs = async (): Promise<string[]> => ((await call('GET', `/api/agents/${id}/transcript`)).entries as { body: { kind: string; name?: string; output?: string } }[]).filter((e) => e.body.kind === 'tool_call' && e.body.name === 'boathouse_browser').map((e) => e.body.output ?? '')

  // The owner has pages too: six tabs, yours and the Bot's, in one strip.
  await page.locator(`.rail [data-id="${id}"]`).first().click()
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
  await page.keyboard.press(`${MOD}+i`)
  for (let i = 0; i < 4; i++) await newPage(page)
  await start('bt2 open'); await settle()
  const botTab = page.locator('.bs-tab[data-kind="botweb"]')
  await expect(botTab).toHaveCount(1, { timeout: 20_000 })
  await expect(tabs(page)).toHaveCount(5)
  await expect(botTab.locator('.bs-ico canvas, .bs-ico svg, .bs-ico img').first()).toBeVisible() // the Bot's face, not a favicon
  // Find the refs the page offered, then drive: read, click, read again (a repeat), and hold so the run stays busy.
  const ref = /\[(\w+)\] button "Add to cart"/.exec((await outputs()).at(-1) ?? '')?.[1]
  expect(ref, 'read_page listed the button').toBeTruthy()
  put({ 'bt2-drive': { match: 'bt2 drive', steps: [step({ action: 'read_page' }), step({ action: 'click', ref, snapshotId: '$snapshotId' }, 1500), step({ action: 'read_page' }), step({ action: 'read_page' }, 12_000)] } })
  await botTab.locator('.bs-body').click()
  await expect(page.locator('.bt-toolbar')).toBeVisible()
  await expect(page.locator('.bw-view')).toBeVisible()
  await shot('six-tabs-mixed')
  await start('bt2 drive')

  // Driving: the control area, a lock and a Bot underline on that tab only; everything the old Bot page had is gone.
  const ctl = page.locator('.bt-ctl')
  await expect(ctl).toContainText('Bot 05 is driving', { timeout: 20_000 })
  // the ring and its caption sit on the page itself, in the Bot's color (they show for about two seconds after each action)
  await expect(page.getByTestId('act-ring')).toBeVisible({ timeout: 15_000 })
  await expect(page.getByTestId('act-caption')).toContainText('Clicking Add to cart')
  const ring = (await page.getByTestId('act-ring').boundingBox())!
  const stage = (await page.locator('.bt-stage').boundingBox())!
  expect(ring.x).toBeGreaterThanOrEqual(stage.x); expect(ring.y).toBeGreaterThanOrEqual(stage.y)
  expect(ring.width).toBeGreaterThan(60); expect(ring.width).toBeLessThan(260)
  expect(await page.getByTestId('act-ring').evaluate((e) => getComputedStyle(e).borderTopWidth)).toBe('2px')
  const over = await page.evaluate(() => { const v = document.querySelector('.bw-view')!, o = document.querySelector('[data-testid="act-ring"]')!.closest('.bw-ov')!; return v.parentElement === o.parentElement && !!(v.compareDocumentPosition(o) & Node.DOCUMENT_POSITION_FOLLOWING) }) // drawn after the page in the same layer: above it, not under it
  expect(over).toBe(true)
  await shot('driving-ring-caption')
  await expect(ctl.getByRole('button', { name: 'Take over' })).toBeVisible()
  await expect(ctl.getByRole('button', { name: 'Stop Bot 05' })).toBeVisible()
  await expect(botTab).toHaveAttribute('data-driving', 'true')
  await expect(botTab.locator('.bs-lock')).toBeVisible()
  await expect(botTab.locator('.bs-under')).toBeVisible()
  await expect(page.locator('.bs-tab[data-kind="web"][data-driving]')).toHaveCount(0)
  for (const gone of ['.bt-bar', '.bt-sug', '.bt-ask', '.bt-dhead .bt-name']) await expect(page.locator(gone)).toHaveCount(0)
  await expect(page.getByText('clicks paused')).toHaveCount(0)
  await expect(page.getByPlaceholder(/^Ask Bot 05/)).toHaveCount(0)

  // Steps: closed at first, a slim drawer of folded lines.
  await expect(page.getByRole('complementary', { name: 'Steps' })).toHaveCount(0)
  await ctl.locator('xpath=following-sibling::button[contains(., "Steps")]').click()
  const drawer = page.getByRole('complementary', { name: 'Steps' })
  await expect(drawer).toBeVisible()
  expect((await drawer.boundingBox())!.width).toBeLessThanOrEqual(280)
  await expect(drawer).toContainText('Opened')
  await expect(drawer.locator('.bt-rep').first()).toContainText('×') // the repeated reads fold into one line
  await shot('steps-open')

  // ⓘ: the old chips, in plain words, above the page
  await page.getByRole('button', { name: 'About this browser' }).click()
  const pop = page.getByRole('dialog', { name: 'About this browser' })
  await expect(pop).toContainText('Its own logins.'); await expect(pop).toContainText('Asks first.')
  await expect(page.locator('.bw-pop')).toHaveCount(1)
  await shot('about-popover')
  await page.keyboard.press('Escape')
  await expect(pop).toHaveCount(0)
  await expect(page.getByText('its own logins', { exact: false }).first()).toBeHidden().catch(() => {}) // no chip left in the address bar
  await expect(page.locator('.bt-addr .bt-chip')).toHaveCount(0)

  // Your own tabs stay fully usable while the Bot drives; the Bot's tab is the one locked.
  await tab(page, 'New page').first().locator('.bs-body').click()
  await expect(page.locator('.top-rail .bs-tab[data-kind="web"].on')).toBeVisible() // your page: its address is the active tab
  await expect(page.locator('.stage-item[data-kind="web"]:not(.kept) .web-view')).toBeVisible()
  await botTab.locator('.bs-body').click()

  // Take over: "You have control" + Give back; then give it back.
  await ctl.getByRole('button', { name: 'Take over' }).click()
  await expect(ctl).toContainText('You have control')
  await expect(page.locator('.bw-view')).not.toHaveAttribute('inert', '')
  await shot('take-over')
  await ctl.getByRole('button', { name: 'Give back' }).click()
  await expect(ctl).not.toContainText('You have control')
  await settle()

  // Stop: ends the run and the tab becomes yours.
  put({ 'bt2-stop': { match: 'bt2 stop', steps: [step({ action: 'read_page' }, 200), step({ action: 'read_page' }, 20_000)] } })
  await start('bt2 stop')
  await expect(ctl).toContainText('Bot 05 is driving', { timeout: 20_000 })
  await ctl.getByRole('button', { name: 'Stop Bot 05' }).click()
  await expect(ctl).toContainText('You have control')
  await expect.poll(async () => (await call('GET', '/api/agents')).find((b: { id: string }) => b.id === id).status, { timeout: 15_000 }).toBe('idle')
  await ctl.getByRole('button', { name: 'Give back' }).click()

  // Closing a tab the Bot is driving asks "Stop Bot 05?"
  put({ 'bt2-close': { match: 'bt2 close', steps: [step({ action: 'read_page' }, 200), step({ action: 'read_page' }, 20_000)] } })
  await start('bt2 close')
  await expect(botTab).toHaveAttribute('data-driving', 'true', { timeout: 20_000 })
  await botTab.getByRole('button', { name: /^Close tab/ }).click()
  const dlg = page.getByRole('alertdialog').filter({ hasText: 'Stop Bot 05?' })
  await expect(dlg).toBeVisible()
  await dlg.getByRole('button', { name: /Stop and close/ }).click()
  await expect(botTab).toHaveCount(0)
  await expect.poll(async () => (await call('GET', '/api/agents')).find((b: { id: string }) => b.id === id).status, { timeout: 15_000 }).toBe('idle')
  clearInterval(approve)
  await call('POST', `/api/boathouse-browser/${id}/stop`).catch(() => {}) // the next test starts from no Bot browser
})

test('switching Bots with the Stage open: the Stage follows (segment, panels, tabs); switching back restores', async ({ page, env, size: vp }) => {
  test.setTimeout(240_000)
  const call = api(env)
  const bots = (await call('GET', '/api/agents')) as { id: string; name: string }[]
  const A = bots.find((b) => b.name === 'Bot 06')!, B = bots.find((b) => b.name === 'Bot 07')! // not Bot 05: the test before this one used it
  for (const b of [A, B]) {
    await call('PUT', '/api/plugins/boathouse-browser/enabled', { enabled: true })
    const cur = (await call('GET', '/api/agents')).find((x: { id: string }) => x.id === b.id)
    await call('PATCH', `/api/agents/${b.id}`, { plugins: [...new Set([...(cur.plugins ?? []), 'boathouse-browser'])] })
  }
  writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), 'sw-open': { match: 'sw open', steps: [step({ action: 'tab_new', url: `http://127.0.0.1:${port}/a` })] } }))
  await page.reload(); await page.locator('.rail').waitFor()
  for (const b of [A, B]) await call('POST', `/api/boathouse-browser/${b.id}/stop`).catch(() => {})
  await devOn(page)
  const rail = (id: string) => page.locator(`.rail [data-id="${id}"]`).first()
  const stage = page.locator('.chat-stage')
  const pressed = () => page.locator('.stage-seg [aria-pressed="true"]').innerText().then((t) => t.trim())
  const seg = (n: string) => page.locator('.stage-seg').getByRole('button', { name: n, exact: true })
  const owner = () => page.locator('.stage-item[data-kind="pane"]:not(.kept)').getAttribute('data-bot')

  // A has a page of its own; B has none. Stage open, A in front.
  await rail(A.id).click()
  if (vp.width > 1000) await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible() // at 900 the Stage has the whole window
  await page.keyboard.press(`${MOD}+i`)
  await expect(stage).toHaveAttribute('data-stage', 'on')
  await call('POST', '/api/sendPrompt', { agentId: A.id, messageId: crypto.randomUUID(), text: 'sw open' })
  const approve = setInterval(() => { void call('GET', '/api/approvals').then((l: { approvalId: string; actionHash: string }[]) => l.forEach((ap) => call('POST', `/api/approvals/${ap.approvalId}/resolve`, { resolution: 'allow-once', actionHash: ap.actionHash }).catch(() => {}))).catch(() => {}) }, 500) // a loopback address is never pre-trusted
  const aTab = page.locator('.bs-tab[data-kind="botweb"]')
  await expect(aTab).toHaveCount(1, { timeout: 30_000 })
  clearInterval(approve)
  await aTab.locator('.bs-body').click()
  await expect(page.locator('.bt-toolbar')).toBeVisible()
  await expect(page.locator('.stage-item[data-bot="' + A.id + '"][data-kind="botweb"]:not(.kept)')).toBeVisible()

  // Switch to B: A's page leaves the strip and the Stage; the empty Browser state shows; A's page comes back with A (below).
  await rail(B.id).click()
  if (vp.width > 1000) await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible() // at 900 the Stage has the whole window
  await expect(stage).toHaveAttribute('data-stage', 'on') // the Stage stays open
  await expect(aTab).toHaveCount(0)
  await expect(page.locator('.stage-item[data-kind="botweb"]:not(.kept)')).toHaveCount(0)
  await expect(page.locator('.stage-empty')).toBeVisible()
  await expect(page.locator('.stage-empty')).toContainText('Nothing open')
  // your own page belongs to the Bot it was opened in (B); A shows only its own page
  await newPage(page)
  await expect(tabs(page)).toHaveCount(1)
  await rail(A.id).click()
  await expect(tabs(page)).toHaveCount(1) // A's page only
  await expect(aTab).toHaveClass(/\bon\b/) // A's active tab is restored
  await expect(page.locator('.stage-item[data-bot="' + A.id + '"][data-kind="botweb"]:not(.kept)')).toBeVisible()
  await rail(B.id).click()
  await expect(tabs(page)).toHaveCount(1)
  await expect(tab(page, 'New page')).toHaveAttribute('data-tab-id', /web:/)

  // Each panel is a tab that stays with its Bot: A opens X, B opens Y; switching shows that Bot's front tab and that Bot's panel right away.
  const panelOf = () => page.locator('.stage-item[data-kind="pane"]:not(.kept)')
  const offered = ['Details', 'Library', 'Computer', 'Context']
  for (const [i, s] of offered.entries()) {
    const t = offered[(i + 1) % offered.length]!
    await rail(A.id).click(); await openStagePanel(page, s as 'Details')
    await expect(panelOf()).toHaveAttribute('data-bot', A.id)
    await rail(B.id).click()
    await openStagePanel(page, t as 'Details')
    await expect(panelOf()).toHaveAttribute('data-bot', B.id)
    await rail(A.id).click()
    await expect(panelOf().getByRole('region', { name: s, exact: true }), `A comes back on ${s}`).toBeVisible()
    await expect(panelOf()).toHaveAttribute('data-bot', A.id)
    await rail(B.id).click()
    await expect(panelOf().getByRole('region', { name: t, exact: true }), `B is on ${t}`).toBeVisible()
  }
  // Each Bot keeps its own layout (#1127): hiding the Stage on B leaves A's as A had it, and a hidden Stage stays hidden for the Bot that hid it.
  await page.keyboard.press(`${MOD}+i`)
  await expect(stage).toHaveAttribute('data-stage', 'off')
  await rail(A.id).click()
  await expect(stage).toHaveAttribute('data-stage', 'on')
  await page.keyboard.press(`${MOD}+i`)
  await expect(stage).toHaveAttribute('data-stage', 'off')
  await rail(B.id).click()
  await expect(stage).toHaveAttribute('data-stage', 'off')
  await rail(A.id).click()
  await expect(stage).toHaveAttribute('data-stage', 'off')
})

test('focus stays in the Open box and the hand-off sheet; Open never runs under the controls', async ({ page }) => {
  test.setTimeout(120_000)
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  // the Open box: Tab never leaves the field
  await page.keyboard.press(`${MOD}+t`)
  const box = page.getByTestId('newtab')
  await expect(box.getByRole('combobox')).toBeFocused()
  for (let i = 0; i < 4; i++) await page.keyboard.press(i % 2 ? 'Shift+Tab' : 'Tab')
  await expect(box.getByRole('combobox')).toBeFocused()
  // a file with a long name makes a wide tab: the strip gives way, Open keeps its place
  await box.getByRole('combobox').fill('extra-2')
  await box.getByRole('option').filter({ hasText: 'extra-2.md' }).click()
  const layoutBtn = page.locator('.top-rail .tr-layout'), open = page.locator('.top-rail .stage-open')
  const a = (await layoutBtn.boundingBox())!, b = (await open.boundingBox())!
  expect(b.x + b.width).toBeLessThanOrEqual(a.x + 0.5) // Open sits after the last tab and never runs under the controls on the right
  expect(b.width).toBeGreaterThanOrEqual(28)
  // the hand-off sheet: Tab and Shift+Tab wrap inside it
  await newPage(page)
  await gotoUrl(page, `http://127.0.0.1:${port}/`)
  await page.locator('.wtb .wtb-agent').click(); await page.getByRole('menuitem', { name: /^Hand this tab to / }).click()
  const sheet = page.getByRole('dialog', { name: /^Hand this page to / })
  await expect(sheet).toBeVisible()
  for (let i = 0; i < 9; i++) { await page.keyboard.press('Tab'); expect(await page.evaluate(() => !!document.activeElement?.closest('.hos'))).toBe(true) }
  for (let i = 0; i < 9; i++) { await page.keyboard.press('Shift+Tab'); expect(await page.evaluate(() => !!document.activeElement?.closest('.hos'))).toBe(true) }
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
})
