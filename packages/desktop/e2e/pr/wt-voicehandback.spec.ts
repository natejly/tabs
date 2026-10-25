import { test, expect } from '../fixtures'

test('the voice thread log is in the call panel', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __voiceMockAudio?: boolean }
    w.__voiceMockAudio = true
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
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill('Bot 01')
  await page.keyboard.press('Enter')
  const mic = page.getByRole('button', { name: 'Hands-free voice' })
  await mic.click()
  await expect(mic).toHaveAttribute('aria-pressed', 'true', { timeout: 15_000 })
  const panel = page.locator('.chat').getByRole('dialog', { name: 'Voice' })
  await panel.getByRole('button', { name: 'Voice thread' }).click()
  await expect(panel.getByRole('log')).toBeVisible()
})
