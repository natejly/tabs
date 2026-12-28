import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { bubblesOn } from '../bubbles'
import { expect, setMainSize, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'
import { shownChat, SHOWN_CHAT } from '../shownChat'
import { openSessionTab, openStagePanel, showChat } from '../stage'

// Hovering is answered everywhere: quick labels, a toolbar that keeps off the words, a Bot that notices you, a card that peeks.
const SHOTS = process.env.SHOTS
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${test.info().project.name}.png` }) }
const tipText = (page: Page) => page.locator('.ui-tip')

/** Move onto `el` and say how long its tooltip took, in ms (measured in the page). */
async function tipAfter(page: Page, el: Locator): Promise<{ ms: number; warm: boolean }> {
  await page.evaluate(() => {
    const w = window as unknown as { tipSeen: Promise<{ ms: number; warm: boolean }> }
    w.tipSeen = new Promise((done) => document.addEventListener('pointerover', () => {
      const from = performance.now(), had = new Set(document.querySelectorAll('.ui-tip'))
      const look = () => { const tip = [...document.querySelectorAll('.ui-tip')].find((x) => !had.has(x)); if (tip) done({ ms: performance.now() - from, warm: tip.classList.contains('warm') }); else requestAnimationFrame(look) }
      requestAnimationFrame(look)
    }, { once: true, capture: true }))
  })
  await el.hover()
  return page.evaluate(() => (window as unknown as { tipSeen: Promise<{ ms: number; warm: boolean }> }).tipSeen)
}

const openChat = async (page: Page) => {
  await showChat(page)
  await page.locator('.rail .rail-bot').nth(1).click()
  return shownChat(page)
}
const say = async (page: Page, text: string) => {
  const c = shownChat(page)
  await c.box.fill(text); await c.box.press('Enter')
  await expect(page.locator(`${SHOWN_CHAT} .assistant`).last()).toContainText(text.split('\n')[0]!.slice(0, 20))
  await expect(page.locator(`${SHOWN_CHAT} .typing-row, ${SHOWN_CHAT} [data-testid="typing"]`)).toHaveCount(0)
}

test('the first label waits, the next one is there at once, a click makes it wait again', async ({ page }) => {
  await openChat(page)
  await say(page, 'warm tips')
  const msg = page.locator(`${SHOWN_CHAT} .assistant.msg`).last()
  await msg.hover()
  const bar = msg.locator('.reaction-bar')
  const react = bar.getByRole('button', { name: 'Add reaction' }), reply = bar.getByRole('button', { name: 'Reply' }), more = bar.getByRole('button', { name: 'More actions' })
  const cold = await tipAfter(page, react)
  expect(cold.ms).toBeGreaterThan(280)
  expect(cold.ms).toBeLessThan(390) // 300, not the old 400
  expect(cold.warm).toBe(false)
  await expect(tipText(page)).toHaveText('Add reaction')
  const next = await tipAfter(page, reply)
  expect(next.ms).toBeLessThan(120)
  expect(next.warm).toBe(true)
  await expect(tipText(page)).toHaveText('Reply')
  await shot(page, 'tip-warm')
  expect((await tipAfter(page, more)).warm).toBe(true)
  await expect(tipText(page)).toHaveText('More actions')
  await more.click() // closed by a click, not by leaving: nothing may pop over the menu or right after it
  await expect(page.locator('.ui-menu-item').first()).toBeVisible()
  await expect(tipText(page)).toHaveCount(0)
  await page.keyboard.press('Escape')
  await msg.hover()
  const after = await tipAfter(page, react)
  expect(after.ms).toBeGreaterThan(280)
  expect(after.warm).toBe(false)
})

test('icon buttons and cut-off things say what they are, in the app\'s own tooltip', async ({ page }) => {
  await openChat(page)
  const pill = page.locator('.top-rail [data-testid="chat-identity"]').first()
  await pill.hover()
  await expect(tipText(page)).toContainText('Details (right-click for more)')
  await expect(pill).not.toHaveAttribute('title')
  const mode = shownChat(page).root.locator('.mode-chip')
  await mode.hover()
  await expect(tipText(page)).toContainText('Permission mode')
  await expect(mode).not.toHaveAttribute('title')
  await openSettingsPage(page, 'general')
  await page.getByRole('button', { name: 'Close settings' }).hover()
  await expect(tipText(page)).toHaveText('Close settings')
  await page.getByRole('button', { name: 'Close settings' }).click()
})

test('a coding session labels its icon-only buttons and speaks only where text is missing', async ({ page, env }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hover-tips-'))
  fs.writeFileSync(path.join(dir, 'a.ts'), 'export const a = 1\n')
  for (const a of [['init', '-q', '-b', 'main'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['add', '.'], ['commit', '-qm', 'init']]) execFileSync('git', a, { cwd: dir })
  const r = await fetch(`${env.url}/api/claude-code/sessions`, { method: 'POST', headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ path: dir, engine: 'claude-code', prompt: 'first task', workspace: 'current', mode: 'ask' }) })
  const { id } = (await r.json()) as { id: string }
  await showChat(page); await openSessionTab(page, id)
  const tab = page.getByTestId('code-session')
  await expect(tab.locator('.ct-scroll')).toContainText('Fake session: nothing ran.', { timeout: 30_000 })
  const msg = tab.getByLabel('Message to the session')
  await msg.fill('```js\nconst x = 1\n```'); await msg.press('Enter')
  const block = tab.locator('.codeblock').last()
  await expect(block).toBeVisible()
  const hoverSays = async (el: Locator, text: string | RegExp) => { await page.mouse.move(0, 0); await el.hover(); await expect(tipText(page)).toHaveText(text) }
  await hoverSays(block.getByRole('button', { name: 'Wrap' }), 'Wrap')
  await hoverSays(block.getByRole('button', { name: 'Copy code' }), 'Copy')
  await shot(page, 'tip-code')
  await hoverSays(tab.getByTestId('ct-model'), /./)
  await expect(tab.getByTestId('ct-model')).not.toHaveAttribute('title')
  const toggle = page.getByTestId('ct-rail-toggle').first()
  if (await toggle.isVisible()) await hoverSays(toggle, 'Thread list')
  else test.info().annotations.push({ type: 'note', description: 'no Thread list toggle at this size' })
  // The session name is all on screen: saying it again would only cover things.
  await page.mouse.move(0, 0)
  await tab.getByTestId('ct-title').hover()
  await page.waitForTimeout(600)
  await expect(tipText(page)).toHaveCount(0)
})

/** Does the toolbar's box lie over any word of its message? Returns the deepest overlap in px (height). */
const overlap = (msg: Locator) => msg.evaluate((el) => {
  const bar = el.querySelector(':scope > .reaction-bar')!.getBoundingClientRect()
  const words = el.querySelector('.bubble.user') ?? el.querySelector('.md') ?? el
  const range = document.createRange(), walk = document.createTreeWalker(words, NodeFilter.SHOW_TEXT)
  let worst = 0
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    range.selectNodeContents(n)
    for (const r of range.getClientRects()) if (r.right > bar.left && r.left < bar.right) worst = Math.max(worst, Math.min(r.bottom, bar.bottom) - Math.max(r.top, bar.top))
  }
  return worst
})
/** Pointer from the middle of the words to the Reply button in small steps: the bar must still be there to be pressed. */
async function reach(page: Page, msg: Locator) {
  const from = (await msg.locator('.bubble.user, .md').first().boundingBox())!
  const reply = msg.getByRole('button', { name: 'Reply' })
  const to = (await reply.boundingBox())!
  const x = from.x + Math.min(20, from.width / 2), y = from.y + from.height / 2
  await page.mouse.move(x, y)
  for (let i = 1; i <= 24; i++) {
    await page.mouse.move(x + (to.x + to.width / 2 - x) * (i / 24), y + (to.y + to.height / 2 - y) * (i / 24))
    expect(await msg.locator('.reaction-bar').evaluate((e) => getComputedStyle(e).opacity), `bar stays at step ${i}`).not.toBe('0')
  }
  await reply.click({ trial: true })
}

test('a message\'s toolbar keeps off its words and can be reached', async ({ page, env }) => {
  const undo = await bubblesOn(env, page)
  await openChat(page)
  await say(page, 'ok')
  await say(page, 'A much longer message, long enough that its bubble fills all the width a bubble is allowed to take, so that there is no room left beside it for any toolbar at all, however small it is.')
  const users = page.locator(`${SHOWN_CHAT} .msg-user`), agents = page.locator(`${SHOWN_CHAT} .assistant.msg`)
  const short = users.filter({ hasText: /^ok/ }).last(), long = users.filter({ hasText: 'A much longer message' }).last()
  for (const [w, h] of [[1600, 1000], [900, 640]] as const) {
    await setMainSize(env.app, page, w, h)
    for (const [name, msg] of [['mine-short', short], ['mine-long', long], ['bot-short', agents.filter({ has: page.locator('.md', { hasText: /ok$/ }) }).last()]] as const) {
      await page.mouse.move(0, 0)
      await msg.scrollIntoViewIfNeeded()
      await msg.locator('.bubble.user, .md').first().hover()
      await expect(msg.locator('.reaction-bar')).toHaveCSS('opacity', '1')
      await shot(page, `bar-${name}-${w}`)
      expect(await overlap(msg), `${name} at ${w}`).toBeLessThanOrEqual(6)
      const bar = (await msg.locator('.reaction-bar').boundingBox())!, view = (await msg.evaluate((e) => e.closest('.transcript')!.getBoundingClientRect().toJSON())) as { left: number; right: number; top: number }
      expect(bar.x).toBeGreaterThanOrEqual(view.left)
      expect(bar.x + bar.width).toBeLessThanOrEqual(view.right + 1)
      expect(bar.y).toBeGreaterThanOrEqual(view.top)
      await reach(page, msg)
    }
  }
  // Narrower still, the long bubble leaves no room beside it: the bar goes above, and still off the words.
  await setMainSize(env.app, page, 760, 640)
  await page.mouse.move(0, 0)
  await long.scrollIntoViewIfNeeded()
  await long.locator('.bubble.user').hover()
  await expect(long.locator('.reaction-bar')).toHaveAttribute('data-place', 'top')
  await expect(long.locator('.reaction-bar')).toHaveCSS('opacity', '1')
  await shot(page, 'bar-mine-long-760')
  expect(await overlap(long)).toBeLessThanOrEqual(6)
  await reach(page, long)
  await setMainSize(env.app, page, 1600, 1000)
  await short.locator('.bubble.user').hover()
  await expect(short.locator('.reaction-bar')).toHaveAttribute('data-place', 'side')
  const bubble = (await short.locator('.bubble.user').boundingBox())!, side = (await short.locator('.reaction-bar').boundingBox())!
  expect(side.x + side.width).toBeLessThanOrEqual(bubble.x)
  // The very first thing in the chat has nothing above it: its bar goes underneath rather than off the top.
  const first = page.locator(`${SHOWN_CHAT} .msg:has(> .reaction-bar)`).first()
  await page.mouse.move(0, 0)
  await first.evaluate((e) => { e.closest('.transcript')!.scrollTop = 0 })
  await first.hover({ position: { x: 24, y: 12 } })
  await expect(first.locator('.reaction-bar')).toHaveAttribute('data-place', 'under')
  await shot(page, 'bar-first')
  // Without bubbles the bar used to lie right over a short message of yours.
  const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const cur = (await (await fetch(`${env.url}/api/settings`, { headers: h })).json()) as Record<string, unknown>
  await fetch(`${env.url}/api/settings`, { method: 'PUT', headers: h, body: JSON.stringify({ ...cur, messageBubbles: 'off' }) })
  await page.reload(); await page.locator('.rail').waitFor()
  await openChat(page)
  await page.mouse.move(0, 0)
  await short.locator('.bubble.user').hover()
  await expect(short.locator('.reaction-bar')).toHaveCSS('opacity', '1')
  expect(await overlap(short), 'without bubbles').toBeLessThanOrEqual(6)
  await reach(page, short)
  await shot(page, 'bar-prose')
  await undo()
})

test('a Bot under the mouse notices it', async ({ page }) => {
  await openChat(page)
  const tile = page.locator('.rail .rail-bot').nth(3), face = tile.locator('svg.crewmate').first()
  await page.mouse.move(700, 300)
  await expect(face).toHaveAttribute('data-mood', 'idle')
  const label = await face.getAttribute('aria-label')
  await tile.hover()
  await expect(face).toHaveAttribute('data-mood', 'notice')
  await expect(face).toHaveAttribute('aria-label', label!) // the words for its state do not change
  await page.waitForTimeout(400)
  await shot(page, 'bot-notices')
  await page.mouse.move(700, 300)
  await expect(face).toHaveAttribute('data-mood', 'idle')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await tile.hover()
  await expect(tipText(page)).toBeVisible()
  await expect(face).toHaveAttribute('data-mood', 'idle')
  await page.emulateMedia({ reducedMotion: null })
})

test('a Library card\'s picture comes closer inside a card that does not move', async ({ page, env }) => {
  await openChat(page)
  await openStagePanel(page, 'Library')
  const card = page.locator('.lib-card').filter({ has: page.locator('.lib-img') }).first()
  const img = card.locator('.lib-img'), more = card.locator('.ui-btn.icon')
  await expect(img).toBeVisible({ timeout: 30_000 })
  await page.mouse.move(0, 0)
  await expect(img).toHaveCSS('scale', 'none')
  await page.waitForTimeout(800) // the grid's entrance has landed
  const before = await card.boundingBox()
  await card.hover()
  await expect(img).toHaveCSS('scale', '1.02')
  await expect(more).toHaveCSS('opacity', '1')
  expect(await card.boundingBox()).toEqual(before)
  await page.waitForTimeout(700)
  await expect(tipText(page)).toHaveCount(0) // the name is already under the picture
  await shot(page, 'card-hover')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(img).toHaveCSS('scale', 'none')
  await page.emulateMedia({ reducedMotion: null })
  await setMainSize(env.app, page, 1600, 1000)
})
