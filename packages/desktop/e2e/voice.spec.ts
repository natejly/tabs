import { test, expect } from './fixtures'

test('voice: hands-free toggle and push-to-talk with mocked audio', async ({ page }) => {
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
  await page.locator('.palette input').fill('Hands-free voice')
  await expect(page.getByRole('option', { name: /Hands-free voice/ })).toBeVisible()
  await page.keyboard.press('Escape')

  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill('Bot 01')
  await page.keyboard.press('Enter')
  const mic = page.getByRole('button', { name: 'Hands-free voice' })
  await expect(mic).toBeVisible()
  await expect(mic).toHaveAttribute('aria-pressed', 'false')
  await expect(mic).toHaveAttribute('title', 'Hands-free voice')

  await page.waitForFunction(() => !!(window as unknown as { __voice?: { down(): void } }).__voice)
  await page.evaluate(() => (window as unknown as { __voice: { down(): void } }).__voice.down())
  await expect(page.getByRole('status', { name: 'Recording' })).toBeVisible()
  await page.evaluate(() => (window as unknown as { __voice: { up(): void } }).__voice.up())
  await expect(page.locator('.composer textarea')).toHaveValue('mocked transcript', { timeout: 20_000 })
  await page.locator('.composer textarea').fill('')

  await mic.click()
  await expect(mic).toHaveAttribute('aria-pressed', 'true', { timeout: 15_000 })
  await expect(page.locator('.voice-mic.on .boat-live')).toBeVisible()
  // Hands-free opens the call screen, which covers the composer: hang up from it.
  await page.getByRole('dialog', { name: /^Voice call with/ }).getByRole('button', { name: 'End', exact: true }).click()
  await expect(mic).toHaveAttribute('aria-pressed', 'false')
})
