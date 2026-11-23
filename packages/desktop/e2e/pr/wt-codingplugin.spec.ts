import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

async function setCoding(page: Page, enabled: boolean) {
  await page.evaluate(async (on) => {
    const { url, token } = await window.desktop.getServerConnection()
    const r = await fetch(`${url}/api/plugins/claude-code/enabled`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ enabled: on }),
    })
    if (!r.ok) throw new Error(await r.text())
  }, enabled)
}

const sessionCopy = /Your Bot starts Claude Code sessions from chat\.|\d+ running, \d+ queued/

test('coding plugin UI, settings and More entry follow enable and do not stop sessions', async ({ page }, info) => {
  test.setTimeout(120_000)
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }) // this spec turns the plugin off straight at the server, so the plugin's own pollers (SessionAutoOpen 2s, SessionsPanel 4s) get one 404 in the ~10ms before the window syncs and unmounts them; useCodingSessions itself stops at once
  const errors: string[] = []
  const stops: string[] = []
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('request', (req) => {
    if (req.method() === 'POST' && /\/(stop|interrupt)(\?|$)/.test(new URL(req.url()).pathname)) stops.push(req.url())
  })
  await page.locator('.rail').waitFor()

  await page.locator('.rail').getByRole('button', { name: 'Search', exact: true }).click()
  await page.locator('.palette input').fill('Coding')
  await expect(page.getByRole('option', { name: /^Coding\b/ }).first()).toBeVisible() // the ⌘N box row's name carries its shortcut or verb hint
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Advanced')
  const dev = page.getByRole('switch', { name: 'Dev mode' })
  if (await dev.getAttribute('aria-checked') !== 'true') await dev.click()
  await expect(page.getByRole('combobox', { name: 'Coding session view' })).toHaveCount(0)

  await openSettingsPage(page, 'Apps')
  await page.getByRole('region', { name: 'Apps', exact: true }).getByRole('button', { name: /Claude Code/ }).click()
  await expect(page.getByText(sessionCopy)).toBeVisible()

  await setCoding(page, false)
  await expect(page.getByText(sessionCopy)).toHaveCount(0, { timeout: 10_000 })
  await expect(page.getByRole('heading', { name: 'Repos' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'General')
  await expect(page.getByRole('combobox', { name: 'Coding session view' })).toHaveCount(0)
  await page.locator('.rail').getByRole('button', { name: 'Search', exact: true }).click()
  await page.locator('.palette input').fill('Coding')
  await expect(page.getByRole('option', { name: /^Coding\b/ }).first()).toHaveCount(0)
  await page.keyboard.press('Escape')
  expect(stops).toEqual([])
  expect(errors).toEqual([])

  await setCoding(page, true)
  await expect(page.getByRole('heading', { name: 'Coding' })).toHaveCount(0) // the Session view row is gone; sessions always open in Terminal
  await page.locator('.rail').getByRole('button', { name: 'Search', exact: true }).click()
  await page.locator('.palette input').fill('Coding')
  await expect(page.getByRole('option', { name: /^Coding\b/ }).first()).toBeVisible() // the ⌘N box row's name carries its shortcut or verb hint
  await page.keyboard.press('Escape')
  await openSettingsPage(page, 'Apps')
  await page.getByRole('region', { name: 'Apps', exact: true }).getByRole('button', { name: /Claude Code/ }).click()
  await expect(page.getByText(sessionCopy)).toBeVisible({ timeout: 10_000 })
  expect(stops).toEqual([])
  expect(errors).toEqual([])
})
