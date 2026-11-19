import { test, expect } from '../fixtures'

test('plain chat is not a voice turn and gains no speak control', async ({ page }) => {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill('Bot 01')
  await page.keyboard.press('Enter')
  const box = page.locator('.composer textarea')
  await box.fill('hello there')
  await box.press('Enter')
  const transcript = page.locator('.transcript')
  await expect(transcript).toContainText('Mock reply:', { timeout: 20_000 })
  await expect(transcript).not.toContainText('voice conversation')
  await expect(page.locator('.composer-wrap').getByRole('button', { name: /read aloud|spoken prose/i })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Hands-free voice' })).toBeVisible()
})
