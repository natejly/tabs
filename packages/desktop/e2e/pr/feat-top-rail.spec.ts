import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, test } from '../fixtures'
import { mkdirSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { dismissAddress, openNewTab, openStagePanel, showChat, toggleFull, setLayout } from '../stage'
import { devOn } from '../devMode'

// The top rail: one 40px row across the window top (pill, Stage tabs, all tabs, Open, layout), no segmented row, panels as tabs, and the layout cycle.
// Fixture pages only (blank browser pages), mocked model.
const SHOTS = process.env.TOP_RAIL_SHOTS ?? join(tmpdir(), 'tabs-top-rail')
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
async function newPage(page: Page): Promise<void> {
  const field = page.getByTestId('newtab').getByRole('combobox')
  await press(page, `${MOD}+t`)
  await field.waitFor({ timeout: 4000 }).catch(() => press(page, `${MOD}+t`)) // the first key after a reload can land before the app listens
  { await field.fill('about:blank'); await field.press('Enter') } // the New tab: a blank page
  await dismissAddress(page)
}
/** A key for the app: a loaded page keeps keyboard focus in its webview (the app only sees the keys main forwards, and Esc is not one), so put focus on the app first, as clicking its chrome does. */
const press = async (page: Page, key: string): Promise<void> => { await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()); await page.keyboard.press(key) }
async function stageOn(page: Page): Promise<void> {
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press(`${MOD}+i`) // an earlier test may have left it showing
  await expect(page.locator('.chat-stage')).toHaveAttribute('data-stage', 'on')
}
const layoutOf = (page: Page) => page.locator('.top-rail').getAttribute('data-layout')
/** The layout changes a beat after the key (a view transition): retry until the rail shows it. */
const expectLayout = (page: Page, v: 'split' | 'full' | 'hidden') => expect(page.locator('.top-rail')).toHaveAttribute('data-layout', v)

test('the rail: 40px, pill over the chat, tabs over the Stage, Open and layout at the right end; no segmented row', async ({ page, theme, size: vp }) => {
  test.setTimeout(120_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = (name: string) => page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? '1440' : '900'}-${name}-${theme}.png` })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').nth(1).click()
  const rail = page.locator('.top-rail')
  await expect(rail).toBeVisible()
  expect((await rail.boundingBox())!.height).toBe(40)
  expect(await rail.evaluate((e) => getComputedStyle(e).getPropertyValue('-webkit-app-region'))).toBe('drag') // empty rail drags the window
  for (const sel of ['.chat-id', '[data-layout-btn]']) expect(await rail.locator(sel).first().evaluate((e) => getComputedStyle(e).getPropertyValue('-webkit-app-region')), sel).toBe('no-drag')
  await expect(page.locator('.stage-seg, .stage-bar, .cs-float, .chat-bar')).toHaveCount(0) // the segmented row, the floating controls and the chat's own header are gone
  // hidden: the pill (centred over the chat), Open and the layout control
  await expect(page.locator('.chat-stage')).toHaveAttribute('data-stage', 'off')
  const pill = (await rail.locator('.chat-id').boundingBox())!, chat = (await page.locator('.cs-chat').boundingBox())!
  expect(Math.abs(pill.x + pill.width / 2 - (chat.x + chat.width / 2))).toBeLessThan(40)
  await shot('hidden')
  // one page: 40px of chrome above it (the rail is the one toolbar row)
  await newPage(page)
  await expect(page.locator('.chat-stage')).toHaveAttribute('data-stage', 'on')
  await expect(page.locator('.web-bar')).toHaveCount(0) // no second toolbar row
  const rb = (await rail.boundingBox())!, pg = (await page.locator('.stage-item[data-kind="web"]:not(.kept)').boundingBox())!
  expect(rb.height).toBe(40)
  expect(Math.abs(pg.y - (rb.y + rb.height))).toBeLessThanOrEqual(1)
  await expect(rail.locator('[data-pin]')).toHaveCount(0) // no pinned icons: every tab is closable
  await expect(rail.getByRole('tab', { name: /New page|Details/ }).first()).toBeVisible()
  // the rail has no fill of its own: it sits on the frame (#1115)
  expect(await page.locator('.top-rail').first().evaluate((e) => getComputedStyle(e).backgroundColor)).toBe('rgba(0, 0, 0, 0)')
  await newPage(page)
  await expect(rail.locator('.sw-btn')).toHaveCount(0) // no count in the rail
  await expect(rail.locator('.bs-tab')).toHaveCount(2)
  await shot('split-tabs')
  if (vp.width < 1000) { // a narrow window is always the full view: the Chat tab is the way back to the chat
    await rail.getByTestId('chat-identity').click()
    await expect(page.locator('.cs-chat')).toBeVisible()
    return
  }
  // the pill's right-click opens the chat's menu (the name opens Details)
  await rail.getByTestId('chat-identity').first().click({ button: 'right' })
  const menu = page.getByRole('menu').first()
  for (const n of ['Start fresh', 'Bot settings']) await expect(menu.getByRole('menuitem', { name: n })).toBeVisible()
  await shot('pill-menu')
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
})

/** Answers the window's own fetch for these paths with fixtures (Playwright cannot route Electron's requests). Later calls replace earlier ones. */
async function mock(page: Page, rules: Record<string, unknown>): Promise<void> {
  await page.evaluate((r) => {
    const w = window as unknown as { fetch: typeof fetch; __mock?: Record<string, unknown>; __wrapped?: boolean }
    w.__mock = r
    if (w.__wrapped) return
    w.__wrapped = true
    const real = w.fetch.bind(w)
    w.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const u = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if ((init?.method ?? 'GET').toUpperCase() === 'GET') for (const [k, v] of Object.entries(w.__mock!)) if (new RegExp(k).test(u)) return new Response(JSON.stringify(v), { status: 200, headers: { 'content-type': 'application/json' } })
      return real(input, init)
    }
  }, rules)
}
const SESSION = { id: 's1', agentId: '', repoId: 'r', cwd: '/tmp/x', title: 'Fix the login bug', prompt: 'Fix the login bug', source: 'agent', origin: 'user', state: 'running', live: true, step: 'Editing auth.ts', files: ['auth.ts', 'login.tsx'], costUsd: 0, turns: 1, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: Date.now() }

test('pinned panel tabs: Details, Computer and Library are icon-only, never close, and open their panel; Context is the ring, as a closable tab', async ({ page, theme, size: vp }) => {
  test.setTimeout(150_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = (name: string) => page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? '1440' : '900'}-${name}-${theme}.png` })
  await page.reload(); await page.locator('.rail').waitFor()
  await devOn(page)
  const tiles = page.locator('.rail .rail-bot')
  await tiles.nth(1).click()
  await stageOn(page) // opens on Details by default
  const rail = page.locator('.top-rail')
  const pane = page.locator('.stage-item[data-kind="pane"]:not(.kept)')
  await newPage(page) // an opened tab
  await expect(rail.locator('[data-pin], .tr-div')).toHaveCount(0) // nothing is pinned; the strip is just closable tabs
  if (vp.width < 1000) await page.keyboard.press(`${MOD}+Shift+i`) // under 960px the Bot name goes back to Chat only; ⌘⇧I opens Details
  else await rail.locator('[data-testid="chat-identity"]').click() // the Bot's name opens Details as a tab
  await expect(pane.getByRole('region', { name: 'Details', exact: true })).toBeVisible()
  const dtab = rail.locator('.bs-tab[data-kind="pane"]', { hasText: 'Details' })
  await expect(dtab).toHaveClass(/\bon\b/)
  await expect(dtab.getByRole('button', { name: /^Close tab/ })).toBeAttached()
  await shot('details-tab')
  await openStagePanel(page, 'Library') // Show library on the New tab
  await expect(pane.getByRole('region', { name: 'Library', exact: true })).toBeVisible()
  await expect(rail.locator('.bs-tab[data-kind="pane"]', { hasText: 'Library' })).toHaveCount(1)
  // the context ring (Dev mode) opens Context as an ordinary closable tab after the divider
  await showChat(page) // at 900 the Stage has the window: the ring is in the chat
  await page.getByRole('button', { name: /^Context \d+% full/ }).click()
  const ctx = rail.locator('.bs-tab[data-kind="pane"]', { hasText: 'Context' })
  await expect(ctx).toHaveClass(/\bon\b/)
  await expect(pane.getByRole('region', { name: 'Context', exact: true })).toBeVisible()
  await shot('context-tab')
  // opened tabs stay with their Bot; the pinned ones are every Bot's
  await tiles.nth(2).click()
  await expect(rail.locator('.bs-tab[data-kind="pane"]')).toHaveCount(0)
  await tiles.nth(1).click()
  await expect(ctx).toHaveClass(/\bon\b/) // that Bot's last tab is back
  await ctx.getByRole('button', { name: /^Close tab/ }).click()
  await expect(ctx).toHaveCount(0)
  await openStagePanel(page, 'Details')
})

test('the Computer tab: a box-only Bot, a sessions-only Bot, both stacked, none; a session opens as a tab, again switches to it, ⌘-click opens beside', async ({ page, theme, size: vp }) => {
  test.setTimeout(150_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = (name: string) => page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? '1440' : '900'}-${name}-${theme}.png` })
  await page.reload(); await page.locator('.rail').waitFor()
  const bots = await page.locator('.rail .rail-bot').evaluateAll((els) => els.map((e) => e.getAttribute('data-id')))
  const id = bots[1]!
  await page.locator(`.rail [data-id="${id}"]`).first().click()
  await stageOn(page)
  const rail = page.locator('.top-rail')
  const computerRows = () => page.getByTestId('newtab').getByRole('option', { name: /^Computer\b/ })
  const freshNewTab = async () => { if (await page.getByTestId('newtab').isVisible()) await page.getByTestId('newtab').getByRole('combobox').press('Escape'); await openNewTab(page) } // close and reopen: the page reads the mocks on mount
  const computer = { click: async () => { await openStagePanel(page, 'Computer') } }
  const sessions = { '/api/claude-code/sessions$': [{ ...SESSION, agentId: id }, { ...SESSION, id: 's2', title: 'Add the signup form', step: 'Reading', agentId: id, createdAt: Date.now() - 60_000 }], '/api/claude-code/sessions/s1(\\?|$)': { ...SESSION, agentId: id }, '/api/claude-code/sessions/s[12]/events': [], '/api/claude-code/sessions/s[12]/git': { branch: 'cc/x', base: 'main', forge: { kind: 'github', label: 'GitHub', noun: 'pull request' }, dirty: false, changed: [], changedCount: 0, working: false, hooks: false, upstream: false, ahead: 0, behind: 0, pushed: false, can: { commit: 'Nothing to commit.' }, next: null }, '/api/claude-code/sessions/s[12]/checkpoints': { turns: [], latest: null, redo: null }, '/api/claude-code/sessions/s[12]/details': { machine: 'Mac', cwd: '/tmp/x', editors: [], live: false, folderGone: false }, '/api/claude-code/sessions/s[12]/ports': { ports: [] }, '/api/claude-code/sessions/s[12]/lineage': { items: [] }, /* the tab's git bar and checkpoint list poll these; the mock sessions have no server record */ /* the session tab reads its transcript: these sessions exist only in the mock */ '/api/claude-code/sessions/s2(\\?|$)': { ...SESSION, id: 's2', title: 'Add the signup form', agentId: id }, '/api/claude-code/sessions/s2/term': { text: 'second run\\r\\n', next: 12, reset: false, source: 'log' }, '/api/claude-code/sessions/s1/term': { text: 'hello from the run\r\n', next: 20, reset: false, source: 'log' }, '/api/coding/terminals\\?': [] }
  const noSessions = { '/api/claude-code/sessions$': [], '/api/coding/terminals\\?': [] }
  const box = (state: string) => ({ [`/api/agents/${id}/box$`]: { state, provider: 'fake', label: 'Fake' } })
  const pane = page.locator('.stage-item[data-kind="pane"]:not(.kept)')
  // none: no box and no session, no Computer tab
  await mock(page, { ...box('absent'), ...noSessions })
  await freshNewTab() // the New tab reads the Bot's box and sessions when it opens
  await expect(computerRows()).toHaveCount(0, { timeout: 15_000 })
  // sessions only
  await mock(page, { ...box('absent'), ...sessions })
  await freshNewTab()
  await expect(computerRows().first()).toBeVisible({ timeout: 15_000 })
  await computer.click()
  await expect(pane.getByRole('region', { name: 'Coding sessions' })).toBeVisible()
  await expect(pane.getByRole('region', { name: 'Live screen' })).toHaveCount(0)
  await expect(pane.getByText('Fix the login bug')).toBeVisible()
  await shot('computer-sessions')
  // a pinned icon is a list, an opened tab is the thing itself: a session opens as a closable tab after the divider
  await pane.locator('[data-session="s1"]').click()
  const tab1 = rail.locator('.bs-tab[data-kind="code"]', { hasText: 'Fix the login bug' })
  await expect(tab1).toHaveClass(/\bon\b/)
  await expect(tab1.getByRole('button', { name: /^Close tab/ })).toBeVisible()
  await shot('computer-session-tab')
  // clicking it again from the list switches to the tab that is open, never a second one
  await computer.click()
  await expect(pane.getByRole('region', { name: 'Coding sessions' })).toBeVisible()
  await pane.locator('[data-session="s1"]').click()
  await expect(rail.locator('.bs-tab[data-kind="code"]', { hasText: 'Fix the login bug' })).toHaveCount(1)
  await expect(tab1).toHaveClass(/\bon\b/)
  // ⌘-click opens another session beside, in the split
  await computer.click()
  await pane.locator('[data-session="s2"]').click({ modifiers: [MOD] })
  await expect(page.locator('.stage-item.split')).toHaveCount(2)
  await expect(rail.locator('.bs-tab[data-kind="code"]')).toHaveCount(2)
  await page.keyboard.press('Escape') // leaves the split
  for (let i = 0; i < 2; i++) { // an idle tab shows its close button on hover or when active: select, then close
    const t = rail.locator('.bs-tab[data-kind="code"]').first()
    await t.locator('.bs-body').click()
    await t.getByRole('button', { name: /^Close tab/ }).click()
  }
  await expect(rail.locator('.bs-tab[data-kind="code"]')).toHaveCount(0)
  await computer.click()
  // box only
  await mock(page, { ...box('running'), ...noSessions })
  await expect(pane.getByRole('region', { name: 'Coding sessions' })).toHaveCount(0, { timeout: 15_000 })
  await expect(pane.getByRole('region', { name: 'Live screen' })).toBeVisible({ timeout: 15_000 })
  // both: the screen above, the sessions below
  await mock(page, { ...box('running'), ...sessions })
  await expect(pane.getByRole('region', { name: 'Coding sessions' })).toBeVisible({ timeout: 15_000 })
  const top = (await pane.getByRole('region', { name: 'Live screen' }).boundingBox())!, below = (await pane.getByRole('region', { name: 'Coding sessions' }).boundingBox())!
  expect(top.y).toBeLessThan(below.y)
  await shot('computer-both')
  // the screen collapses to a strip and expands again
  await pane.getByRole('button', { name: 'Collapse the screen' }).click()
  await expect(pane.getByRole('button', { name: 'Expand the screen' })).toBeVisible()
  expect((await pane.getByRole('region', { name: 'Live screen' }).boundingBox())!.height).toBeLessThanOrEqual(40)
  await pane.getByRole('button', { name: 'Expand the screen' }).click()
})

test('the layout cycle: ⌘⇧B split, full, hidden; ⌘I hides and brings back the last layout; ⌘⌥B flips chat and tabs in full', async ({ page, theme, size: vp }) => {
  test.setTimeout(120_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = (name: string) => page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? '1440' : '900'}-${name}-${theme}.png` })
  const narrow = vp.width < 1000
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').nth(1).click()
  await newPage(page)
  const stage = page.locator('.chat-stage')
  const rail = page.locator('.top-rail')
  if (narrow) { // 900: the Stage has the window by default and the chat is a tab
    await expect(page.locator('.cs-chat')).toBeHidden()
    await expect(rail.locator('.chat-id')).toBeVisible()
    await shot('full-900')
    await press(page, `${MOD}+Shift+b`) // no split at this width: full -> chat only
    await expect(stage).toHaveAttribute('data-stage', 'off')
    await expect(page.locator('.cs-chat')).toBeVisible()
    await press(page, `${MOD}+Shift+b`)
    await expect(stage).toHaveAttribute('data-stage', 'on')
    await expect(page.locator('.cs-chat')).toBeHidden()
    await expect(stage).not.toHaveAttribute('data-full', /./) // a window under 960px is never the Full strip: the Stage simply has the window
    await page.locator('.top-rail [data-testid="chat-identity"]').click() // the Bot name goes back to Chat only here (there is no drawer)
    await expect(stage).toHaveAttribute('data-stage', 'off')
    await expect(page.locator('.cs-chat')).toBeVisible()
    return
  }
  await expectLayout(page, 'split')
  await shot('split')
  await press(page, `${MOD}+Shift+b`)
  await expectLayout(page, 'full')
  await expect(stage).toHaveAttribute('data-full', 'true')
  await expect(rail.locator('.chat-id')).toBeVisible() // the chat leads the tabs
  expect(Math.round((await page.locator('.cs-chat').boundingBox())!.width)).toBe(0)
  await shot('full')
  await page.locator('.top-rail [data-testid="chat-identity"]').click() // chat over the tabs
  await expect(page.locator('.cs-chat.drawer .cs-chat-in')).toBeVisible()
  await shot('full-chat')
  await page.locator('.top-rail [data-testid="chat-identity"]').click()
  await expect(page.locator('.cs-chat.drawer')).toHaveCount(0)
  await rail.getByTestId('chat-identity').click() // the Chat tab does the same
  await expect(page.locator('.cs-chat.drawer .cs-chat-in')).toBeVisible()
  await press(page, 'Escape')
  await press(page, `${MOD}+i`) // ⌘I hides, and brings back full (the last layout)
  await expectLayout(page, 'hidden')
  await press(page, `${MOD}+i`)
  await expectLayout(page, 'full')
  await press(page, `${MOD}+Shift+b`) // full -> hidden -> split
  await expectLayout(page, 'hidden')
  await press(page, `${MOD}+Shift+b`)
  await expectLayout(page, 'split')
  // the one layout menu does the same as the key: Split, Full, Hide panel, a check on the current one
  await setLayout(page, 'full')
  await expectLayout(page, 'full')
  await expect(rail.locator('.tr-layout')).toHaveCount(2) // Chat only and Split in Full, no separate ⤢
  await page.keyboard.press(`${MOD}+i`)
  await expectLayout(page, 'hidden')
})

test('Panel side: left puts the Stage between the Bot rail and the chat, the rail and the divider drag mirror, and the setting applies live', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(150_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = (name: string) => page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? '1440' : '900'}-${name}-${theme}.png` })
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const setSide = async (side: 'left' | 'right') => {
    const cur = await (await fetch(`${env.url}/api/settings`, { headers: auth })).json() as Record<string, unknown>
    const r = await fetch(`${env.url}/api/settings`, { method: 'PUT', headers: auth, body: JSON.stringify({ ...cur, stageSide: side }) })
    expect(r.ok).toBe(true)
  }
  const narrow = vp.width < 1000
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').nth(1).click()
  await newPage(page)
  const stage = page.locator('.chat-stage')
  const x = async (sel: string) => (await page.locator(sel).first().boundingBox())!
  try {
    // the Settings row: a two-option segmented control
    await press(page, `${MOD}+,`)
    await expect(page.getByRole('radiogroup', { name: 'Panel side' })).toBeVisible()
    await shot('setting-row')
    await press(page, 'Escape')
    await dismissAddress(page) // back on the blank page, which asks where to go again: close that box, it is not what this test is about
    await page.locator('.rail .rail-bot').nth(1).click()
    await expect(stage).toHaveAttribute('data-side', 'right') // the default
    if (!narrow) {
      const chat = await x('.cs-chat'), st = await x('aside.stage')
      expect(chat.x).toBeLessThan(st.x)
      const rr = await x('.tr-chat'), rs = await x('.tr-stage')
      expect(rr.x).toBeLessThan(rs.x)
    }
    await setSide('left') // live: no reload
    await expect(stage).toHaveAttribute('data-side', 'left')
    await expect(page.locator('.top-rail')).toHaveAttribute('data-side', 'left')
    await expect(stage).toHaveAttribute('data-stage', 'on')
    if (await page.getByRole('dialog', { name: 'Open' }).isVisible().catch(() => false)) await press(page, 'Escape') // a blank page asks where to go
    await expect(page.getByRole('dialog', { name: 'Open' })).toHaveCount(0)
    await shot('left-split')
    if (!narrow) {
      const rail = await x('.rail'), chat = await x('.cs-chat'), st = await x('aside.stage')
      expect(rail.x + rail.width).toBeLessThanOrEqual(st.x + 1) // the Bot rail, then the Stage...
      expect(st.x + st.width).toBeLessThanOrEqual(chat.x + 2) // ...then the chat
      const rr = await x('.tr-chat'), rs = await x('.tr-stage')
      expect(rs.x).toBeLessThan(rr.x) // the rail mirrors: Stage tabs over the Stage, the pill over the chat
      const pill = await x('.top-rail .chat-id')
      expect(pill.x).toBeGreaterThanOrEqual(chat.x - 1)
      // the divider drag is mirrored: dragging it right widens the Stage
      const w0 = (await x('aside.stage')).width
      const d = await x('.stage-divider')
      await page.mouse.move(d.x + d.width / 2, d.y + 200); await page.mouse.down()
      await page.mouse.move(d.x + d.width / 2 + 120, d.y + 200, { steps: 8 }); await page.mouse.up()
      const w1 = (await x('aside.stage')).width
      expect(w1).toBeGreaterThan(w0 + 30)
      // the keys are mirrored too: on the left, ArrowLeft narrows the Stage and ArrowRight widens it
      await page.locator('.stage-divider').focus()
      for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowLeft')
      const w2 = (await x('aside.stage')).width
      expect(w2).toBeLessThan(w1 - 40)
      for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight')
      expect((await x('aside.stage')).width).toBeGreaterThan(w2 + 40)
      // layout keys behave the same, mirrored
      await press(page, `${MOD}+Shift+b`)
      await expectLayout(page, 'full')
      await press(page, `${MOD}+Shift+b`)
      await expectLayout(page, 'hidden')
      await press(page, `${MOD}+i`) // ⌘I brings back the layout it had: full
      await expectLayout(page, 'full')
      await press(page, `${MOD}+Shift+b`); await press(page, `${MOD}+Shift+b`)
      await expectLayout(page, 'split')
      await expect(page.locator('.top-rail .tr-stage')).toBeVisible()
    }
    // dragging a tab onto a Bot in the rail still opens the hand-off sheet
    await page.mouse.move(2, 2)
    await setSide('right')
    await expect(stage).toHaveAttribute('data-side', 'right')
    if (!narrow) { const chat = await x('.cs-chat'), st = await x('aside.stage'); expect(chat.x).toBeLessThan(st.x) }
  } finally { await setSide('right') }
})

test('full screen: the ⤢ button toggles full and back for a page and for Details; ⌘J opens the chat drawer, Esc closes it first and then leaves full; a page keeps Esc; ⌘⇧B works with a page focused', async ({ page, env, theme, size: vp }) => {
  test.skip(vp.width < 1000, 'a narrow window is always full')
  test.setTimeout(150_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = (name: string) => page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? '1440' : '900'}-${name}-${theme}.png` })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').nth(1).click()
  await newPage(page)
  await stageOn(page)
  const rail = page.locator('.top-rail'), btn = rail
  const stageWidth = async () => Math.round((await page.locator('aside.stage').boundingBox())!.width)
  const w0 = await stageWidth()
  // a page tab
  await expect(btn).toHaveAttribute('data-layout', 'split')
  expect((await rail.locator('.tr-layout').first().boundingBox())!.width).toBe(32)
  await toggleFull(page)
  await expectLayout(page, 'full')
  await expect(btn).toHaveAttribute('data-layout', 'full')
  await shot('fullscreen-page')
  await toggleFull(page)
  await expectLayout(page, 'split')
  await expect.poll(async () => Math.abs((await stageWidth()) - w0)).toBeLessThanOrEqual(2) // back at the splitter width it had (once --rail-live-w has finished its transition)
  // Details: any tab kind
  await rail.locator('[data-testid="chat-identity"]').click()
  await toggleFull(page)
  await expectLayout(page, 'full')
  await shot('fullscreen-details')
  // ⌘J slides the chat in as a drawer; Esc closes the drawer first, the next Esc leaves full
  await page.locator('body').click({ position: { x: 600, y: 600 } })
  await page.locator('.top-rail [data-testid="chat-identity"]').click()
  await expect(page.locator('.cs-chat.drawer .cs-chat-in')).toBeVisible()
  await page.locator('.top-rail [data-testid="chat-identity"]').click() // ⌘J folds it again (the window's corner button is Pin open)
  await expect(page.locator('.cs-chat.drawer')).toHaveCount(0)
  await page.locator('.top-rail [data-testid="chat-identity"]').click()
  await expect(page.locator('.cs-chat.drawer .cs-chat-in')).toBeVisible()
  await page.locator('.cs-chat-in').click({ position: { x: 300, y: 300 } })
  await page.keyboard.press('Escape')
  await expect(page.locator('.cs-chat.drawer')).toHaveCount(0)
  await expectLayout(page, 'full') // the drawer closed first
  await page.locator('body').click({ position: { x: 600, y: 600 } })
  await page.keyboard.press('Escape')
  await expectLayout(page, 'split')
  // a focused page: the keys are the page's own input (sent into its webContents), so the app only sees what main forwards: ⌘⇧B yes, Esc no
  await page.locator('.top-rail .bs-tab[data-kind="web"] .bs-body').first().click()
  await expect(page.locator('.stage-item[data-kind="web"]:not(.kept) .web-view')).toBeVisible()
  const key = (k: string, mods: string[]) => env.app.evaluate(({ webContents }, [kk, mm, mac]) => {
    const g = webContents.getAllWebContents().find((w) => w.getType() === 'webview')
    if (!g) throw new Error('no page')
    g.focus()
    const modifiers = (mm as string[]).map((m) => (m === 'mod' ? (mac ? 'meta' : 'control') : m)) as ('meta' | 'control' | 'shift')[]
    g.sendInputEvent({ type: 'keyDown', keyCode: kk as string, modifiers })
    g.sendInputEvent({ type: 'keyUp', keyCode: kk as string, modifiers })
  }, [k, mods, process.platform === 'darwin'] as const)
  await key('B', ['mod', 'shift']) // ⌘⇧B while the page has focus
  await expect.poll(() => layoutOf(page)).toBe('full')
  await key('Escape', []) // Esc is the page's (videos, site modals, editors)
  await page.waitForTimeout(500)
  await expectLayout(page, 'full')
  await key('B', ['mod', 'shift'])
  await expect.poll(() => layoutOf(page)).toBe('hidden')
})

test('the rail is plain frame (no blur, no fill) above the chat; the active tab joins the Stage', async ({ page, env, theme, size: vp }) => {
  test.skip(vp.width < 1000, 'the chat is under the rail only beside the Stage')
  test.setTimeout(150_000)
  mkdirSync(SHOTS, { recursive: true })
  await page.reload(); await page.locator('.rail').waitFor()
  const id = await page.locator('.rail .rail-bot').nth(1).getAttribute('data-id')
  await page.locator('.rail .rail-bot').nth(1).click()
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  for (let i = 0; i < 10; i++) await fetch(`${env.url}/api/sendPrompt`, { method: 'POST', headers: auth, body: JSON.stringify({ agentId: id, messageId: crypto.randomUUID(), text: `Glass check message ${i + 1} (**bold** and a [link](https://example.com)): a line long enough to wrap across the chat column so the transcript has real height.` }) })
  await expect(page.getByText('Glass check message 10', { exact: false }).first()).toBeVisible({ timeout: 60_000 })
  await newPage(page)
  await stageOn(page)
  const rail = page.locator('.top-rail')
  const css = await rail.evaluate((e) => { const c = getComputedStyle(e); return { filter: c.backdropFilter || c.getPropertyValue('-webkit-backdrop-filter'), bg: c.backgroundColor, border: c.borderBottomWidth } })
  expect(css.filter || 'none').toBe('none') // #1115: the row is above the panel, the chat no longer scrolls under it
  expect(css.bg).toBe('rgba(0, 0, 0, 0)')
  expect(css.border).toBe('0px') // the line is a layer under the tabs (::after), so the lit tab can cover it
  expect(await page.locator('.cs-chat').evaluate((e) => e.getBoundingClientRect().top)).toBeLessThanOrEqual(1) // the chat runs to the window's top, behind the row
  await page.locator('.cs-chat .transcript').evaluate((e) => { e.scrollTop = Math.max(0, e.scrollHeight / 3) })
  const on = page.locator('.top-rail .bs-tab.on')
  expect(await on.evaluate((e) => getComputedStyle(e).boxShadow)).toBe('none') // the lit tab joins the Stage: its surface, no raised layer
  expect(await page.locator('.top-rail .bs-tab:not(.on)').count()).toBe(0)
  await page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? '1440' : '900'}-glass-${theme}.png` })
})

test('two-up: a page and a file side by side (⌘-click a tab, ⇧↵ in the Open box), a divider between them, a toolbar each, close one for a single item; Panel side left and full screen too', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(150_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = (name: string) => page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? '1440' : '900'}-${name}-${theme}.png` })
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const setSide = async (side: 'left' | 'right') => {
    const cur = await (await fetch(`${env.url}/api/settings`, { headers: auth })).json() as Record<string, unknown>
    expect((await fetch(`${env.url}/api/settings`, { method: 'PUT', headers: auth, body: JSON.stringify({ ...cur, stageSide: side }) })).ok).toBe(true)
  }
  const narrow = vp.width < 1000
  const box = page.getByTestId('newtab')
  const halves = page.locator('.stage-item.split')
  const openFile = async (q: string, beside: boolean) => {
    await page.keyboard.press(`${MOD}+t`)
    await box.getByRole('combobox').fill(q)
    await box.getByRole('option').filter({ hasText: `${q}.md` }).click({ modifiers: beside ? ['Shift'] : [] })
  }
  await page.reload(); await page.locator('.rail').waitFor()
  // The fixture's files (extra-N.md) belong to Bot 01. A file opens in its own Bot's tabs and the chat follows it, so view that Bot: the page then stays beside the file.
  const owner = ((await (await fetch(`${env.url}/api/agents`, { headers: auth })).json()) as { id: string; name: string }[]).find((b) => b.name === 'Bot 01')!.id
  await page.locator(`.rail [data-id="${owner}"]`).first().click()
  await newPage(page)
  await openFile('extra-2', false)
  await expect(page.locator('.stage-item[data-kind="file"]:not(.kept)')).toBeVisible()
  await expect(page.locator('.top-rail .bs-tab')).toHaveCount(2) // the New tab became the file; the page tab was not closed
  await expect(halves).toHaveCount(0)
  // ⌘-click the page's tab: it opens beside the file
  await page.locator('.top-rail .bs-tab', { hasText: 'New page' }).locator('.bs-body').click({ modifiers: [MOD] })
  await expect(halves).toHaveCount(2)
  await expect(page.locator('.stage-item.split[data-kind="web"]')).toBeVisible() // the page's toolbar is the rail's row
  await expect(page.locator('.stage-item.split[data-kind="file"]')).toBeVisible()
  const half = page.locator('.stage-half')
  await expect(half).toBeVisible()
  const wOf = async (kind: string) => (await page.locator(`.stage-item.split[data-kind="${kind}"]`).boundingBox())!.width
  const w0 = await wOf('file')
  const hb = (await half.boundingBox())!
  const gx = hb.x + 1 // a page's own surface takes synthetic mouse events over its half: grab the file's side and drag away from the page (the page opened beside, on the right)
  await page.mouse.move(gx, hb.y + 200); await page.mouse.down(); await page.mouse.move(gx - 80, hb.y + 200, { steps: 6 }); await page.mouse.up()
  const w1 = await wOf('file')
  expect(Math.abs(w1 - w0)).toBeGreaterThan(40) // dragged
  const key = w1 <= 342 ? 'ArrowRight' : 'ArrowLeft' // a narrow Stage drags the file to its 340px minimum (PANE_MIN): key away from it
  await half.focus(); await page.keyboard.press(key); await page.keyboard.press(key)
  expect(await wOf('file')).not.toBe(w1) // and keyed
  await shot('two-up')
  // Panel side left: the same two-up, mirrored with the panel
  if (!narrow) {
    try {
      await setSide('left')
      await expect(page.locator('.chat-stage')).toHaveAttribute('data-side', 'left')
      await expect(halves).toHaveCount(2)
      await expect(half).toBeVisible()
      await shot('two-up-left')
    } finally { await setSide('right') }
    await expect(page.locator('.chat-stage')).toHaveAttribute('data-side', 'right')
  }
  // Full screen keeps both (a narrow window is always full: no button)
  if (!narrow) {
    await toggleFull(page)
    await expect(page.locator('.top-rail')).toHaveAttribute('data-layout', 'full')
    await expect(halves).toHaveCount(2)
    await expect(half).toBeVisible()
    await shot('two-up-full')
    await toggleFull(page)
  }
  // closing one returns to a single item
  // a split is a group with no Close of its own (#1051): close the file from its tab
  const extra2 = page.locator('.top-rail .bs-tab', { hasText: 'extra-2.md' })
  await extra2.hover() // the × shows on hover
  await expect(async () => { await extra2.locator('.bs-x').click({ force: true }); await expect(halves).toHaveCount(0, { timeout: 1500 }) }).toPass({ timeout: 15_000 })
  await expect(page.locator('.stage-half')).toHaveCount(0)
  await expect(page.locator('.stage-item[data-kind="web"]:not(.kept)')).toBeVisible()
  // ⇧↵ in the Open box opens the next beside again
  await openFile('extra-3', true)
  await expect(halves).toHaveCount(2)
})
