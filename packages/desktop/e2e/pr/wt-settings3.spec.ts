import { shotPath } from '../shot'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'

/** Visual QA for every Settings tab. SHOTS=before|after picks the folder. */
const SHOTS = process.env.SHOTS === 'before' ? 'before' : 'after'
const out = shotPath('settings3-qa', SHOTS)

const PLAIN = ['General', 'Autonomy', 'Appearance', 'Apps', 'Devices', 'Voice', 'Routines', 'Models', 'Usage', 'Health', 'Memory', 'Activity']
const DEV = ['Computer', 'Context', 'Limits', 'Loop log', 'Raw health']

async function setDev(page: Page, on: boolean) {
  await page.evaluate((v) => (window as unknown as { desktop: { setDevMode(on: boolean): Promise<void> } }).desktop.setDevMode(v), on)
  await page.reload()
  await page.locator('.rail').waitFor()
}

async function openSettings(page: Page) {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(page.locator('.settings')).toBeVisible()
}

async function shotTab(page: Page, project: string, mode: string, name: string) {
  const tab = page.locator('.set-nav [role=tab]').filter({ hasText: name }).first()
  await tab.click()
  await expect(page.locator('.settings-page')).toBeVisible()
  const file = name.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  mkdirSync(out, { recursive: true })
  await page.locator('.settings-page').screenshot({ path: join(out, `${project}-${mode}-${file}.png`) })
}

for (const name of PLAIN) {
  test(`settings ${name}`, async ({ page }, info) => {
    test.setTimeout(120_000)
    const project = info.project.name
    for (const on of [false, true]) {
      await setDev(page, on)
      await openSettings(page)
      await shotTab(page, project, on ? 'tweaker' : 'plain', name)
    }
  })
}

test('general rows and dev-only voice controls', async ({ page }) => {
  test.setTimeout(90_000)
  await setDev(page, false)
  await openSettings(page)
  await expect(page.getByRole('combobox', { name: 'Timezone' })).toBeVisible()
  await expect(page.getByText("Use this computer's zone")).toHaveCount(0)
  await expect(page.getByText('How the bot sees web pages')).toHaveCount(0)
  await page.locator('.set-nav').getByRole('tab', { name: 'Routines', exact: true }).click()
  await expect(page.getByLabel('Morning note')).toBeVisible()
  const box = await page.locator('.set-row-label', { hasText: 'Morning note' }).boundingBox()
  expect(box && box.height < 40 && box.width > 80).toBe(true)
  await page.locator('.set-nav').getByRole('tab', { name: 'Voice', exact: true }).click()
  await expect(page.getByRole('switch', { name: 'Hands-free' })).toHaveCount(0)
  await expect(page.getByLabel('Dictation')).toHaveCount(0)
  await setDev(page, true)
  await openSettings(page)
  await page.locator('.set-nav').getByRole('tab', { name: 'Voice', exact: true }).click()
  await expect(page.getByLabel('Dictation')).toBeVisible()
  await expect(page.getByLabel(/Push-to-talk shortcut/)).toBeVisible()
  await page.locator('.set-nav').getByRole('tab', { name: 'Context', exact: true }).click()
  await expect(page.getByRole('radiogroup', { name: 'Context preset' })).toBeVisible()
  // Autonomy moved to its own Settings page (#208), visible without Dev mode
  await page.locator('.set-nav').getByRole('tab', { name: 'Autonomy', exact: true }).click()
  await expect(page.getByRole('combobox', { name: 'Autonomy level' })).toBeVisible()
})

test('t313: defaults on, dev-only Autonomy and Prompt size, no Model, Session view or Hands-free rows (Autonomy is its own page)', async ({ page }) => {
  await setDev(page, false)
  await openSettings(page)
  await expect(page.getByRole('switch', { name: 'Notifications' })).toBeChecked()
  for (const n of ['Autonomy', 'Prompt size', 'Model', 'Coding session view']) await expect(page.getByRole('combobox', { name: n, exact: true })).toHaveCount(0)
  await page.locator('.set-nav').getByRole('tab', { name: 'Health', exact: true }).click()
  await expect(page.getByRole('switch', { name: 'Incoming webhooks' })).toBeChecked()
  await page.locator('.set-nav').getByRole('tab', { name: 'Models', exact: true }).click()
  await expect(page.getByRole('switch', { name: 'Quick checks' })).toBeChecked()
  await page.locator('.set-nav').getByRole('tab', { name: 'Voice', exact: true }).click()
  await expect(page.locator('.set-row-label', { hasText: 'Shortcut' })).toBeVisible() // fn vs shortcut hint depends on Input Monitoring
  await expect(page.getByRole('slider', { name: 'Live voice speed' })).toHaveAttribute('max', '300')
})

for (const name of DEV) {
  test(`settings ${name} (dev)`, async ({ page }, info) => {
    test.setTimeout(120_000)
    const project = info.project.name
    await setDev(page, false)
    await openSettings(page)
    await expect(page.locator('.set-nav [role=tab]').filter({ hasText: name })).toHaveCount(0)
    await setDev(page, true)
    await openSettings(page)
    await shotTab(page, project, 'tweaker', name)
  })
}
