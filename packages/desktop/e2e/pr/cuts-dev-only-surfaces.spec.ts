import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const devOn = async (page: Page) => {
  await page.keyboard.press(`${MOD}+Shift+t`)
  await expect(page.getByText('Dev mode on')).toBeVisible()
}
const settingsApps = async (page: Page) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Apps')
}
const computerTab = async (page: Page, id: string) => {
  await page.locator(`.rail-bot[data-id="${id}"]`).click()
  const open = page.getByRole('button', { name: 'Show side panel' })
  if (await open.count()) await open.click()
  await page.getByRole('tab', { name: 'Computer' }).click()
}

test('crews: visible in plain mode, New crew does not need Dev mode, and a crew member keeps its own rail row', async ({ page, env }) => {
  const h = { authorization: `Bearer ${env.token}` }
  const { crews } = (await (await fetch(`${env.url}/api/crews`, { headers: h })).json()) as { crews: { memberIds: string[] }[] }
  const agents = (await (await fetch(`${env.url}/api/agents`, { headers: h })).json()) as { id: string; isMain?: boolean; hidden?: boolean; archived?: boolean }[]
  const member = crews.flatMap((c) => c.memberIds).find((id) => agents.some((a) => a.id === id && !a.hidden && !a.archived && !a.isMain))!
  const rail = page.locator('.rail')
  await expect(rail.locator('.rail-folder, .rail-row-crew').first()).toBeVisible()
  await expect(rail.locator(`[data-id="${member}"]`).first()).toBeVisible() // a crew is just a room: its members stay on the rail
  await rail.locator('.rail-folder, .rail-row-crew').first().click()
  await expect(page.getByRole('tab', { name: 'Thread' })).toHaveCount(0)
  await expect(page.getByRole('tab', { name: 'Activity' })).toHaveCount(0)
  await page.keyboard.press('ControlOrMeta+n')
  await page.locator('.palette-list').waitFor()
  await expect(page.getByRole('option', { name: 'New crew', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await rail.locator(`[data-id="${member}"]`).first().click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Crews' })).toBeVisible()
  await page.keyboard.press('Escape')
})

test('package install UI: plain mode keeps Add a custom app, hides catalog and URL install', async ({ page }) => {
  await settingsApps(page)
  await expect(page.getByRole('button', { name: /Add a custom app/ })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Get more plugins' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Install from URL/ })).toHaveCount(0)
  await devOn(page)
  await openSettingsPage(page, 'Engines & plugins') // the catalog moved to Advanced
  await expect(page.getByRole('region', { name: 'Get more plugins' })).toBeVisible()
  await expect(page.getByRole('button', { name: /Install from URL/ })).toBeVisible()
})

test('box screen view: plain mode shows the terminal only; Dev mode adds Screen', async ({ page, env }) => {
  await computerTab(page, env.throwaway)
  await expect(page.getByRole('heading', { name: "Bot's computer" })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Terminal sessions' })).toBeVisible()
  await expect(page.getByTestId('computer-view')).toHaveCount(0)
  await expect(page.getByRole('heading', { name: /Screen/ })).toHaveCount(0)
  await devOn(page)
  const view = page.getByTestId('computer-view')
  await expect(view.getByRole('button', { name: 'Screen' })).toHaveAttribute('aria-pressed', 'true')
})
