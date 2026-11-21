import { expect, test } from '../fixtures'

// The speaking rings are larger than the art box; the "LISTENING · BOT" label sat under the outer ring and was struck through by it.
test('voice call label clears the outer ring', async ({ page, boot }) => {
  await page.addInitScript(() => {
    ;(window as any).__voiceMockAudio = true
    navigator.mediaDevices.getUserMedia = async () => { const c = new AudioContext(), d = c.createMediaStreamDestination(), o = c.createOscillator(); o.connect(d); o.start(); return d.stream }
  })
  await boot()
  await page.locator('.rail-tile[aria-label="Bot 01"]').click()
  await expect(page.getByRole('region', { name: 'Chat with Bot 01' })).toBeVisible() // the click swaps the open Main chat (#828)
  await page.getByRole('button', { name: 'Hands-free voice' }).click()
  await expect(page.getByRole('dialog', { name: /Voice call with/ })).toBeVisible({ timeout: 15_000 })
  await page.evaluate(() => { ;(window as any).__voiceWave = { mic: 0.8, out: 0 } })
  await page.waitForTimeout(600)
  const ring = (await page.locator('.call-ring2').boundingBox())!
  const label = (await page.locator('.call-label').boundingBox())!
  expect(label.y).toBeGreaterThanOrEqual(ring.y + ring.height - 1)
  await page.screenshot({ path: '/Users/natejly/Desktop/personal-agent/qa-shots/vqa2-b/after-call-label.png' })
})
