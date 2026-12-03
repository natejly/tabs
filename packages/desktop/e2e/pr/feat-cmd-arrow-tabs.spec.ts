import { expect, test } from '../fixtures'
import { openNewTab, openStagePanel } from '../stage'

// Mod Left / Mod Right step to the previous / next tab in strip order (wrapping, like Ctrl+Tab); with text in the message box the caret keeps them.
test('Mod+Left/Right cycle the tabs like Ctrl+Tab and leave a typed message alone', async ({ page }) => {
  test.setTimeout(120_000)
  await page.reload(); await page.locator('.rail').waitFor()
  await expect(page.locator('.cs-chat')).toBeVisible()
  await openStagePanel(page, 'Details')
  await openNewTab(page)
  await openStagePanel(page, 'Library')
  const tabs = page.locator('.top-rail .bs-tab')
  await expect(async () => expect(await tabs.count()).toBeGreaterThanOrEqual(2)).toPass()
  const strip = () => tabs.evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.tabId))
  const cur = async () => page.locator('.top-rail .bs-tab.on').first().getAttribute('data-tab-id')
  const ids = await strip()
  const step = async (key: string, from: string | null, dir: 1 | -1) => {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press(key)
    await expect.poll(cur).toBe(ids[(ids.indexOf(from!) + dir + ids.length) % ids.length])
    return cur()
  }
  let at = await cur()
  // A full lap forward, then back, wraps at both ends exactly as Ctrl+Tab does.
  for (let i = 0; i < ids.length; i++) at = await step('ControlOrMeta+ArrowRight', at, 1)
  for (let i = 0; i < ids.length; i++) at = await step('ControlOrMeta+ArrowLeft', at, -1)
  const viaCtrlTab = await step('Control+Tab', at, 1)
  expect(await step('ControlOrMeta+ArrowLeft', viaCtrlTab, -1)).toBe(at)

  // Text in the message box: Mod+Left is the caret's, so the tab stays.
  const box = page.locator('.composer textarea').first()
  if (await box.isVisible()) {
    const before = await cur()
    await box.fill('hello')
    await box.press('ControlOrMeta+ArrowLeft')
    expect(await cur()).toBe(before)
    expect(await box.inputValue()).toBe('hello')
    await box.fill('')
    await box.press('ControlOrMeta+ArrowRight') // empty: it switches
    await expect.poll(cur).toBe(ids[(ids.indexOf(before!) + 1) % ids.length])
  }
})
