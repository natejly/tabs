import { readFileSync, writeFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from '../fixtures'
import type { Page } from '@playwright/test'
import { shotPath } from '../shot'
import { dismissAddress } from '../stage'
import { openLibraryFile } from '../library'

const TSX = `import { Section } from 'boathouse/canvas'\nexport default function Canvas() {\n  return (<Section id="s1" title="Sunset tasks" />)\n}\n`
const TIME = /\b\d{1,2}:\d{2}\s?[AP]M\b/g

// Rule: every control appears once and the tab bar owns identity. A viewer in a Stage tab has no name, Close or Expand, and one More menu.
test('viewer in a Stage tab: one More button, one time, one full-screen toggle, pill shows the chat', async ({ page, env, boot, theme, size }) => {
  const tag = `${size.width > 1000 ? 'large' : 'small'}-${theme}`
  const shot = async (n: string) => { await page.waitForTimeout(500); await page.screenshot({ path: shotPath('viewer-header-minimal', `${tag}-${n}.png`) }) }
  const script = JSON.parse(readFileSync(env.fakeScript, 'utf8'))
  script['vh-create'] = { match: 'make the sunset canvas', tool: 'canvas_create', input: { title: 'Sunset', tsx: TSX } }
  writeFileSync(env.fakeScript, JSON.stringify(script, null, 2))
  await boot()
  await page.keyboard.press('ControlOrMeta+n'); await page.locator('.palette input').fill('Bot 02'); await page.keyboard.press('Enter')
  const box = page.locator('.composer textarea[placeholder^="Message Bot 02"]')
  await box.fill('make the sunset canvas'); await box.press('Enter')
  const card = page.locator('.transcript .canvas-card:has(iframe)').first()
  await expect(card).toBeVisible({ timeout: 30_000 })
  await card.getByRole('button', { name: 'Open in panel' }).click()
  const pane = page.locator('[aria-label="Bot 02 canvas"]')
  await expect(pane.locator('iframe.viewer-frame')).toBeVisible()
  const head = pane.locator('.viewer-head')

  // Header: no name, no Close, no Expand; one More; one time.
  await expect(head.getByRole('textbox', { name: 'File name' })).toHaveCount(0)
  await expect(head.getByRole('button', { name: 'Close', exact: true })).toHaveCount(0)
  await expect(head.getByRole('button', { name: /^(Expand|Restore)$/ })).toHaveCount(0)
  const more = head.getByRole('button', { name: 'More', exact: true })
  await expect(more).toHaveCount(1)
  await expect(more).toHaveAttribute('aria-haspopup', 'menu')
  await expect(more).toHaveAttribute('aria-expanded', 'false')
  expect(((await head.innerText()).match(TIME) ?? []).length, 'one time in the header').toBe(1)
  const headButtons = await head.getByRole('button').count()
  console.log(`header buttons after: ${headButtons}`)
  expect(headButtons).toBe(1)
  await shot('tab')

  // The menu holds what moved out of the row; reachable by keyboard.
  await more.focus(); await page.keyboard.press('Enter')
  await expect(more).toHaveAttribute('aria-expanded', 'true')
  const menu = page.getByRole('menu')
  for (const n of ['Download', 'Reload', 'Keep this updated', 'Pop out', 'Rename']) await expect(menu.getByRole('menuitem', { name: new RegExp(`^${n}`) }), n).toHaveCount(1)
  await shot('menu')
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)

  // A host that keeps the full header: the pop-out window still names the file.
  await more.click()
  const opened = env.app.waitForEvent('window', { timeout: 10_000 })
  await page.getByRole('menuitem', { name: /^Pop out/ }).click()
  const pop = await opened
  await pop.locator('.popout').waitFor()
  await expect(pop.locator('.viewer-head').getByRole('textbox', { name: 'File name' })).toHaveValue('Sunset')
  await pop.close()

  const narrow = (await page.locator('.chat-stage[data-narrow]').count()) > 0
  const rail = page.locator('.top-rail')
  if (!narrow) {
    await rail.getByRole('button', { name: 'Full screen', exact: true }).click()
    await expect(page.locator('.chat-stage[data-full]')).toHaveCount(1)
    const toggles = rail.locator('.tr-right').getByRole('button', { name: /full screen/i })
    await expect(toggles).toHaveCount(1)
    await expect(toggles).toHaveAttribute('aria-label', 'Exit full screen')
    await expect(rail.locator('.tr-layout')).toHaveCount(0) // a popped-out Full has no layout toggle (#1038)
    console.log(`top-bar right buttons in full screen after: ${await rail.locator('.tr-right').getByRole('button').count()}`)
  }
  await expect(head.getByRole('button', { name: /^(Expand|Restore|Close)$/ })).toHaveCount(0)
  await expect(head.getByRole('button', { name: 'More', exact: true })).toHaveCount(1)

  // Full screen: no Chat tab; the Bot pill brings the chat up, by click and by keyboard; its menu stays on right-click / ArrowDown.
  await expect(rail.getByRole('tab', { name: /^Chat/ })).toHaveCount(0)
  await expect(rail.locator('.tr-chat-tab')).toHaveCount(0)
  const pill = rail.getByRole('button', { name: /— show chat$/ })
  await expect(pill).toHaveCount(1)
  await expect(pill).toHaveAttribute('aria-haspopup', 'menu')
  await shot('full-before-pill')
  await pill.click()
  if (narrow) { // the Stage has the window: the chat comes back as the view, as the Chat tab did
    await expect(page.locator('.cs-chat')).toBeVisible()
    await shot('full-after-pill')
    return
  }
  await expect(page.locator('.cs-chat.drawer .cs-chat-in')).toBeVisible()
  await shot('full-after-pill')
  await page.keyboard.press('Escape') // the drawer covers the rail; Esc closes it
  await expect(page.locator('.cs-chat.drawer')).toHaveCount(0)
  await pill.focus(); await page.keyboard.press('Enter')
  await expect(page.locator('.cs-chat.drawer .cs-chat-in')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.cs-chat.drawer')).toHaveCount(0)
  await pill.focus(); await page.keyboard.press('Space')
  await expect(page.locator('.cs-chat.drawer .cs-chat-in')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.cs-chat.drawer')).toHaveCount(0)
  await pill.press('ArrowDown')
  await expect(page.getByRole('menu')).toBeVisible()
  await page.keyboard.press('Escape')
  await pill.click({ button: 'right' })
  await expect(page.getByRole('menu')).toBeVisible()
  await page.keyboard.press('Escape')
  if (!narrow) {
    await rail.getByRole('button', { name: 'Exit full screen', exact: true }).click()
    await expect(page.locator('.chat-stage[data-full]')).toHaveCount(0)
    await expect(rail.locator('.tr-chat-tab')).toHaveCount(0) // split view has the chat beside the Stage anyway
  }
})

/** The rendered colour at a CSS pixel (screenshot of 1px, first pixel of an 8-bit RGB(A) PNG: no filter can change a first pixel). */
async function pixel(page: Page, x: number, y: number): Promise<[number, number, number]> {
  const png = await page.screenshot({ clip: { x, y, width: 1, height: 1 } })
  let o = 8, idat = Buffer.alloc(0)
  while (o < png.length) { const n = png.readUInt32BE(o), t = png.toString('ascii', o + 4, o + 8); if (t === 'IDAT') idat = Buffer.concat([idat, png.subarray(o + 8, o + 8 + n)]); o += 12 + n }
  const raw = inflateSync(idat)
  return [raw[1]!, raw[2]!, raw[3]!]
}
const lum = ([r, g, b]: number[]) => { const f = (v: number) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }; return 0.2126 * f(r!) + 0.7152 * f(g!) + 0.0722 * f(b!) }
const contrast = (a: number[], b: number[]) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi! + 0.05) / (lo! + 0.05) }

const PANEL_PATH = 'M2.5 3h11v10h-11zM10 3v10' // icons.tsx `panel`
async function newPage(page: Page) {
  await page.keyboard.press('ControlOrMeta+t')
  const f = page.getByTestId('newtab').getByRole('combobox'); await f.fill('about:blank'); await f.press('Enter')
  await dismissAddress(page)
}

// One new-tab control (Open), right after the last tab, in every layout; the ⌘I button shows the panel icon when only the chat is shown.
test('Open follows the last tab in split, full, hidden and narrow; no separate +; panel icon when hidden', async ({ page, env, boot, theme, size }) => {
  const tag = `${size.width > 1000 ? 'large' : 'small'}-${theme}`
  const rail = page.locator('.top-rail')
  const open = rail.getByRole('button', { name: 'New tab', exact: true })
  await boot()
  await page.keyboard.press('ControlOrMeta+n'); await page.locator('.palette input').fill('Bot 02'); await page.keyboard.press('Enter')
  await newPage(page); await newPage(page)
  const layout = () => rail.getAttribute('data-layout')
  const check = async (name: string) => {
    await page.waitForTimeout(500)
    await expect(rail.locator('.bs-new')).toHaveCount(0)
    await expect(open).toHaveCount(1)
    await expect(open).toHaveAttribute('data-shortcut', 'thread')
    const o = (await open.boundingBox())!
    expect(o.x + o.width, `${name}: Open inside the window`).toBeLessThanOrEqual(page.viewportSize()?.width ?? 1e5)
    if ((await layout()) !== 'hidden') {
      // Open follows the last chip within a few px, or (chips overflowing) sits sticky at the scroller's edge.
      const g = await rail.locator('.bs-scroll').evaluate((sc) => ({ scrollRight: sc.getBoundingClientRect().right, lastRight: [...sc.querySelectorAll('.bs-tab')].at(-1)!.getBoundingClientRect().right }))
      const adjacent = o.x - g.lastRight >= 0 && o.x - g.lastRight <= 12, sticky = Math.abs(o.x + o.width - g.scrollRight) <= 3
      expect(adjacent || sticky, `${name}: Open sits right after the last tab (gap ${o.x - g.lastRight}, scroller edge ${g.scrollRight - o.x - o.width})`).toBe(true)
    }
    if ((await layout()) !== 'hidden') { // the active tab is one shape with the Stage: same surface, foot on the rail's bottom edge, no border
      const on = rail.locator('.bs-tab.on')
      await expect(on).toHaveCount(1)
      const j = await on.evaluate((t) => { const c = getComputedStyle(t), st = getComputedStyle(document.querySelector('.stage')!); return { bg: c.backgroundColor, stage: st.backgroundColor, bw: c.borderBottomWidth, bottom: t.getBoundingClientRect().bottom, rail: document.querySelector('.top-rail')!.getBoundingClientRect().bottom } })
      expect(j.bg, `${name}: tab background matches the Stage`).toBe(j.stage)
      expect(j.bw).toBe('0px')
      expect(Math.abs(j.bottom - j.rail), `${name}: tab foot meets the Stage`).toBeLessThanOrEqual(1)
      // Rendered colours: the bar (padding above the tab) against the lit tab. Dark needs a visible step (>= 1.15); the measured value is logged.
      const tb = (await on.boundingBox())!
      const bar = await pixel(page, tb.x + tb.width / 2, tb.y - 4), tab = await pixel(page, tb.x + tb.width / 2, tb.y + tb.height - 3)
      const ratio = contrast(bar, tab)
      console.log(`rail vs lit tab (${theme}, ${name}): bar rgb(${bar}) tab rgb(${tab}) contrast ${ratio.toFixed(3)}`)
      if (theme === 'dark') expect(ratio, `${name}: dark bar vs active tab`).toBeGreaterThanOrEqual(1.15)
    }
    await page.screenshot({ path: shotPath('viewer-header-minimal', `${tag}-rail-${name}.png`) })
  }
  const seen = new Set<string>()
  for (let i = 0; i < 4 && seen.size < 3; i++) {
    const l = (await layout())!
    if (!seen.has(l)) { seen.add(l); await check(l) }
    if (l === 'hidden') await expect(rail.locator('.tr-layout svg path')).toHaveAttribute('d', PANEL_PATH)
    // cycles split, full, chat only. A popped-out Full has no layout button (#1038): ⌘⇧B does the same, from the app's own focus (a focused page would swallow it)
    if (await rail.locator('.tr-layout').count()) await rail.locator('.tr-layout').click()
    else { await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()); await page.keyboard.press('ControlOrMeta+Shift+B') }
    await page.waitForTimeout(300)
  }
  for (const l of size.width > 1000 ? ['full', 'hidden', 'split'] : ['full', 'hidden']) expect([...seen], l).toContain(l) // 900px may have no split: the Stage has the window
  // Narrow window, and enough tabs to overflow the strip: Open stays put.
  await env.app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!; w.setContentSize(720, 600) })
  await page.waitForTimeout(500)
  if ((await layout()) === 'hidden') await page.keyboard.press('ControlOrMeta+i')
  for (let i = 0; i < 6; i++) await newPage(page)
  await check('narrow')
  // 8+ tabs: every one is reachable (the strip shrinks to 64px, then scrolls).
  const tabs = rail.locator('.bs-tab')
  expect(await tabs.count()).toBeGreaterThanOrEqual(8)
  await dismissAddress(page) // a blank page asks where to go: close the box before clicking tabs
  await tabs.last().locator('[role="tab"]').first().click(); await expect(tabs.last()).toHaveClass(/\bon\b/); await dismissAddress(page)
  await tabs.first().locator('[role="tab"]').first().click(); await expect(tabs.first()).toHaveClass(/\bon\b/)
  await page.waitForTimeout(400)
  await page.screenshot({ path: shotPath('viewer-header-minimal', `${tag}-rail-8tabs.png`) })
  await env.app.evaluate(({ BrowserWindow }, [w, h]) => { BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!.setContentSize(w!, h!) }, [size.width, size.height])
})

// With the switcher gone every Stage item has a tab: a preview and an old thread too.
test('preview and history items have their own tabs; no switcher in any layout', async ({ page, env, boot, theme, size }) => {
  const tag = `${size.width > 1000 ? 'large' : 'small'}-${theme}`
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const bots = await (await fetch(`${env.url}/api/agents`, { headers: auth })).json() as { id: string; name: string }[]
  const bot = bots.find((b) => b.name === 'Bot 02')!
  await fetch(`${env.url}/api/files`, { method: 'POST', headers: auth, body: JSON.stringify({ agentId: bot.id, name: 'vh-page.html', text: '<h1 id="x">Preview me</h1>' }) })
  // One chat per Bot: an old thread only exists from before, so seed one the way feat-one-chat-per-bot does.
  const Database = createRequire(join(dirname(fileURLToPath(import.meta.url)), '../../../server/package.json'))('better-sqlite3')
  const db = new Database(join(env.root, 'data', 'server.db'))
  const now = Date.now()
  db.prepare('INSERT OR REPLACE INTO bot_threads(id, agent_id, data) VALUES(?,?,?)').run('vh-old-thread', bot.id, JSON.stringify({ id: 'vh-old-thread', agentId: bot.id, title: 'Planning the offsite', createdAt: now - 9e6, lastActivityAt: now - 8e6, lastMessage: 'Book the venue' }))
  const entry = (seq: number, kind: string, body: unknown) => db.prepare('INSERT OR REPLACE INTO entries(entry_id, agent_id, session_id, seq, updated_seq, kind, data) VALUES(?,?,?,?,?,?,?)').run(`vh-e${seq}`, bot.id, 'vh-old-thread', 9_100_000 + seq, 9_100_000 + seq, kind, JSON.stringify({ seq: 9_100_000 + seq, updatedSeq: 9_100_000 + seq, entryId: `vh-e${seq}`, agentId: bot.id, sessionId: 'vh-old-thread', body, createdAt: now - 8e6 + seq }))
  entry(1, 'user_message', { kind: 'user_message', text: 'Can you plan the offsite?', initiator: 'user' })
  entry(2, 'assistant_text', { kind: 'assistant_text', text: 'Sure. First step: book the venue.', streaming: false })
  db.close()
  await boot()
  await page.keyboard.press('ControlOrMeta+n'); await page.locator('.palette input').fill('Bot 02'); await page.keyboard.press('Enter')
  const rail = page.locator('.top-rail')
  await rail.locator('.chat-id').click()
  await page.getByRole('menuitem', { name: /^Past threads/ }).click()
  await page.getByRole('menuitemcheckbox', { name: /Planning the offsite/ }).click()
  const hist = rail.locator('.bs-tab[data-kind="history"]')
  await expect(hist).toHaveCount(1)
  await expect(hist).toHaveClass(/\bon\b/)
  await page.waitForTimeout(400)
  await page.screenshot({ path: shotPath('viewer-header-minimal', `${tag}-history-tab.png`) })
  // a preview, from an .html file's More menu
  const pane = await openLibraryFile(page, 'Bot 02', 'vh-page.html')
  const moreBtn = pane.getByRole('button', { name: 'More', exact: true })
  await moreBtn.focus(); await page.keyboard.press('Enter') // by keyboard: the header is still animating in
  await page.getByRole('menuitem', { name: 'Preview' }).click()
  const prev = rail.locator('.bs-tab[data-kind="viewer"]')
  await expect(prev).toHaveCount(1)
  await expect(prev).toHaveClass(/\bon\b/)
  await page.waitForTimeout(400)
  await page.screenshot({ path: shotPath('viewer-header-minimal', `${tag}-preview-tab.png`) })
  // switch away and back to each by its tab
  const file = rail.locator('.bs-tab[data-kind="file"]')
  await file.click(); await expect(file).toHaveClass(/\bon\b/); await expect(prev).not.toHaveClass(/\bon\b/)
  await hist.click(); await expect(hist).toHaveClass(/\bon\b/)
  await prev.click(); await expect(prev).toHaveClass(/\bon\b/)
  await expect(page.locator('.stage-item[data-kind="viewer"]:not(.kept)')).toBeVisible()
  await hist.click(); await expect(page.locator('.stage-item[data-kind="history"]:not(.kept)')).toBeVisible()
  // no switcher anywhere, in every layout
  const seen = new Set<string>()
  for (let i = 0; i < 4 && seen.size < 3; i++) {
    seen.add((await rail.getAttribute('data-layout'))!)
    await expect(page.locator('.sw, .sw-btn, .sw-menu')).toHaveCount(0)
    await expect(rail.getByRole('button', { name: /\d+ open$/ })).toHaveCount(0)
    await page.keyboard.press('ControlOrMeta+Shift+b'); await page.waitForTimeout(300)
  }
  expect(seen.size).toBeGreaterThanOrEqual(2)
})
