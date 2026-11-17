import { shotPath } from '../shot'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

/** Visual QA for every Settings page (6 plain, 9 with Dev mode). SHOTS=before|after picks the folder. */
const SHOTS = process.env.SHOTS === 'before' ? 'before' : 'after'
const out = shotPath('settings3-qa', SHOTS)

const PLAIN = ['General', 'Models', 'Safety', 'Connections', 'Voice & shortcuts', 'Advanced']
const DEV = ['Agent tuning', 'Engines & Macs', 'Server & logs']

async function setDev(page: Page, on: boolean) {
  await page.evaluate((v) => (window as unknown as { desktop: { setDevMode(on: boolean): Promise<void> } }).desktop.setDevMode(v), on)
  await page.reload()
  await page.locator('.rail').waitFor()
}

const openMore = (page: Page) => page.locator('.settings-page .more-toggle[aria-expanded=false]').evaluateAll((els) => els.forEach((e) => (e as HTMLElement).click()))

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
  await expect(page.getByRole('combobox', { name: 'Timezone' })).toHaveCount(0) // Timezone moved to Advanced
  await openSettingsPage(page, 'Advanced')
  await expect(page.getByRole('combobox', { name: 'Timezone' })).toBeVisible()
  await expect(page.getByText("Use this computer's zone")).toHaveCount(0)
  await expect(page.getByText('How the bot sees web pages')).toHaveCount(0)
  await expect(page.getByLabel('Morning note')).toHaveCount(0) // the morning note became the Briefings card's morning briefing
  await openSettingsPage(page, 'Voice')
  await expect(page.getByRole('switch', { name: 'Hands-free' })).toHaveCount(0)
  await expect(page.getByRole('combobox', { name: 'Dictation' })).toHaveCount(0) // the engine select is Advanced
  await setDev(page, true)
  await openSettings(page)
  await openSettingsPage(page, 'Engines & Macs') // Voice engines is a section there
  await expect(page.getByLabel('Dictation')).toBeVisible()
  await expect(page.getByLabel(/Push-to-talk shortcut/)).toBeVisible()
  await page.getByRole('region', { name: 'Built-in features', exact: true }).getByRole('button', { name: /Meetings/ }).click() // the briefings card is in the Meetings app detail
  await expect(page.getByRole('region', { name: 'Before meetings', exact: true })).toBeVisible()
  await page.locator('.back').first().click()
  await openSettingsPage(page, 'Agent tuning')
  await expect(page.getByRole('radiogroup', { name: 'Context preset' })).toBeVisible()
  // the autonomy level lives on Privacy & Approvals, visible without Dev mode
  await openSettingsPage(page, 'Safety')
  await expect(page.getByRole('radiogroup', { name: 'Autonomy level' })).toBeVisible()
})

test('t313: defaults on, dev-only Autonomy and Prompt size, no Model, Session view or Hands-free rows (Autonomy is on Approvals & privacy)', async ({ page }) => {
  await setDev(page, false)
  await openSettings(page)
  await openSettingsPage(page, 'Connections') // Phone alerts
  await expect(page.getByRole('switch', { name: 'Notifications' })).toBeChecked()
  for (const n of ['Prompt size', 'Model', 'Coding session view']) await expect(page.getByRole('combobox', { name: n, exact: true })).toHaveCount(0)
  await openSettingsPage(page, 'Advanced') // webhooks: 'Let other apps start routines' is on Advanced
  await expect(page.getByRole('switch', { name: 'Let other apps start routines' })).toBeChecked()
  await openSettingsPage(page, 'Voice')
  await expect(page.locator('.set-row-label', { hasText: 'Dictate in a chat' })).toBeVisible() // fn vs shortcut hint depends on Input Monitoring
  await expect(page.getByRole('slider', { name: 'Speaking speed' })).toHaveAttribute('max', '300')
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
