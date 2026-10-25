import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'

async function setMeetings(page: Page, enabled: boolean) {
  await page.evaluate(async (on) => {
    const { url, token } = await window.desktop.getServerConnection()
    const r = await fetch(`${url}/api/plugins/meetings/enabled`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ enabled: on }),
    })
    if (!r.ok) throw new Error(await r.text())
  }, enabled)
}

test('meetings plugin UI and More entry follow enable', async ({ page }) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.locator('.rail').waitFor()

  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.locator('.palette input').fill('Meetings')
  await page.getByRole('option', { name: 'Meetings', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Meetings' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Start meeting' })).toBeVisible()
  await expect(page.getByLabel('Microphone')).toBeVisible()

  await setMeetings(page, false)
  await expect(page.getByRole('button', { name: 'Start meeting' })).toHaveCount(0, { timeout: 10_000 })
  await expect(page.getByLabel('Microphone')).toHaveCount(0)
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.locator('.palette input').fill('Meetings')
  await expect(page.getByRole('option', { name: 'Meetings', exact: true })).toHaveCount(0)
  await page.keyboard.press('Escape')
  expect(errors).toEqual([])

  await setMeetings(page, true)
  await expect(page.getByRole('button', { name: 'Start meeting' })).toBeVisible({ timeout: 10_000 })
  await expect(page.getByLabel('Microphone')).toBeVisible()
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.locator('.palette input').fill('Meetings')
  await expect(page.getByRole('option', { name: 'Meetings', exact: true })).toBeVisible()
  expect(errors).toEqual([])
})
