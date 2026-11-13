import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

async function setVoice(page: Page, enabled: boolean) {
  await page.evaluate(async (on) => {
    const { url, token } = await window.desktop.getServerConnection()
    const r = await fetch(`${url}/api/plugins/voice/enabled`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ enabled: on }),
    })
    if (!r.ok) throw new Error(await r.text())
  }, enabled)
}

/** The empty ⌘K palette lists only Bots, Memory and New bot/crew/routine (#126); other apps are found by typing their name. */
async function openMore(page: Page, name: string) {
  await page.locator('.rail').getByRole('button', { name: 'More', exact: true }).click()
  await page.locator('.palette input').fill(name)
}

test('voice plugin settings, More entry, and collapsed thread follow enable', async ({ page }) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(String(e)))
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
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'General')
  const dev = page.getByRole('switch', { name: 'Dev mode' })
  if (await dev.getAttribute('aria-checked') !== 'true') await dev.click()
  await openSettingsPage(page, 'Voice & shortcuts')
  await expect(page.getByRole('slider', { name: 'Speaking speed' })).toBeVisible() // hands-free is always on, so the voice settings show the speed slider

  await openMore(page, 'Voice')
  await expect(page.getByRole('option', { name: 'Voice', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')

  await page.keyboard.press('ControlOrMeta+n')
  await page.locator('.palette input').fill('Bot 01')
  await page.keyboard.press('Enter')
  const mic = page.getByRole('button', { name: 'Hands-free voice' })
  await mic.click()
  await expect(page.getByRole('dialog', { name: /^Voice call with/ })).toBeVisible({ timeout: 15_000 })
  await page.getByRole('dialog', { name: /^Voice call with/ }).getByRole('button', { name: 'Switch to text' }).click() // the compact in-chat panel; the call screen is the default
  const panel = page.locator('.chat').getByRole('dialog', { name: 'Voice', exact: true })
  await expect(panel).toBeVisible()
  const thread = panel.getByRole('button', { name: 'Voice thread' })
  await expect(thread).toHaveAttribute('aria-pressed', 'false')
  await expect(panel.locator('.vover-log')).toHaveCount(0)
  await thread.click()
  await expect(thread).toHaveAttribute('aria-pressed', 'true')
  await expect(panel.locator('.vover-log')).toBeVisible()
  await thread.click()
  await expect(thread).toHaveAttribute('aria-pressed', 'false')
  await expect(panel.locator('.vover-log')).toHaveCount(0)
  await expect(panel).toBeVisible()
  await panel.getByRole('button', { name: 'End call' }).click()

  await setVoice(page, false)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Voice & shortcuts')
  await expect(page.getByRole('slider', { name: 'Speaking speed' })).toHaveCount(0, { timeout: 10_000 })
  await page.keyboard.press('ControlOrMeta+n')
  await page.locator('.palette input').fill('Bot 01')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'Hands-free voice' })).toHaveCount(0)
  await expect(page.locator('.chat').getByRole('dialog', { name: /^Voice/ })).toHaveCount(0)
  await openMore(page, 'Voice')
  await expect(page.getByRole('option', { name: 'Voice', exact: true })).toHaveCount(0)
  await page.keyboard.press('Escape')
  expect(errors).toEqual([])

  await setVoice(page, true)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Voice & shortcuts')
  await expect(page.getByRole('slider', { name: 'Speaking speed' })).toBeVisible({ timeout: 10_000 })
  await openMore(page, 'Voice')
  await expect(page.getByRole('option', { name: 'Voice', exact: true })).toBeVisible()
})
