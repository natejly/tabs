import { expect, test } from '../fixtures'
import { createServer, type Server } from 'node:http'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { gotoUrl } from '../stage'
import { windowRect } from '../../src/renderer/src/lib/dockChat'

// Full layout: the chat is a tab on the Stage's right edge (the selected Bot); hover or click opens the real chat as a floating window beside it. Local fixture page and the scripted model only.
const SHOTS = '/Users/natejly/Desktop/personal-agent/app/.claude/worktrees/qa-shots/split-headers-pill-outside'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
let srv: Server, base = ''
test.beforeAll(async () => {
  srv = createServer((_q, res) => { res.setHeader('content-type', 'text/html'); res.end('<!doctype html><title>Pill Fixture</title><body style="margin:0;background:#cfe;min-height:100vh;font:20px sans-serif"><h1>Pill Fixture</h1><button style="position:fixed;bottom:8px;left:50%">page control</button>') })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/`
})
test.afterAll(() => { srv.close() })

test('full layout: right-edge tab, hover-open, real chat in a floating window, Esc collapses, leaving full returns the chat', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(180_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = (n: string) => page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? 'large' : 'small'}-${theme}-${n}.png` })
  const before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), fphold: { match: 'fp hold', reply: 'held reply', tool: '', input: {}, holdMs: 30000 }, fppush: { match: 'fp dangerous push', tool: 'box_shell', input: { command: 'git push --force origin main' } } }))
  try {
    await page.reload(); await page.locator('.rail').waitFor()
    await page.locator('.rail .rail-bot').nth(10).click()
    await page.keyboard.press(`${MOD}+t`)
    { const f = page.getByTestId('newtab').getByRole('combobox'); await f.fill('about:blank'); await f.press('Enter') }
    await gotoUrl(page, base)
    await expect(page.locator('.bs-tab', { hasText: 'Pill Fixture' })).toBeVisible()
    await page.getByTestId('fullscreen').click()
    const pill = page.getByTestId('full-pill')
    if (vp.width < 1000) { await expect(pill).toHaveCount(0); return } // a narrow window: the Stage already has the window, the Bot pill in the rail is the way back
    await expect(pill).toBeVisible()
    const stage = (await page.locator('aside.stage').boundingBox())!
    const db = (await page.getByTestId('full-dock').boundingBox())!
    expect(Math.abs(db.x + db.width - (stage.x + stage.width))).toBeLessThan(2) // flush with the right edge
    { const w = windowRect(stage.height), p = (await pill.boundingBox())! // the tab is centred on where the window opens
      expect(Math.abs(p.y + p.height / 2 - (stage.y + w.top + w.height / 2))).toBeLessThan(3) }
    await shot('pill-idle')

    // a working run: avatar and a status dot in the tab, no text line
    const webview = page.locator('webview:visible').first()
    const wv0 = await webview.boundingBox()
    await page.evaluate(() => { (window as unknown as { __q: number }).__q = 1 })
    const id = (await page.locator('.rail .rail-bot').nth(10).getAttribute('data-id'))!
    const call = (p: string, body: unknown) => fetch(env.url + p, { method: 'POST', headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    await call('/api/sendPrompt', { agentId: id, messageId: crypto.randomUUID(), text: 'fp hold please' })
    await expect(pill.locator('.crewmate')).toBeVisible()
    await expect(pill).toHaveAttribute('aria-label', /Thinking|Working|./, { timeout: 20_000 })
    await expect(pill.locator('.fd-line')).toHaveCount(0)
    await expect(pill.locator('.fd-dot')).toBeVisible()
    await shot('pill-working')

    // hover: the real chat opens after a short rest on the tab, and folds again a moment after the pointer leaves
    const win = page.locator('.cs-chat.strip.drawer .cs-chat-in')
    await page.mouse.move(0, 0)
    { const b = (await pill.boundingBox())!, cx = b.x + b.width / 2, cy = b.y + b.height / 2
      await page.mouse.move(cx - 200, cy, { steps: 8 }); await page.mouse.move(cx, cy, { steps: 8 }) } // a real approach and rest, not element.hover()
    await expect(win).toBeVisible()
    // hover highlights the whole tab: the concave joins take the tile's hover colour too
    { const bg = (e: string) => pill.evaluate((n, pe) => getComputedStyle(n.parentElement!, pe).backgroundColor, e)
      const tile = await pill.evaluate((n) => getComputedStyle(n).backgroundColor)
      expect(await bg('::before')).toBe(tile); expect(await bg('::after')).toBe(tile) }
    await expect.poll(async () => (await win.boundingBox())?.width ?? 0).toBeGreaterThan(300) // the window has its real size (it was 2px wide once)
    await expect.poll(() => win.evaluate((e) => getComputedStyle(e).clipPath)).toBe('none') // and the open morph has ended unclipped
    { const t = (await page.locator('.top-rail').boundingBox())!; await page.mouse.move(t.x + 200, t.y + t.height / 2, { steps: 6 }) } // off the tab onto the host chrome (a page, being another process, sends the host no pointer events at all, so it cannot be the target of this check)
    await expect(page.locator('.cs-chat.strip.drawer')).toHaveCount(0)
    await page.mouse.move(0, 0)

    // click: the real chat stays (a click-opened chat does not fold on pointer leave), composer focused
    await pill.click()
    await expect(win).toBeVisible()
    await expect(win.locator('.msg, .bubble').filter({ hasText: 'fp hold please' }).first()).toBeVisible()
    await expect(win.locator('.activity-line, .status-wrap').first()).toBeVisible({ timeout: 20_000 })
    const area = win.getByRole('textbox', { name: 'Message' })
    await expect(area).toBeFocused({ timeout: 5000 })
    expect(await webview.boundingBox()).toEqual(wv0) // the page is not resized by the window
    await shot('expanded')

    // the window grows from the tab outward (up, down, left); Expand makes it a docked full-height sidebar (the Stage shrinks), and it survives Esc and outside presses until collapsed
    { const w = (await win.boundingBox())!, st = (await page.locator('aside.stage').boundingBox())!, p = (await pill.boundingBox())!
      expect(Math.abs(w.x + w.width - (st.x + st.width))).toBeLessThan(2); expect(Math.abs(w.y + w.height / 2 - (p.y + p.height / 2))).toBeLessThan(3); expect(st.y + st.height - (w.y + w.height)).toBeLessThan(40); expect(w.height).toBeLessThan(st.height - 100) // grown from the tab: flush right, centred on the tab, bottom at the Stage's bottom
      await win.getByTestId('chat-expand').click()
      await expect(page.locator('.cs-chat.strip.expanded')).toBeVisible()
      await expect(pill).toHaveCount(0)
      const st2 = (await page.locator('aside.stage').boundingBox())!, w2 = (await win.boundingBox())!, body = (await page.locator('.cs-body').boundingBox())!
      expect(st2.width).toBeLessThan(st.width - 300); expect(Math.abs(w2.height - body.height)).toBeLessThan(2); expect(Math.abs(w2.x + w2.width - (body.x + body.width))).toBeLessThan(2)
      await page.keyboard.press('Escape'); await page.mouse.click(wv0!.x + 40, wv0!.y + 40)
      await expect(win).toBeVisible()
      const sb = (await win.boundingBox())!
      
      await win.getByTestId('chat-expand').click()
      await expect(page.locator('.cs-chat.strip.expanded')).toHaveCount(0)
      await expect(pill).toBeVisible()
      await expect(win).toBeVisible()
      expect((await page.locator('aside.stage').boundingBox())!.width).toBeGreaterThan(st2.width + 300)
      // leaving full from the expanded sidebar restores the normal chat too
      await win.getByTestId('chat-expand').click(); await expect(page.locator('.cs-chat.strip.expanded')).toBeVisible()
      await page.getByTestId('fullscreen').click()
      await expect(page.locator('.cs-chat:not(.strip)')).toBeVisible()
      expect(await page.locator('.cs-chat:not(.strip)').evaluate((e) => (e as HTMLElement).style.width)).toBe('')
      await page.getByTestId('fullscreen').click()
      await expect(page.locator('.cs-chat.strip.expanded')).toBeVisible() // remembered
      await page.getByTestId('chat-expand').click()
      await expect(pill).toBeVisible()
      await page.keyboard.press('Escape'); await expect(page.locator('.cs-chat.strip.drawer')).toHaveCount(0)
      await pill.click(); await expect(win).toBeVisible()
    }

    // an approval raised while expanded is the real card; then collapse and see the badge
    await area.fill('fp dangerous push'); await area.press('Enter')
    await expect(win.locator('.approval.pending')).toBeVisible({ timeout: 60_000 })
    await page.keyboard.press('Escape')
    await expect(page.locator('.cs-chat.strip.drawer')).toHaveCount(0)
    await expect(pill.getByTestId('full-pill-count')).toHaveText('1')
    await shot('pill-approval')
    await pill.click()
    await page.mouse.move(wv0!.x + 60, wv0!.y + 60) // click-opened: stays
    await expect(win).toBeVisible()
    await win.locator('.approval.pending').getByRole('button', { name: /^Not now/ }).click()
    await expect(win.locator('.approval.pending')).toHaveCount(0)
    await page.keyboard.press(`${MOD}+j`) // ⌘J toggles too
    await expect(page.locator('.cs-chat.strip.drawer')).toHaveCount(0)
    expect(await webview.boundingBox()).toEqual(wv0)

    // a press outside the window folds it; a press inside (or on its menu) does not
    await pill.click()
    await expect(win).toBeVisible()
    await expect(area).toBeFocused() // the morph has ended
    await win.locator('.bub-user').filter({ hasText: 'fp hold please' }).first().click({ force: true })
    await area.click()
    await expect(win).toBeVisible()
    await win.locator('.mp-trigger').click() // a portaled popover belongs to the window: pressing in it keeps it open
    const pop = page.locator('[role="menu"], [role="listbox"], [role="dialog"]').first()
    await expect(pop).toBeVisible()
    await pop.click({ position: { x: 4, y: 4 } })
    await expect(win).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(pop).toHaveCount(0)
    await expect(win).toBeVisible()
    await page.mouse.click(wv0!.x + 40, wv0!.y + 40) // on the page itself (a webview swallows the press)
    await expect(page.locator('.cs-chat.strip.drawer')).toHaveCount(0)
    await expect(pill).toBeVisible()
    await shot('pill-after-outside-click')
    await pill.click()
    await expect(win).toBeVisible()
    await page.locator('.top-rail').click({ position: { x: 4, y: 4 } }) // and on the host chrome
    await expect(page.locator('.cs-chat.strip.drawer')).toHaveCount(0)
    await page.keyboard.press(`${MOD}+j`); await expect(win).toBeVisible()
    await page.keyboard.press('Escape'); await expect(page.locator('.cs-chat.strip.drawer')).toHaveCount(0)

    // leaving full with the chat open: the dock's close morph must not leave the docked chat clipped or blank
    await pill.click(); await expect(win).toBeVisible()
    await page.getByTestId('fullscreen').click()
    // leaving full: the normal side-by-side chat, no pill
    await expect(page.getByTestId('full-dock')).toHaveCount(0)
    await expect(page.locator('.cs-chat:not(.strip)')).toBeVisible()
    await expect(page.locator('.cs-chat').getByText('fp dangerous push').first()).toBeVisible()
  } finally { writeFileSync(env.fakeScript, before) }
})

test('full layout with a split: the tab and window sit above both panes, the sidebar shrinks the whole split, collapse and leaving full restore it', async ({ page, size: vp }) => {
  test.setTimeout(180_000)
  if (vp.width < 1000) return
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').nth(10).click()
  await page.keyboard.press(`${MOD}+t`); await gotoUrl(page, base)
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.keyboard.press(`${MOD}+t`); await expect(page.getByTestId('newtab')).toBeVisible()
  await gotoUrl(page, base + '?two')
  const chips = page.locator('.top-rail .bs-tab[data-kind="web"]')
  await expect(chips).toHaveCount(2)
  await chips.first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Split with current tab' }).click()
  const panes = page.locator('.stage-item.split')
  await expect(panes).toHaveCount(2)
  await page.getByTestId('fullscreen').click()
  const pill = page.getByTestId('full-pill'), win = page.locator('.cs-chat.strip.drawer .cs-chat-in')
  await expect(pill).toBeVisible()
  const rect = async (sel: string) => (await page.locator(sel).boundingBox())!
  const slot = (n: number) => `.stage-item.split[data-slot="${n}"]`
  const edges = async () => { const a = await rect(slot(0)), b = await rect(slot(1)), s = await rect('aside.stage'); return { a: a.width, b: b.width, right: b.x + b.width, stage: s.width } }
  const fits = async (n: number) => { await expect.poll(async () => { const p = await rect(slot(n)), v = await rect(`${slot(n)} .web-view`); return Math.abs(v.x - p.x) <= 2 && Math.abs(v.x + v.width - (p.x + p.width)) <= 2 && Math.abs(v.y + v.height - (p.y + p.height)) <= 2 }).toBe(true) }
  await fits(0); await fits(1)
  const e0 = await edges()
  // hover-open over the split: the divider and pages do not steal it
  const b = (await pill.boundingBox())!, cx = b.x + b.width / 2, cy = b.y + b.height / 2
  await page.mouse.move(cx - 200, cy, { steps: 8 }); await page.mouse.move(cx, cy, { steps: 8 })
  await expect(win).toBeVisible()
  await expect.poll(async () => (await win.boundingBox())?.width ?? 0).toBeGreaterThan(300)
  await win.getByTestId('chat-expand').click()
  await expect(page.locator('.cs-chat.strip.expanded')).toBeVisible()
  const e1 = await edges(), sb = await rect('.cs-chat.strip.expanded')
  expect(e1.stage).toBeLessThan(e0.stage - 300); expect(e1.a + e1.b).toBeLessThan(e0.a + e0.b - 300); expect(e1.right).toBeLessThanOrEqual(sb.x + 2)
  await fits(0); await fits(1) // both pages followed their panes
  // the divider still drags in the narrower split
  const div = page.locator('.stage-half'), d = (await div.boundingBox())!, body = await rect('.stage-body')
  await page.mouse.move(d.x + d.width / 2, d.y + d.height / 2); await page.mouse.down()
  await page.mouse.move(body.x + body.width * 0.35, d.y + 40, { steps: 6 }); await page.mouse.up()
  expect(Math.abs((await rect(slot(0))).width / body.width - 0.35)).toBeLessThan(0.04)
  await div.dblclick(); await fits(0); await fits(1)
  await win.getByTestId('chat-expand').click()
  await expect(page.locator('.cs-chat.strip.expanded')).toHaveCount(0)
  await expect.poll(async () => (await edges()).stage).toBeGreaterThan(e0.stage - 2)
  const e2 = await edges()
  expect(Math.abs(e2.a - e0.a)).toBeLessThan(3); expect(Math.abs(e2.b - e0.b)).toBeLessThan(3)
  await fits(0); await fits(1)
  await page.getByTestId('fullscreen').click() // leaving full: the split and the normal chat are back
  await expect(panes).toHaveCount(2); await expect(page.locator('.cs-chat:not(.strip)')).toBeVisible()
  await fits(0); await fits(1)
})
