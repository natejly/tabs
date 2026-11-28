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

/** The empty ⌘K palette lists only Bots, Memory and New bot/crew/routine (#126); other apps are found by typing their name. */
async function openMore(page: Page, name: string) {
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.locator('.palette input').fill(name)
}

test('meetings plugin UI and More entry follow enable', async ({ page }) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.locator('.rail').waitFor()

  await openMore(page, 'Meetings')
  await page.getByRole('option', { name: /^Meetings\b/ }).first().click() // the ⌘N box row's name carries its shortcut or verb hint
  await expect(page.getByRole('heading', { level: 1, name: 'Meetings' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Start meeting' })).toBeVisible()
  await expect(page.getByLabel('Microphone')).toBeVisible()

  await setMeetings(page, false)
  await expect(page.getByRole('button', { name: 'Start meeting' })).toHaveCount(0, { timeout: 10_000 })
  await expect(page.getByLabel('Microphone')).toHaveCount(0)
  await openMore(page, 'Meetings')
  await expect(page.getByRole('option', { name: /^Meetings\b/ }).first()).toHaveCount(0)
  await page.keyboard.press('Escape')
  expect(errors).toEqual([])

  await setMeetings(page, true)
  await expect(page.getByRole('button', { name: 'Start meeting' })).toBeVisible({ timeout: 10_000 })
  await expect(page.getByLabel('Microphone')).toBeVisible()
  await openMore(page, 'Meetings')
  await expect(page.getByRole('option', { name: /^Meetings\b/ }).first()).toBeVisible()
  expect(errors).toEqual([])
})
