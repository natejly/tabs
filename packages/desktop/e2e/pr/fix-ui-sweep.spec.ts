import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, SHOWN_CHAT } from '../fixtures'
import { gotoUrl, openNewTab, openSessionTab, openSessions } from '../stage'

/** While a turn runs, ⌘/Ctrl+Enter holds the message for later; a second one on the empty box sends it now. */
const sendNow = async (msg: import('@playwright/test').Locator) => {
  await msg.press('ControlOrMeta+Enter')
  if (await msg.page().getByTestId('ct-send-now').first().waitFor({ timeout: 3000 }).then(() => true, () => false)) await msg.press('ControlOrMeta+Enter')
}

// The Settings gear is drawn like its rail neighbours: same DuoIcon component, 2px stroke, no fill, no rail-ground cut-out.
{
  test('rail icons share one family', async ({ page }) => {
    await page.locator('.rail').waitFor()
    const icons = page.locator('.rail-nav svg.duo-icon')
    await expect(icons).toHaveCount(3)
    const info = await icons.evaluateAll((els) => els.map((svg) => ({
      box: svg.getAttribute('viewBox'),
      strokes: [...svg.querySelectorAll('[stroke]')].map((e) => e.getAttribute('stroke-width') ?? e.closest('[stroke-width]')?.getAttribute('stroke-width')),
      cutout: svg.outerHTML.includes('rail-ground'),
      color: getComputedStyle(svg).color,
    })))
    for (const i of info) { expect(i.box).toBe('0 0 22 22'); expect(i.strokes.every((s) => s === '2')).toBe(true); expect(i.cutout).toBe(false) }
    expect(new Set(info.map((i) => i.color)).size).toBe(1)
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await expect(page.locator('.rail-nav [aria-label="Settings"] svg.duo-icon, .rail-nav .rail-tile.active svg.duo-icon').first()).toBeVisible()
  })
}

// The Needs-you card's 3px bar is part of the card's own (rounded) background, not a ::before with a radius of its own that stuck out of the corner.
test('approval card bar follows the card corner', async ({ page }) => {
  await page.evaluate(() => { location.hash = '#chat-states' })
  await page.reload()
  const card = page.locator(`${SHOWN_CHAT} .approval.pending`).first()
  await card.waitFor()
  const r = await card.evaluate((e) => ({ img: getComputedStyle(e).backgroundImage, before: getComputedStyle(e, '::before').content, radius: getComputedStyle(e).borderTopLeftRadius }))
  expect(r.img).toContain('linear-gradient')
  expect(r.before).toBe('none')
  expect(r.radius).toBe('12px')
  await page.evaluate(() => { location.hash = '' })
  await page.reload()
})

// Onboarding's app cards: every built-in app shows a glyph, not the first letter of its name ("Your computer" had a bare Y, Phone notifications an info mark).
test('connect-apps cards use real icons', async ({ page, env, boot }) => {
  const call = (m: string, p: string, b?: unknown) => fetch(env.url + p, { method: m, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: b === undefined ? undefined : JSON.stringify(b) })
  await call('POST', '/api/onboarding/reset')
  await call('POST', '/api/onboarding/progress', { step: 'apps' })
  await boot()
  const dlg = page.getByRole('dialog', { name: 'Setup' })
  await expect(dlg.getByTestId('setup-apps')).toBeVisible()
  await expect(dlg.locator('.app-tile').nth(3)).toBeVisible() // the app list loads after the step opens
  const tiles = await dlg.locator('.app-tile').evaluateAll((els) => els.map((t) => ({ svg: !!t.querySelector('svg, img'), text: t.textContent })))
  expect(tiles.length).toBeGreaterThan(3)
  expect(tiles.filter((t) => !t.svg), JSON.stringify(tiles)).toEqual([])
  await call('POST', '/api/onboarding/complete')
})

// "More" on the approval card sized itself to 28px and its icon hung outside the card's content edge.
test('approval More button holds its icon and label', async ({ page }) => {
  await page.evaluate(() => { location.hash = '#chat-states' })
  await page.reload()
  const sum = page.locator(`${SHOWN_CHAT} .approval.pending .approval-more > summary`).first()
  await sum.waitFor()
  const r = await sum.evaluate((e) => ({ box: e.getBoundingClientRect().toJSON(), icon: e.querySelector('svg')!.getBoundingClientRect().toJSON(), label: e.querySelector('.approval-more-label')!.getBoundingClientRect().toJSON() }))
  expect(r.icon.left).toBeGreaterThanOrEqual(r.box.left)
  expect(r.label.right).toBeLessThanOrEqual(r.box.right + 0.5)
  await page.evaluate(() => { location.hash = '' })
  await page.reload()
})

// The top rail's layout buttons remount on every layout change: a keyboard user's focus must land on the next layout button, not fall to the page.
test('layout buttons keep keyboard focus after a switch', async ({ page }) => {
  await page.keyboard.press('ControlOrMeta+t') // a tab so the Stage has a layout to switch
  await page.getByTestId('newtab').waitFor()
  const btns = page.locator('.tr-right .tr-layout')
  await expect(btns.first()).toBeVisible()
  for (let i = 0; i < 2; i++) {
    const from = await page.evaluate(() => document.querySelector('.top-rail')!.getAttribute('data-layout'))
    await btns.first().press('Enter')
    await expect.poll(() => page.evaluate(() => document.querySelector('.top-rail')!.getAttribute('data-layout')), { message: 'the layout changed' }).not.toBe(from)
    await expect.poll(() => page.evaluate(() => !!document.activeElement?.classList.contains('tr-layout')), { message: 'focus stays on a layout button' }).toBe(true)
  }
})

// Chat-states gallery: the duration of a tool row never wraps ("2.4 / s"), and the coloured-bar cards draw the bar as an inset shadow their own corners clip (no border-left crescent).
test('tool row duration stays on one line; suggestion bar follows the card corner', async ({ page }) => {
  await page.evaluate(() => { location.hash = '#chat-states' })
  await page.reload()
  const dur = page.locator('.tool-head .hint.tnum').first()
  await dur.waitFor()
  const h = await dur.evaluate((e) => ({ box: e.getBoundingClientRect().height, line: parseFloat(getComputedStyle(e).lineHeight) }))
  expect(h.box).toBeLessThanOrEqual(h.line + 1)
  const card = page.locator('.suggestion').first()
  await card.scrollIntoViewIfNeeded()
  const s = await card.evaluate((e) => ({ left: getComputedStyle(e).borderLeftWidth, shadow: getComputedStyle(e).boxShadow }))
  expect(s.left).toBe('0px')
  expect(s.shadow, 'the edge is a shadow, which follows the corner (Liquid Glass: all round)').not.toBe('none')
  await page.evaluate(() => { location.hash = '' })
  await page.reload()
})

// Library toolbar: the four buttons share one row height and top edge (New note and New folder carried a stray top margin), and the category chips only show when they say more than the total.
test('library toolbar buttons line up', async ({ page }) => {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill('Bot 20')
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  const pane = page.getByRole('region', { name: 'Library files' })
  await expect(pane).toBeVisible()
  const boxes = await pane.getByRole('button', { name: /^(New note|New folder|Upload|Trash)$/ }).evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { t: Math.round(r.top), h: Math.round(r.height) } }))
  expect(boxes.length).toBe(4)
  expect(new Set(boxes.map((b) => b.t)).size, JSON.stringify(boxes)).toBe(1)
  expect(new Set(boxes.map((b) => b.h)).size, JSON.stringify(boxes)).toBe(1)
})

// The web tab's toolbar: Back points back (it once reused the right-pointing chevron Forward has). The ⋯ menu no longer repeats either.
test('web toolbar: Back and Forward icons differ', async ({ page }) => {
  const srv = createServer((_q, r) => { r.setHeader('content-type', 'text/html'); r.end('<title>t</title><p>hi</p>') })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  try {
    await openNewTab(page)
    await gotoUrl(page, `http://127.0.0.1:${(srv.address() as { port: number }).port}/`)
    const d = (name: string) => page.locator('.stage-item[data-kind="web"]:not(.kept) .wtb').getByRole('button', { name, exact: true }).locator('svg path').first().getAttribute('d')
    expect(await d('Back')).not.toBe(await d('Forward'))
  } finally { srv.close() }
})

// Round three. A web tab's context menu: "Hand to" leaves out the Bot that already holds the tab, and the address pill ellipsizes each part instead of cutting the host.
test('tab menu: Hand to excludes the tab owner; address pill parts ellipsize', async ({ page }) => {
  const srv = createServer((_q, r) => { r.setHeader('content-type', 'text/html'); r.end('<title>t</title><p>hi</p>') })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  try {
    await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill('Bot 06'); await page.keyboard.press('Enter')
    await openNewTab(page)
    await gotoUrl(page, `http://127.0.0.1:${(srv.address() as { port: number }).port}/`)
    const pill = await page.locator('.ab-shown > strong').first().evaluate((e) => getComputedStyle(e).textOverflow)
    expect(pill).toBe('ellipsis')
    await page.locator('.top-rail [role=tab]').last().click({ button: 'right' })
    const menu = page.getByRole('menu', { name: 'Tab menu' })
    await menu.getByRole('menuitem', { name: 'Hand to…' }).click()
    const hand = page.getByRole('menu', { name: 'Hand to' })
    await expect(hand.getByRole('menuitem', { name: /Bot 07/ })).toHaveCount(1)
    const items = await hand.getByRole('menuitem').allTextContents()
    expect(items.some((t) => /^\s*Bot 06\s*$/.test(t)), items.join('|')).toBe(false)
    await page.keyboard.press('Escape')
  } finally { srv.close() }
})

// A crew room with no messages says so; a routine report's title carries the app's clock icon, not the alarm emoji.
test('empty crew chat has a line; routine tag uses the clock icon', async ({ page, env }) => {
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const ids = ((await (await fetch(`${env.url}/api/agents`, { headers: auth })).json()) as { id: string; name: string }[]).filter((a) => /^Bot 1[5-8]$/.test(a.name)).map((a) => a.id)
  const crew = (await (await fetch(`${env.url}/api/crews`, { method: 'POST', headers: auth, body: JSON.stringify({ name: 'Quiet crew', memberIds: ids }) })).json()) as { id: string }
  try {
    await page.reload()
    await page.locator(`.rail [data-id="${crew.id}"]`).first().click()
    await expect(page.getByText('No messages yet')).toBeVisible()
  } finally { await fetch(`${env.url}/api/crews/${crew.id}`, { method: 'DELETE', headers: auth }) }
  const agents = (await (await fetch(`${env.url}/api/agents`, { headers: auth })).json()) as { id: string; currentSessionId: string }[]
  const bot = agents.find((a) => a.id === env.throwaway)!
  const entry = { seq: 1, updatedSeq: 1, entryId: 'rr1', agentId: bot.id, sessionId: bot.currentSessionId, createdAt: Date.now(), body: { kind: 'routine_report', routineId: 'r1', name: 'Morning brief', text: 'Three emails.', done: false } }
  await page.addInitScript(({ id, entry }) => {
    const orig = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url
      if (url.includes(`/api/agents/${id}/transcript`) && (init?.method ?? 'GET') === 'GET') return new Response(JSON.stringify({ entries: [entry] }), { status: 200, headers: { 'content-type': 'application/json' } })
      return orig(input, init)
    }
  }, { id: bot.id, entry })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${bot.id}"]`).first().click()
  const tag = page.locator(`${SHOWN_CHAT} .msg-tag`, { hasText: 'Morning brief' })
  await expect(tag).toBeVisible()
  await expect(tag.locator('svg')).toHaveCount(1)
  expect(await tag.innerText()).not.toContain('\u23F0')
})

// Coding session tab: renaming returns focus to the Rename button (Escape and Enter), and a helper row in the Sessions list is indented under its parent.
test.describe('coding session', () => {
  test.beforeEach(({}, info) => { for (const d of ['status of 404', 'status of 409']) info.annotations.push({ type: 'allow-console-error', description: d }) })
  const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
    const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
    return r.json() as Promise<any>
  }
  test.afterEach(async ({ env }) => { for (const s of await call(env, 'GET', '/api/claude-code/sessions')) if (s.live) await call(env, 'POST', `/api/claude-code/sessions/${s.id}/stop`).catch(() => {}) })
  test('rename focus return; helper row indented; Skip note says "Start a helper"', async ({ page, env }) => {
    test.setTimeout(120_000)
    const dir = join(mkdtempSync(join(tmpdir(), 'cc-ui-')), 'ui-repo'); mkdirSync(dir)
    for (const a of [['init', '-q', '-b', 'main'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', a, { cwd: dir })
    await call(env, 'POST', '/api/claude-code/repos', { path: dir })
    const parent = await call(env, 'POST', '/api/claude-code/sessions', { repoId: 'ui-repo', engine: 'claude-code', workspace: 'new', mode: 'skip', confirm: true, prompt: 'Parent task' })
    await openSessionTab(page, parent.id)
    const tab = page.getByTestId('code-session').last()
    await expect(tab.locator('.ct-scroll')).toContainText('Fake session: nothing ran.', { timeout: 20_000 })
    await tab.getByTestId('ct-title').click()
    await page.keyboard.press('Escape')
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('data-testid'))).toBe('ct-title')
    const msg = tab.getByLabel('Message to the session')
    await msg.fill('delegate Write the changelog entry'); await sendNow(msg)
    await expect(tab.locator('.ct-scroll')).toContainText('Skip permissions: Start a helper', { timeout: 30_000 })
    await expect(tab.locator('.ct-scroll')).not.toContainText('Mcp boathouse')
    await expect.poll(async () => (await call(env, 'GET', '/api/claude-code/sessions')).filter((s: any) => s.delegatedBy === parent.id).length, { timeout: 30_000 }).toBe(1)
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()); await page.locator('.ct-title, [data-testid=ct-title]').first().click() // leave the composer so Cmd+T reaches the app
    await expect(page.getByRole('tab', { name: /Fake helper/ })).toBeVisible({ timeout: 20_000 }) // the helper opens its own tab: let the strip settle before the New tab
    await expect(async () => { await openSessions(page) }).toPass({ timeout: 40_000 }) // the New tab re-renders while the helper's tab lands
    await expect(page.locator('.ss-tile').nth(1)).toBeVisible({ timeout: 20_000 }) // the list loads after the panel opens
    const pads = await page.locator('.ss-tile').evaluateAll((els) => els.map((e) => ({ helper: e.classList.contains('ss-helper'), pl: parseFloat(getComputedStyle(e).paddingLeft) })))
    const base = pads.find((p) => !p.helper)!.pl
    expect(pads.some((p) => p.helper && p.pl > base), JSON.stringify(pads)).toBe(true)
  })
})

// Details > This thread: the model/cost button never renders as a bare chevron.
test('thread cost button has a label or is hidden', async ({ page }) => {
  await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill('Bot 12'); await page.keyboard.press('Enter')
  await page.keyboard.press('ControlOrMeta+Shift+i')
  const wrap = page.locator('.wi-cost-wrap').first()
  await wrap.waitFor({ state: 'attached' })
  if (await wrap.isVisible()) expect((await page.locator('.wi-cost .truncate').first().innerText()).trim().length).toBeGreaterThan(0)
})
