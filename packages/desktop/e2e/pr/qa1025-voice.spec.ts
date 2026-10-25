import { test, expect } from '../fixtures'

test('voice call persists across chat switch, blur, Escape on a menu, and ends only from the dock', async ({ page }) => {
  await page.addInitScript(() => {
    ;(window as unknown as { __voiceMockAudio?: boolean }).__voiceMockAudio = true
    const nav = navigator as Navigator & { mediaDevices: MediaDevices }
    if (!nav.mediaDevices) Object.defineProperty(nav, 'mediaDevices', { value: {}, configurable: true })
    nav.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext()
      const dest = ctx.createMediaStreamDestination()
      const osc = ctx.createOscillator()
      osc.connect(dest)
      osc.start()
      return dest.stream
    }
  })
  await page.reload()
  await page.locator('.rail').waitFor()
  const open = async (name: string) => {
    await page.keyboard.press('ControlOrMeta+k')
    await page.locator('.palette input').fill(name)
    await page.keyboard.press('Enter')
  }
  await open('Bot 01')
  const mic = page.getByRole('button', { name: 'Hands-free voice' })
  await mic.click()
  await expect(mic).toHaveAttribute('aria-pressed', 'true', { timeout: 15_000 })
  // #172 removed the dock entry: the call lives in the chat's voice panel and the app-level provider.
  const panel = page.locator('.chat').getByRole('dialog', { name: 'Voice' })
  await expect(panel).toBeVisible()

  // switch Bots, open settings, blur / hidden document: the call is not hung up
  await open('Bot 02')
  await page.evaluate(() => { window.dispatchEvent(new Event('blur')); document.dispatchEvent(new Event('visibilitychange')) })
  await page.keyboard.press('ControlOrMeta+k')
  await page.keyboard.press('Escape') // closes the palette, must not hang up
  await page.keyboard.press('ControlOrMeta+,')
  await page.waitForTimeout(500)
  await open('Bot 01')
  await expect(page.getByRole('button', { name: /hands-free voice/i })).toHaveAttribute('aria-pressed', 'true')
  await expect(panel).toBeVisible()

  // only the owner ends it
  await page.getByRole('button', { name: /hands-free voice/i }).click()
  await expect(page.getByRole('button', { name: /hands-free voice/i })).toHaveAttribute('aria-pressed', 'false')
})
