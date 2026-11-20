import { expect, test } from '../fixtures'
import { openStagePanel } from '../stage'

// Each Bot keeps its own window layout: Stage out or hidden, full view and the full-view chat (docked sidebar). Switching restores it, and so does a reload.
// Full view and the docked chat only exist in a wide window; the narrow projects check the Stage out/hidden part.
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

test('per-Bot layout: switch A to B to A restores each, and a reload keeps them', async ({ page, size: vp }) => {
  test.setTimeout(120_000)
  const wide = vp.width > 1000
  await page.reload(); await page.locator('.rail').waitFor()
  const stage = page.locator('.chat-stage')
  const botA = page.locator('.rail .rail-bot[aria-label="Bot 01"]'), botB = page.locator('.rail .rail-bot[aria-label="Bot 02"]')
  // Full view hides the rail (#1128): ⌘\ peeks it back before a click
  const go = async (b: typeof botA) => { if (!(await b.isVisible())) await page.keyboard.press(`${MOD}+\\`); await b.click() }
  const out = (v: 'on' | 'off') => expect(stage).toHaveAttribute('data-stage', v)
  const full = (on: boolean) => (on ? expect(stage).toHaveAttribute('data-full', 'true') : expect(stage).not.toHaveAttribute('data-full'))

  // Bot A: Stage out, full view, small chat window open.
  await go(botA)
  await openStagePanel(page, 'Details'); await out('on')
  if (wide) {
    await page.getByTestId('fullscreen').click(); await full(true)
    await page.getByTestId('full-pill').click()
    await expect(page.locator('.cs-chat.strip.drawer')).toHaveCount(1)
  }
  // Bot B: Stage hidden (whatever it started from).
  await go(botB)
  if ((await stage.getAttribute('data-stage')) === 'on') await page.keyboard.press(`${MOD}+i`)
  await out('off'); await full(false)

  // B -> A: A's layout comes back in one step.
  await go(botA); await out('on')
  if (wide) {
    await full(true)
    await expect(page.locator('.cs-chat.strip.drawer')).toHaveCount(0) // the small chat window folds on any press outside it (the rail click): only the docked sidebar is remembered
  }
  // A -> B: B stays hidden.
  await go(botB); await out('off'); await full(false)
  // ⌘I in B works on B's own layout and does not touch A's.
  await page.keyboard.press(`${MOD}+i`); await out('on')
  await page.keyboard.press(`${MOD}+i`); await out('off')

  // Reload (right after a change, before the debounce): the selected Bot (B) is hidden, and A still comes back as it was.
  await page.reload(); await page.locator('.rail').waitFor()
  await expect(stage).toHaveAttribute('data-stage', 'off')
  await go(botA); await out('on')
  if (wide) { // dock A's chat as the sidebar, leave and return, then reload on A
    await full(true); await page.getByTestId('full-pill').click()
    await page.getByTestId('chat-expand').click(); await expect(page.locator('.cs-chat.strip.expanded')).toBeVisible()
    await go(botB); await out('off'); await go(botA); await expect(page.locator('.cs-chat.strip.expanded')).toBeVisible()
  }
  await page.reload(); await page.locator('.rail').waitFor({ state: 'attached' }) // (full view hides the rail) A selected now: its layout is what opens
  await out('on')
  if (wide) { await full(true); await expect(page.locator('.cs-chat.strip.expanded')).toBeVisible() }
  await go(botB); await out('off')
})
