import { expect, test } from '../fixtures'

async function openBot(page: import('@playwright/test').Page, name: string) {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill(name)
  await page.keyboard.press('Enter')
  await expect(page.locator('.composer textarea')).toBeVisible()
}

test('#137 holding the command key badges data-shortcut elements; release hides them', async ({ page }) => {
  await page.locator('.rail').waitFor()
  const mod = process.platform === 'darwin' ? 'Meta' : 'Control'
  await page.keyboard.down(mod)
  await expect(page.locator('.kbd-hints kbd').first()).toBeVisible({ timeout: 5000 })
  await page.keyboard.up(mod)
  await expect(page.locator('.kbd-hints')).toHaveCount(0)
})

test('#135 scrolling up shows Jump to latest, clicking it returns to the bottom', async ({ page }) => {
  await openBot(page, 'Bot 05')
  const box = page.locator('.composer textarea')
  const long = Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n\n')
  for (const t of ['qa-jump-one', 'qa-jump-two']) {
    await box.fill(`${t}\n\n${long}`)
    await box.press('Enter')
    await expect(page.locator('.transcript').getByText(`Mock reply`).last()).toBeVisible({ timeout: 30_000 })
  }
  const scroller = page.locator('.transcript').locator('xpath=ancestor-or-self::*[contains(@class,"chat") or contains(@class,"scroll")][1]')
  void scroller
  await page.locator('.transcript').evaluate((el) => {
    let n: HTMLElement | null = el as HTMLElement
    while (n && n.scrollHeight <= n.clientHeight + 5) n = n.parentElement
    n?.scrollTo({ top: 0 })
  })
  await expect(page.getByRole('button', { name: 'Jump to latest' })).toBeVisible({ timeout: 5000 })
  await page.getByRole('button', { name: 'Jump to latest' }).click()
  await expect(page.getByRole('button', { name: 'Jump to latest' })).toHaveCount(0, { timeout: 5000 })
})

test('#126 the empty palette stays minimal and typed search finds a Bot', async ({ page }) => {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette-list').waitFor()
  await expect(page.getByRole('option', { name: 'Template: Coding', exact: true })).toHaveCount(0)
  await page.locator('.palette input').fill('Bot 07')
  await expect(page.getByRole('option', { name: /Bot 07/ }).first()).toBeVisible()
})
