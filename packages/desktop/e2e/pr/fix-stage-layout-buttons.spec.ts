import { expect, test } from '../fixtures'
import type { Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { PANE, currentLayout, layoutButton, openNewTab, openStagePanel, setLayout } from '../stage'

// The Stage's top right had a ⤢ full-screen button next to a layout cycle button, both changing the same layout. Now there is one layout control (menu: Split, Full, Hide panel) and ×.
// The Computer pane: one heading, the container name only in Dev mode, "Stopped" once, Start when stopped, Reset outlined and confirmed.
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const SHOT_DIR = process.env.LAYOUT_SHOT_DIR // set to also write before/after screenshots there
const press = async (page: Page, key: string): Promise<void> => { await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()); await page.keyboard.press(key) }
const stageOn = async (page: Page): Promise<void> => {
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await press(page, `${MOD}+i`)
  await expect(page.locator('.chat-stage')).toHaveAttribute('data-stage', 'on')
}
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

test('one layout control: Split, Full and Hide panel from its menu, a check on the current one, ⌘⇧B still cycles, × closes', async ({ page, theme, size: vp }) => {
  test.setTimeout(120_000)
  const tag = `${vp.width > 1000 ? 'large' : 'small'}-${theme}`
  if (SHOT_DIR) mkdirSync(SHOT_DIR, { recursive: true })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  await stageOn(page)
  const rail = page.locator('.top-rail')
  const narrow = vp.width < 1000 // no split here: the Stage has the window
  // no separate full-screen button; one layout button, and ×
  await expect(rail.getByTestId('fullscreen')).toHaveCount(0)
  await expect(rail.locator('.tr-full')).toHaveCount(0)
  await expect(rail.getByRole('button', { name: /^(Full screen|Exit full screen)$/ })).toHaveCount(0)
  await expect(rail.getByRole('button', { name: /^Layout/ })).toHaveCount(1)
  await expect(rail.getByRole('button', { name: 'Close panel' })).toBeVisible()
  if (SHOT_DIR) await page.screenshot({ path: `${SHOT_DIR}/after-rail-${tag}.png`, clip: { x: vp.width - 420, y: 0, width: 420, height: 48 } })

  await layoutButton(page).click()
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  const items = menu.getByRole('menuitemcheckbox')
  await expect(items).toHaveCount(narrow ? 2 : 3)
  await expect(menu.getByRole('menuitemcheckbox', { name: /^Hide panel/ })).toContainText(process.platform === 'darwin' ? '⌘I' : 'Ctrl+I')
  await expect(menu.getByText(process.platform === 'darwin' ? '⌘⇧B cycles layouts' : 'Ctrl+Shift+B cycles layouts')).toHaveCount(1) // the cycle key is said once, as a footer
  const cur = await currentLayout(page)
  await expect(menu.getByRole('menuitemcheckbox', { checked: true })).toHaveCount(1)
  await expect(menu.getByRole('menuitemcheckbox', { name: cur === 'split' ? /^Split/ : /^Full/, checked: true })).toHaveCount(1)
  if (SHOT_DIR) await page.screenshot({ path: `${SHOT_DIR}/after-menu-${tag}.png`, clip: { x: vp.width - 320, y: 0, width: 320, height: 200 } })
  await page.keyboard.press('Escape')

  // Full: the icon follows, the check moves, there is still just the one control
  await setLayout(page, 'full')
  await expect(rail).toHaveAttribute('data-layout', 'full')
  await expect(layoutButton(page)).toHaveAttribute('data-layout-btn', 'full')
  await expect(rail.getByRole('button', { name: /^Layout/ })).toHaveCount(1)
  await layoutButton(page).click()
  await expect(page.getByRole('menuitemcheckbox', { name: /^Full/, checked: true })).toHaveCount(1)
  await page.keyboard.press('Escape')

  // Split (a narrow window has none: the Stage has the window)
  if (!narrow) {
    await setLayout(page, 'split')
    await expect(rail).toHaveAttribute('data-layout', 'split')
    await expect(layoutButton(page)).toHaveAttribute('data-layout-btn', 'split')
  }

  // Hide panel: chat only; the control stays to bring the panel back, × is gone
  await setLayout(page, 'hidden')
  await expect(rail).toHaveAttribute('data-layout', 'hidden')
  await expect(page.locator('.chat-stage')).toHaveAttribute('data-stage', 'off')
  await expect(layoutButton(page)).toHaveAttribute('data-layout-btn', 'hidden')
  await layoutButton(page).click()
  await expect(page.getByRole('menuitemcheckbox', { name: /^Hide panel/, checked: true })).toHaveCount(1)
  await page.keyboard.press('Escape')
  await setLayout(page, narrow ? 'full' : 'split')
  await expect(page.locator('.chat-stage')).toHaveAttribute('data-stage', 'on')

  // ⌘⇧B cycles split -> full -> hidden -> split (narrow: full <-> hidden), ⌘I hides and restores
  const order = narrow ? ['hidden', 'full'] : ['full', 'hidden', 'split']
  await expect(rail).toHaveAttribute('data-layout', narrow ? 'full' : 'split')
  for (const want of order) { await press(page, `${MOD}+Shift+b`); await expect(rail).toHaveAttribute('data-layout', want) }
  await press(page, `${MOD}+i`)
  await expect(rail).toHaveAttribute('data-layout', 'hidden')
  await press(page, `${MOD}+i`)
  await expect(page.locator('.chat-stage')).toHaveAttribute('data-stage', 'on')

  // × closes the panel
  await rail.getByRole('button', { name: 'Close panel' }).click()
  await expect(rail).toHaveAttribute('data-layout', 'hidden')
})

test('Computer pane: one heading, no container name without Dev mode, Stopped once, Start not a dead Stop, Reset outlined and confirmed', async ({ page, theme, size: vp }) => {
  test.setTimeout(150_000)
  const tag = `${vp.width > 1000 ? 'large' : 'small'}-${theme}`
  if (SHOT_DIR) mkdirSync(SHOT_DIR, { recursive: true })
  await page.reload(); await page.locator('.rail').waitFor()
  const bots = await page.locator('.rail .rail-bot').evaluateAll((els) => els.map((e) => e.getAttribute('data-id')))
  const id = bots[1]!
  await page.locator(`.rail [data-id="${id}"]`).first().click()
  await stageOn(page)
  const NAME = 'boathouse-box-0a1b2c3d-4e5f-6789-abcd-ef0123456789'
  const box = (state: string) => ({ [`/api/agents/${id}/box$`]: { state, provider: 'apple-container', label: NAME }, '/api/computer/boxes$': [] })
  const dev = () => page.evaluate(() => document.documentElement.hasAttribute('data-dev'))
  if (await dev()) await press(page, `${MOD}+Shift+t`) // Dev mode off
  await mock(page, box('stopped'))
  await openNewTab(page) // Computer is a row on the New tab once the Bot has a box
  await expect(page.getByTestId('newtab').getByRole('option', { name: /^Computer\b/ }).first()).toBeVisible({ timeout: 15_000 })
  const pane = await openStagePanel(page, 'Computer')

  // one heading for the one thing; the old "Screen" strip title is gone
  await expect(pane.getByRole('heading', { name: /'s computer$/ })).toHaveCount(1)
  await expect(pane.getByRole('heading', { name: 'Screen', exact: true })).toHaveCount(0)
  await expect(pane.getByText('Screen', { exact: true })).toHaveCount(0)
  // no raw container name, "Stopped" shown once
  await expect(pane.getByText(NAME)).toHaveCount(0)
  await expect(pane.getByText('Stopped', { exact: true })).toHaveCount(1)
  // stopped: Start, no (disabled) Stop
  await expect(pane.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0)
  await expect(pane.getByRole('button', { name: 'Start', exact: true })).toBeEnabled()
  // Reset is secondary (outlined, not a filled red button) and asks first, saying what it erases
  const reset = pane.getByRole('button', { name: 'Reset', exact: true })
  await expect(reset).toHaveClass(/btn-danger-outline/)
  expect(await reset.evaluate((e) => getComputedStyle(e).backgroundColor)).toMatch(/rgba\(0, 0, 0, 0\)|transparent/)
  if (SHOT_DIR) await page.screenshot({ path: `${SHOT_DIR}/after-computer-stopped-${tag}.png` })
  await reset.click()
  const dlg = page.getByRole('alertdialog')
  await expect(dlg).toContainText('Reset')
  await expect(dlg).toContainText(/erased|erases|lost/)
  await expect(dlg).toContainText('logins')
  await dlg.getByRole('button', { name: /^(Cancel|Keep)/ }).first().click()
  await expect(dlg).toHaveCount(0)

  // running: Stop, no Start
  await mock(page, box('running'))
  await expect(pane.getByRole('button', { name: 'Stop', exact: true })).toBeVisible({ timeout: 15_000 })
  await expect(pane.getByRole('button', { name: 'Start', exact: true })).toHaveCount(0)
  await expect(pane.getByText(NAME)).toHaveCount(0)
  await expect(pane.getByText('Running', { exact: true })).toHaveCount(1)

  // Dev mode: the container name is there (a detail for people debugging)
  await press(page, `${MOD}+Shift+t`) // the sidebar can be hidden at 900px, so not devOn()
  await page.waitForFunction(() => document.documentElement.hasAttribute('data-dev'))
  await expect(pane.getByText(NAME)).toBeVisible({ timeout: 15_000 })
  await press(page, `${MOD}+Shift+t`) // leave Dev mode as found
})

test('many tabs: the + (new tab), the tabs and the layout control never overlap, at 900px too', async ({ page, theme, size: vp }) => {
  test.setTimeout(150_000)
  const tag = `${vp.width > 1000 ? 'large' : 'small'}-${theme}`
  if (SHOT_DIR) mkdirSync(SHOT_DIR, { recursive: true })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  await stageOn(page)
  const rail = page.locator('.top-rail'), plus = rail.locator('.stage-open')
  for (let n = 0; n < 9; n++) {
    await plus.click()
    const f = page.getByTestId('newtab').getByRole('combobox')
    await f.fill(`http://127.0.0.1:1/p${n}`); await f.press('Enter')
    await page.waitForTimeout(150)
  }
  await page.mouse.move(vp.width / 2, vp.height - 100); await page.waitForTimeout(400)
  type Box = { x: number; y: number; width: number; height: number }
  const hit = (a: Box, b: Box) => a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height && b.y < a.y + a.height
  const p = (await plus.boundingBox())!, lay = (await layoutButton(page).boundingBox())!
  const more = rail.locator('.tr-right .tr-more'), mb = (await more.count()) ? await more.boundingBox() : null
  expect(hit(p, lay), '+ vs layout control').toBe(false)
  if (mb) expect(hit(p, mb), '+ vs More').toBe(false)
  const tabs = await rail.locator('.bs-tab').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height } }))
  expect(tabs.length).toBeGreaterThanOrEqual(9)
  const scroller = (await rail.locator('.bs-scroll').boundingBox())!
  for (const t of tabs) {
    const visible = t.x < scroller.x + scroller.width && t.x + t.width > scroller.x // scrolled out of the strip: clipped, not under the +
    if (visible) expect(hit(p, t), `+ over a tab at x=${t.x}`).toBe(false)
  }
  expect(scroller.x + scroller.width, 'the tab strip ends before the +').toBeLessThanOrEqual(p.x + 0.5)
  expect(p.x + p.width, 'the + ends before the layout control').toBeLessThanOrEqual(lay.x + 0.5)
  if (SHOT_DIR) await page.screenshot({ path: `${SHOT_DIR}/after-many-tabs-${tag}.png`, clip: { x: 0, y: 0, width: vp.width, height: 60 } })
})
