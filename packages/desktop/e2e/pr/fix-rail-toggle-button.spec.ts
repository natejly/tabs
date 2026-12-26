import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, openBotChat, test } from '../fixtures'
import { currentLayout, gotoUrl, openNewTab, setLayout } from '../stage'

// The sidebar toggle works with a real mouse in every layout; the top rail has no "+"; Full has no top-left Bot pill, its Bot chip is on the right
// (the selected Bot, opens the chat window, also in native full screen); the sidebar has a gear Settings and no New Bot button.
const SHOTS = process.env.RAILBTN_SHOTS
const TAG = process.env.RAILBTN_TAG ?? 'after'
let srv: Server, base = ''
test.beforeAll(async () => {
  srv = createServer((_, res) => { res.setHeader('content-type', 'text/html'); res.end('<!doctype html><title>Opened</title><body>page') })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`
})
test.afterAll(() => { srv.close() })

// Full keeps the chat folded, so openBotChat's composer check does not apply: pick from ⌘K and let the chip say who is selected.
const pickBot = async (page: import('@playwright/test').Page, name: string) => {
  await expect(async () => { // a page guest that holds focus takes ⌘K: blur it and retry
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press('ControlOrMeta+k')
    await expect(page.locator('.palette input')).toBeVisible({ timeout: 2000 })
  }).toPass({ timeout: 20_000 })
  await page.locator('.palette input').fill(name)
  await page.locator('.palette').getByRole('option').filter({ hasText: new RegExp(`^[\\sz]*${name}`) }).filter({ hasNotText: /Main chat|^Ask / }).first().click()
}
const fullscreen = (env: { app: import('@playwright/test').ElectronApplication }, on: boolean) => env.app.evaluate(({ BrowserWindow }, v) => { for (const w of BrowserWindow.getAllWindows()) w.webContents.send('desktop:fullscreen', v) }, on)
const shot = async (page: import('@playwright/test').Page, name: string, size: { width: number }) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${TAG}-${size.width}-${name}.png`, clip: { x: 0, y: 0, width: size.width, height: 100 } }) }

test('the sidebar toggle takes a real mouse click in every layout, and nothing drags over it', async ({ page, size }) => {
  for (const l of ['hidden', 'split', 'full'] as const) {
    await setLayout(page, l)
    for (let n = 0; n < 2; n++) {
      const probe = await page.evaluate(() => {
        const b = document.querySelector('.rail-reveal') as HTMLElement
        const q = b.getBoundingClientRect(), x = q.x + q.width / 2, y = q.y + q.height / 2
        // Chromium resolves overlapping app regions in tree order, and a CDP click ignores them: a drag region that follows the button in the DOM and covers its centre makes it dead to a real mouse.
        const dead = [...document.querySelectorAll('.window-row, .window-row *')].filter((el) => {
          if (el === b || b.contains(el) || el.contains(b)) return false
          if (getComputedStyle(el).getPropertyValue('-webkit-app-region') !== 'drag') return false
          const r = el.getBoundingClientRect()
          return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom && !!(b.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)
        }).map((el) => el.className || el.id)
        return { x, y, dead, hit: !!document.elementFromPoint(x, y)?.closest('.rail-reveal'), hidden: document.documentElement.hasAttribute('data-rail-hidden') }
      })
      expect(probe.dead, `${l}: a drag region after the toggle covers it`).toEqual([])
      expect(probe.hit).toBe(true)
      if (n === 0) await shot(page, `${l}-${probe.hidden ? 'hid' : 'shown'}`, size)
      await page.mouse.click(probe.x, probe.y)
      await expect.poll(() => page.evaluate(() => document.documentElement.hasAttribute('data-rail-hidden'))).toBe(!probe.hidden)
      await expect(page.getByRole('button', { name: probe.hidden ? 'Hide sidebar' : 'Show sidebar' })).toBeVisible() // the label names the next action
    }
    expect(await page.evaluate(() => document.documentElement.hasAttribute('data-rail-hidden'))).toBe(false)
  }
})

test('no + new-tab button in the top rail; ⌘T opens a New tab', async ({ page }) => {
  for (const l of ['hidden', 'split', 'full'] as const) {
    await setLayout(page, l)
    await expect(page.locator('.top-rail').getByRole('button', { name: 'New tab', exact: true })).toHaveCount(0)
    await expect(page.locator('.top-rail .stage-open')).toHaveCount(0)
  }
  await setLayout(page, 'split')
  await page.keyboard.press('ControlOrMeta+t')
  await expect(page.getByTestId('newtab')).toBeVisible()
  await page.keyboard.press('Escape')
  await openNewTab(page) // the helper uses ⌘T too
})

test('Settings is a gear; no New Bot button in the rail; the palette and Settings still create a Bot', async ({ page }) => {
  await expect(page.locator('.rail').getByRole('button', { name: 'New Bot', exact: true })).toHaveCount(0)
  await expect(page.locator('.rail-nav button, .rail-nav .rail-tile').first()).toBeVisible()
  const gear = page.locator('.rail').getByRole('button', { name: 'Settings', exact: true })
  await expect(gear.locator('svg path')).toHaveCount(1); await expect(gear.locator('svg circle')).toHaveCount(1) // the outline gear glyph: a cog path and its hub
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill('New bot')
  await page.locator('.palette').getByRole('option', { name: /New bot/i }).first().click()
  await expect(page.getByRole('dialog', { name: /New Bot/ })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('button', { name: 'New Bot', exact: true }).click() // the Bots row in Settings > General
  await expect(page.getByRole('dialog', { name: /New Bot/ })).toBeVisible()
})

test('Full: no top-left pill; the right chip is the selected Bot and opens the chat, also in native full screen', async ({ page, env, size }) => {
  await openBotChat(page, 'Bot 01')
  await setLayout(page, 'full')
  await gotoUrl(page, `${base}/`) // a web tab, opened under Bot 01
  await expect(page.locator('.stage-item[data-kind="web"]:not(.kept)')).toBeVisible()
  await expect(page.locator('.top-rail .tr-chat .chat-id')).toHaveCount(0) // no top-left pill
  const chip = page.locator('.top-rail .tr-bot').getByTestId('chat-identity')
  await expect(chip).toContainText('Bot 01')
  await shot(page, 'full-web', size)
  await page.locator('.top-rail').click({ position: { x: 1, y: 1 } }).catch(() => {}); await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()) // focus leaves the page guest, which would take ⌘K
  await pickBot(page, 'Bot 02') // the chips follow the selection (the top rail's and the toolbar's hand-off chip), never the tab's opener
  await expect(chip).toContainText('Bot 02')
  // One Bot chip on a web tab in Full: the rail's. The toolbar's is hidden and its Ask and Hand off moved into the rail chip's menu.
  const web = page.locator('.stage-item[data-kind="web"]:not(.kept)')
  if (!(await web.isVisible())) { await openNewTab(page); await gotoUrl(page, `${base}/two`) } // tabs may be scoped to their Bot: open one under Bot 02
  await expect(web.locator('.wtb-agent')).toBeHidden()
  await expect(page.getByTestId('chat-identity')).toHaveCount(1)
  if (process.env.CHIP_SHOTS) await page.screenshot({ path: `${process.env.CHIP_SHOTS}/chip-full-web-${size.width}.png`, clip: { x: 0, y: 0, width: size.width, height: 120 } })
  await chip.click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Ask Bot 02 about this page' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Hand this tab to Bot 02' })).toBeVisible()
  await page.keyboard.press('Escape')
  if (size.width >= 1000) { // Split keeps the toolbar chip (the narrow window is always Full)
    await setLayout(page, 'split')
    await expect(web.locator('.wtb-agent')).toBeVisible()
    await expect(web.locator('.wtb-agent')).toHaveAttribute('aria-label', /^Bot 02:/)
    await setLayout(page, 'full')
  }
  const narrow = size.width < 1000
  const openChat = async () => { await chip.click(); if (narrow) { expect(await currentLayout(page)).toBe('hidden') } else await expect(page.locator('.cs-chat.drawer')).toHaveCount(1); await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible() } // the floating chat window (a narrow window: the chat as the view)
  const back = async () => { if (narrow) await setLayout(page, 'full'); else { await page.keyboard.press('Escape'); await expect(page.locator('.cs-chat.drawer')).toHaveCount(0) } }
  await openChat(); await back()
  // The New tab: its toolbar has no Bot chip of its own, so the rail's chip is still the one.
  await openNewTab(page)
  await expect(page.locator('.stage-item:not(.kept) .wtb .wtb-agent')).toHaveCount(0)
  await expect(chip).toContainText('Bot 02')
  await shot(page, 'full-newtab', size)
  // Simulated macOS native full screen: the chip and its window still work.
  await fullscreen(env, true)
  await expect(page.locator('html.native-fs')).toHaveCount(1)
  await expect(chip).toBeVisible()
  await openChat()
  await shot(page, 'full-native-fs', size)
  await back()
  // Split and Chat only: the chat is on screen, the left pill hides as before.
  if (!narrow) { await setLayout(page, 'split'); expect(await currentLayout(page)).toBe('split'); await expect(page.locator('.top-rail .tr-chat .chat-id')).toBeHidden(); await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible() }
  await setLayout(page, 'hidden'); await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
  await fullscreen(env, false)
  await expect(page.locator('.top-rail .tr-chat .chat-id')).toBeVisible()
  // A narrow window (Full is its only stage layout): the chip brings the chat back as the view.
  if (narrow) { await setLayout(page, 'full'); await page.locator('.top-rail .tr-bot').getByTestId('chat-identity').click(); expect(await currentLayout(page)).toBe('hidden') }
})
