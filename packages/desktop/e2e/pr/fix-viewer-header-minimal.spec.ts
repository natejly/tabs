import { readFileSync, writeFileSync } from 'node:fs'
import { expect, test } from '../fixtures'
import type { Page } from '@playwright/test'
import { shotPath } from '../shot'
import { dismissAddress } from '../stage'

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
    await expect(rail.locator('.tr-layout svg path')).toHaveAttribute('d', 'M2.5 3h11v10h-11zM10 3v10') // the layout button's Full icon was the second expand arrow; it is the panel icon now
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

const PANEL_PATH = 'M2.5 3h11v10h-11zM10 3v10' // icons.tsx `panel`
async function newPage(page: Page) {
  await page.keyboard.press('ControlOrMeta+t')
  const f = page.getByPlaceholder(/^Search, type an address/); await f.fill('about:blank'); await f.press('Enter')
  await dismissAddress(page)
}

// One new-tab control (Open), right after the last tab, in every layout; the ⌘I button shows the panel icon when only the chat is shown.
test('Open follows the last tab in split, full, hidden and narrow; no separate +; panel icon when hidden', async ({ page, env, boot, theme, size }) => {
  const tag = `${size.width > 1000 ? 'large' : 'small'}-${theme}`
  const rail = page.locator('.top-rail')
  const open = rail.getByRole('button', { name: 'Open', exact: true })
  await boot()
  await page.keyboard.press('ControlOrMeta+n'); await page.locator('.palette input').fill('Bot 02'); await page.keyboard.press('Enter')
  await newPage(page); await newPage(page)
  const layout = () => rail.getAttribute('data-layout')
  const check = async (name: string) => {
    await page.waitForTimeout(500)
    await expect(rail.locator('.bs-new')).toHaveCount(0)
    await expect(rail.getByRole('button', { name: 'New tab', exact: true })).toHaveCount(0)
    await expect(open).toHaveCount(1)
    await expect(open).toHaveAttribute('data-shortcut', 'thread')
    const o = (await open.boundingBox())!
    expect(o.x + o.width, `${name}: Open inside the window`).toBeLessThanOrEqual(page.viewportSize()?.width ?? 1e5)
    if ((await layout()) !== 'hidden') {
      const edge = await rail.locator('.bs-list').evaluate((l) => Math.min(l.getBoundingClientRect().right, (l.lastElementChild as HTMLElement).getBoundingClientRect().right))
      expect(o.x - edge, `${name}: Open sits right after the last tab`).toBeGreaterThanOrEqual(0)
      expect(o.x - edge, `${name}: Open sits right after the last tab`).toBeLessThanOrEqual(12)
    }
    if ((await layout()) !== 'hidden') { // the active tab is one shape with the Stage: same surface, foot on the rail's bottom edge, no border
      const on = rail.locator('.bs-tab.on')
      await expect(on).toHaveCount(1)
      const j = await on.evaluate((t) => { const c = getComputedStyle(t), st = getComputedStyle(document.querySelector('.stage')!); return { bg: c.backgroundColor, stage: st.backgroundColor, bw: c.borderBottomWidth, bottom: t.getBoundingClientRect().bottom, rail: document.querySelector('.top-rail')!.getBoundingClientRect().bottom } })
      expect(j.bg, `${name}: tab background matches the Stage`).toBe(j.stage)
      expect(j.bw).toBe('0px')
      expect(Math.abs(j.bottom - j.rail), `${name}: tab foot meets the Stage`).toBeLessThanOrEqual(1)
    }
    await page.screenshot({ path: shotPath('viewer-header-minimal', `${tag}-rail-${name}.png`) })
  }
  const seen = new Set<string>()
  for (let i = 0; i < 4 && seen.size < 3; i++) {
    const l = (await layout())!
    if (!seen.has(l)) { seen.add(l); await check(l) }
    if (l === 'hidden') await expect(rail.locator('.tr-layout svg path')).toHaveAttribute('d', PANEL_PATH)
    await page.keyboard.press('ControlOrMeta+Shift+b')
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
  await tabs.last().click(); await expect(tabs.last()).toHaveClass(/\bon\b/)
  await tabs.first().click(); await expect(tabs.first()).toHaveClass(/\bon\b/)
  await page.waitForTimeout(400)
  await page.screenshot({ path: shotPath('viewer-header-minimal', `${tag}-rail-8tabs.png`) })
  await env.app.evaluate(({ BrowserWindow }, [w, h]) => { BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!.setContentSize(w!, h!) }, [size.width, size.height])
})
