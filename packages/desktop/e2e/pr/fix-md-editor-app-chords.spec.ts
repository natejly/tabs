import { expect, test } from '../fixtures'
import { openLibraryFile } from '../library'

// Mod+, (Settings) and Mod+1-9 (the Nth sidebar item) work with the caret in the markdown document editor; Mod+I stays italic there (lib/inEditor.ts appKey).
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

test('markdown editor: Mod+I stays italic; Mod+, opens Settings; Mod+1 and Mod+2 open the 1st and 2nd Bot', async ({ page }) => {
  await openLibraryFile(page, 'Bot 01', 'notes.md')
  const pm = page.locator('[data-md-editor] .ProseMirror').first()
  await expect(pm).toBeVisible()
  const layout = () => page.locator('.top-rail').getAttribute('data-layout')
  const settings = () => page.locator('.settings:visible').count()
  const bot = () => page.locator('.rail-bot[aria-current="page"]').getAttribute('data-id')
  const focusEditor = async () => { await pm.click(); await expect(pm).toBeFocused() }

  // held back: italic wins over the app's Mod+I
  await focusEditor()
  const before = { layout: await layout(), bot: await bot() }
  await page.keyboard.press(`${MOD}+a`)
  await page.keyboard.press(`${MOD}+i`)
  await expect(pm.locator('em').first()).toBeVisible()
  await page.keyboard.press(`${MOD}+i`) // toggle back so the fixture file stays as it was
  expect({ layout: await layout(), bot: await bot(), settings: await settings() }).toEqual({ ...before, settings: 0 })

  // Mod+1 and Mod+2: the sidebar's first and second Bot (Bot 01 may already be the first, so the second is the discriminating one)
  const ids = await page.locator('.rail-bot').evaluateAll((els) => els.map((e) => e.getAttribute('data-id')))
  expect(ids.length).toBeGreaterThan(1)
  await focusEditor()
  await page.keyboard.press(`${MOD}+2`)
  await expect.poll(bot).toBe(ids[1])
  await page.locator(`.rail-bot[data-id="${ids[0]}"]`).click()
  await page.locator(`.rail-bot[data-id="${before.bot}"]`).click()
  await expect(pm).toBeVisible()
  await focusEditor()
  await page.keyboard.press(`${MOD}+1`)
  await expect.poll(bot).toBe(ids[0])

  // Mod+, : Settings
  await page.locator(`.rail-bot[data-id="${before.bot}"]`).click()
  await expect(pm).toBeVisible()
  await focusEditor()
  await page.keyboard.press(`${MOD}+,`)
  await expect.poll(settings).toBe(1)
})
