import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, setMainSize, test } from '../fixtures'
import { devOn } from '../devMode'
import { openSettingsPage } from '../settingsNav'

/** The simpler Settings: five pages and Advanced, Dev mode's three pages, rows that moved onto the Bot, and search. */
const PLAIN = ['General', 'Models', 'Safety', 'Connections', 'Shortcuts', 'Advanced']
const DEV = ['Agent tuning', 'Engines & Macs', 'Server & logs']

const openSettings = (page: Page) => page.getByRole('button', { name: 'Settings', exact: true }).click()
const names = (page: Page) => page.locator('.set-nav [role=tab]').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))
const search = async (page: Page, q: string) => {
  const box = page.getByRole('combobox', { name: 'Search settings' })
  await box.fill(q)
  return page.locator('.set-search-list') // the options sit in a listbox inside it; removed-setting notes sit beside the listbox
}
const headers = (env: { token: string }) => ({ authorization: `Bearer ${env.token}`, 'content-type': 'application/json' })

test('the nav is five pages and Advanced; Dev mode adds its three', async ({ page }) => {
  await openSettings(page)
  expect(await names(page)).toEqual(PLAIN)
  await devOn(page)
  expect(await names(page)).toEqual([...PLAIN, ...DEV])
})

test('every page renders its own sections', async ({ page }) => {
  await openSettings(page)
  const expected: Record<string, string[]> = {
    General: ['Look and feel', 'Browser', 'Time and work', 'Dev mode'],
    Models: ['Connect', 'Models', 'Coding agents', 'Spending'],
    Safety: ['Stop everything', 'What Bots can do', 'Your data'],
    Connections: ['Apps', 'Skills', 'Phone alerts'],
    Shortcuts: ['Shortcuts'],
    Advanced: ['Models', 'Work'],
  }
  for (const [name, sections] of Object.entries(expected)) {
    await page.locator('.set-nav').getByRole('tab', { name, exact: true }).click()
    await expect(page.locator('.settings-page'), name).toBeVisible()
    for (const s of sections) await expect(page.locator('.settings-page').getByRole('heading', { name: s, exact: true }).first(), `${name}: ${s}`).toBeVisible()
  }
  await devOn(page)
  for (const [name, section] of [['Agent tuning', 'Agent loop'], ['Engines & Macs', 'Engines & Macs'], ['Server & logs', 'Errors by surface']] as const) {
    await page.locator('.set-nav').getByRole('tab', { name, exact: true }).click()
    await expect(page.locator('.settings-page').getByRole('heading', { name: section }).first(), name).toBeVisible()
  }
})

test('search finds a moved row and lands on it, and sends a Bot setting to the Bot', async ({ page }) => {
  await openSettings(page)
  // a page row that moved (Phone notifications became the Notifications row in Connections)
  const list = await search(page, 'phone notifications')
  await expect(list.getByRole('option').first()).toContainText('Notifications')
  await expect(list.getByRole('option').first()).toContainText('Connections')
  await list.getByRole('option').first().click()
  await expect(page.locator('.set-nav').getByRole('tab', { name: 'Connections', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('[data-setting="general.notifications"]')).toHaveClass(/set-hit/)
  // an old name finds the row it merged into
  await expect((await search(page, 'spend by model')).getByRole('option').first()).toContainText('Models')
  // a row that moved onto the Bot opens that Bot's editor on the right tab
  await (await search(page, 'search memories')).getByRole('option').first().click()
  await expect(page.getByRole('tab', { name: 'Memory', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('[data-setting="memory.this-bot"]')).toBeVisible()
  await openSettings(page) // the Bot's settings are the Details tab now (no dialog to cancel): back to the Settings page
  // Dev rows stay out of results without Dev mode
  await expect((await search(page, 'compaction')).getByText('No setting matches')).toBeVisible()
})

test('a Bot setting that moved onto the Bot saves to the same place', async ({ page, env }) => {
  const agents = async () => (await (await fetch(`${env.url}/api/agents`, { headers: headers(env) })).json()) as { id: string; name: string; kind: string; autonomy?: string; skipPermissions?: boolean; allowTools?: string[] }[]
  const bot = (await agents()).find((a) => a.kind === 'bot')!
  await fetch(`${env.url}/api/agents/${bot.id}`, { method: 'PATCH', headers: headers(env), body: JSON.stringify({ allowTools: ['web_search'] }) })
  await openSettings(page)
  await (await search(page, 'standing permissions')).getByRole('option').first().click()
  const level = page.locator('[data-setting="autonomy.skip-permissions"]').getByRole('combobox')
  await level.selectOption('ask')
  await expect.poll(async () => (await agents()).find((a) => a.id === bot.id)?.autonomy).toBe('careful')
  // the always-allowed list is the same stored list the old Standing permissions roll-up read
  await expect(page.locator('[data-setting="autonomy.standing"]')).toContainText(/web|search/i)
  await page.locator('[data-setting="autonomy.standing"]').getByRole('button', { name: /^Remove/ }).click()
  await expect.poll(async () => (await agents()).find((a) => a.id === bot.id)?.allowTools ?? []).toEqual([])
  // routines and memory are tabs of the same editor
  for (const t of ['Routines', 'Memory', 'Spending']) {
    await page.getByRole('tab', { name: t, exact: true }).click()
    await expect(page.getByRole('tab', { name: t, exact: true })).toHaveAttribute('aria-selected', 'true')
  }
  await expect(page.locator('[data-setting="usage.cap-per-bot"]')).toHaveCount(0) // shown read-only; the limit itself is in Models
})

test('the daily limit still saves the same budget fields, now from Models', async ({ page, env }) => {
  const budget = async () => ((await (await fetch(`${env.url}/api/settings`, { headers: headers(env) })).json()) as { budget: { dailyUsdTotal: number; dailyUsdPerBot: number; hardStop: boolean } }).budget
  await openSettings(page)
  await openSettingsPage(page, 'Models')
  await page.getByRole('combobox', { name: 'Daily limit, all Bots' }).selectOption('25')
  await expect.poll(async () => (await budget()).dailyUsdTotal).toBe(25)
  await page.getByRole('combobox', { name: 'Daily limit, all Bots' }).selectOption('0')
  await expect.poll(async () => (await budget()).dailyUsdTotal).toBe(0)
  await page.getByRole('button', { name: 'See usage' }).click()
  await expect(page.locator('.settings-page').getByRole('heading', { name: 'Usage' })).toBeVisible()
  await page.getByRole('button', { name: 'Models', exact: true }).click()
  await expect(page.getByRole('combobox', { name: 'Daily limit, all Bots' })).toBeVisible()
})

test('at 900px the page list still works as the nav, and below 760px it is a select', async ({ page, env, size }) => {
  await setMainSize(env.app, page, 900, 700)
  await openSettings(page)
  expect(await names(page)).toEqual(PLAIN)
  await page.locator('.set-nav').getByRole('tab', { name: 'Safety', exact: true }).click()
  await expect(page.locator('.settings-page').getByRole('heading', { name: 'Stop everything' })).toBeVisible()
  await page.locator('.set-nav').getByRole('tab', { name: 'Advanced', exact: true }).click()
  await expect(page.locator('.settings-page').getByRole('heading', { name: 'Work' })).toBeVisible()
  await setMainSize(env.app, page, 700, 700)
  await expect(page.getByLabel('Settings page', { exact: true })).toBeVisible()
  await page.getByLabel('Settings page', { exact: true }).selectOption({ label: 'Models' })
  await expect(page.locator('.settings-page').getByRole('heading', { name: 'Spending' })).toBeVisible()
  await setMainSize(env.app, page, size.width, size.height)
})

test('a removed row has no control, search says where it went, and its stored value still works', async ({ page, env }) => {
  await openSettings(page)
  for (const name of ['Corner radius', 'Chat width', 'Message bubbles', 'Show Bot edits in documents', 'Animated avatar', 'Show what the Bot is doing', 'Hide in full screen', 'Waiting on you', 'Describe your style']) {
    for (const tabName of PLAIN) {
      await page.locator('.set-nav').getByRole('tab', { name: tabName, exact: true }).click()
      await expect(page.locator('.settings-page').getByText(name, { exact: true }), `${name} on ${tabName}`).toHaveCount(0)
    }
  }
  const list = await search(page, 'radius')
  await expect(list.getByRole('note').first()).toContainText('Removed: one fixed look')
  await expect(list.getByRole('option')).toHaveCount(0)
  // a value saved before the row went is still applied: the corner scale follows it
  await fetch(`${env.url}/api/settings`, { method: 'PUT', headers: headers(env), body: JSON.stringify({ radius: 'sharp' }) })
  await page.reload()
  await page.locator('.rail').waitFor()
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--radius-md').trim())).toBe('4px')
  await fetch(`${env.url}/api/settings`, { method: 'PUT', headers: headers(env), body: JSON.stringify({ radius: 'default' }) })
})

// Screenshots for review (not part of the gate): SETTINGS_SHOTS=<dir> pnpm exec playwright test ... -g screenshots
test('screenshots of every page', async ({ page, env, theme }) => {
  const dir = process.env.SETTINGS_SHOTS
  test.skip(!dir, 'set SETTINGS_SHOTS to a folder')
  test.setTimeout(240_000)
  mkdirSync(dir!, { recursive: true })
  await devOn(page)
  for (const width of [1440, 900]) {
    await setMainSize(env.app, page, width, 900)
    await openSettings(page)
    const labels = [...PLAIN, ...DEV]
    for (const label of labels) {
      await page.locator('.set-nav').getByRole('tab', { name: label, exact: true }).click()
      await page.waitForTimeout(900)
      await page.screenshot({ path: join(dir!, `${label.toLowerCase().replace(/[^a-z]+/g, '-')}-${width}-${theme}.png`) })
    }
  }
  // the Bot editor: where the Bot's own settings went
  await setMainSize(env.app, page, 1440, 900)
  await openSettings(page)
  await (await search(page, 'search memories')).getByRole('option').filter({ hasText: 'On each Bot' }).click()
  for (const tab of ['General', 'Memory', 'Routines', 'Spending']) {
    await page.locator('#bot-editor').getByRole('tab', { name: tab, exact: true }).click()
    await page.waitForTimeout(900)
    await page.screenshot({ path: join(dir!, `bot-editor-${tab.toLowerCase()}-1440-${theme}.png`) })
  }
})
