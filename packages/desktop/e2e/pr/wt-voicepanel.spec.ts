import { test, expect } from '../fixtures'

test('hands-free panel sits in the chat and its settings are the live voice', async ({ page }) => {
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
  await page.keyboard.press('ControlOrMeta+n')
  await page.locator('.palette input').fill('Bot 01')
  await page.keyboard.press('Enter')
  const mic = page.getByRole('button', { name: 'Hands-free voice' })
  await mic.click()
  await expect(mic).toHaveAttribute('aria-pressed', 'true', { timeout: 15_000 })
  await page.getByRole('dialog', { name: /^Voice call with/ }).getByRole('button', { name: 'Switch to text' }).click() // the compact in-chat panel; the call screen is the default
  const panel = page.locator('.chat').getByRole('dialog', { name: 'Voice', exact: true })
  await expect(panel).toBeVisible()
  await panel.getByRole('button', { name: 'Settings' }).click()
  await expect(panel.getByRole('form', { name: 'Voice settings' })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'General' })).toHaveCount(0)
  const speed = panel.getByLabel('Voice speed')
  await expect(speed).toHaveValue('190') // default is 190 wpm since 88f98196
  await speed.evaluate((el) => {
    const input = el as HTMLInputElement
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    set?.call(input, '170')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await page.waitForFunction(() => window.desktop.voice.getSettings().then((s) => s.speechWpm === 170))
})
