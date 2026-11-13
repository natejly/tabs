import { test, expect } from '../fixtures'

test('voice widget has no always-on label and icon clicks land on the icon', async ({ page, env }) => {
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
  await page.getByRole('dialog', { name: /^Voice call with/ }).getByRole('button', { name: 'Switch to text' }).click() // the compact in-chat panel; the call screen is the default
  const panel = page.locator('.chat').getByRole('dialog', { name: 'Voice', exact: true })
  await expect(panel).toBeVisible()
  await expect(panel.getByText('Always listening')).toHaveCount(0)
  for (const name of ['Settings', 'Voice thread']) {
    const btn = panel.getByRole('button', { name })
    const box = (await btn.boundingBox())!
    expect(Math.round(box.width)).toBe(28)
    expect(Math.round(box.height)).toBe(28)
    const icon = (await btn.locator('svg').boundingBox())!
    expect(Math.abs(icon.x + icon.width / 2 - (box.x + box.width / 2))).toBeLessThan(1)
    expect(Math.abs(icon.y + icon.height / 2 - (box.y + box.height / 2))).toBeLessThan(1)
    const region = await btn.evaluate((el) => getComputedStyle(el).getPropertyValue('-webkit-app-region') || getComputedStyle(el).getPropertyValue('app-region'))
    expect(region.trim()).toBe('no-drag')
    const before = await btn.getAttribute(name === 'Settings' ? 'aria-expanded' : 'aria-pressed')
    await page.mouse.click(icon.x + icon.width / 2, icon.y + icon.height / 2)
    await expect(btn).not.toHaveAttribute(name === 'Settings' ? 'aria-expanded' : 'aria-pressed', before ?? '')
  }

  await expect(page.locator('.dock')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Talking with/ })).toHaveCount(0)
  const hashes = await env.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => {
    try { return new URL(w.webContents.getURL()).hash } catch { return '' }
  }))
  expect(hashes).not.toContain('#/voice')

  const wave = panel.locator('.vover-wave')
  await expect(wave).toHaveAttribute('data-source', 'user', { timeout: 3000 })
  await page.evaluate(() => { (window as unknown as { __voiceWave?: { mic: number; out: number } }).__voiceWave = { mic: 0, out: 0 } })
  await expect(wave).toHaveAttribute('data-source', 'idle')
  await page.evaluate(() => { (window as unknown as { __voiceWave?: { mic: number; out: number } }).__voiceWave = { mic: 0, out: 0.4 } })
  await expect(wave).toHaveAttribute('data-source', 'agent')
  await page.evaluate(() => { (window as unknown as { __voiceWave?: { mic: number; out: number } }).__voiceWave = { mic: 0.4, out: 0 } })
  await expect(wave).toHaveAttribute('data-source', 'user')
  await page.evaluate(() => { delete (window as unknown as { __voiceWave?: unknown }).__voiceWave })
  await expect(wave).toHaveAttribute('data-source', 'user')

  const log = panel.locator('.vover-log')
  await expect(log).toBeVisible()
  await page.evaluate(() => {
    const push = (window as unknown as { __voicePush?: (who: string, text: string) => void }).__voicePush
    if (!push) throw new Error('no voice push')
    for (let i = 0; i < 12; i++) push(i % 2 ? 'assistant' : 'user', `turn ${i} ${'word '.repeat(8)}`)
  })
  const capped = await log.evaluate((el) => ({
    max: parseFloat(getComputedStyle(el).maxHeight),
    sh: el.scrollHeight,
    ch: el.clientHeight,
    st: el.scrollTop,
  }))
  expect(capped.max).toBeGreaterThan(120)
  expect(capped.max).toBeLessThan(220)
  expect(capped.sh).toBeGreaterThan(capped.ch)
  expect(capped.ch).toBeLessThanOrEqual(capped.max + 1)
  expect(capped.sh - capped.st - capped.ch).toBeLessThan(80)

  await log.evaluate((el) => { el.scrollTop = 0; el.dispatchEvent(new Event('scroll')) })
  await page.evaluate(() => (window as unknown as { __voicePush?: (who: string, text: string) => void }).__voicePush?.('user', 'held up'))
  await expect.poll(async () => log.evaluate((el) => el.scrollTop)).toBeLessThan(40)

  await log.evaluate((el) => { el.scrollTop = el.scrollHeight; el.dispatchEvent(new Event('scroll')) })
  await page.evaluate(() => (window as unknown as { __voicePush?: (who: string, text: string) => void }).__voicePush?.('assistant', 'back at the bottom'))
  await expect.poll(async () => log.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeLessThan(80)
})
