import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

type Cfg = { branchPrefix?: string; worktreeLocation?: string; autoCleanup?: boolean }
const headers = (env: { token: string }) => ({ authorization: `Bearer ${env.token}`, 'content-type': 'application/json' })
const cfg = async (env: { url: string; token: string }) => (await (await fetch(`${env.url}/api/claude-code/config`, { headers: headers(env) })).json()) as Cfg

const open = async (page: import('@playwright/test').Page) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Connections')
  await page.getByRole('button', { name: /Claude Code/ }).first().click()
}
const row = (page: import('@playwright/test').Page, id: string) => page.locator(`[data-setting="${id}"]`)

test('worktree controls show with today\'s defaults, save, refuse a bad prefix and survive a reload', async ({ page, env }, info) => {
  info.annotations.push({ type: 'allow-console-error', description: 'status of 400' }) // the bad prefix is refused by the server on purpose
  await open(page)
  await expect(row(page, 'coding.branch-prefix')).toBeVisible()
  await expect(row(page, 'coding.worktree-location')).toContainText('Inside the repo')
  const sw = row(page, 'coding.worktree-cleanup').getByRole('switch')
  await expect(sw).toBeChecked()

  await row(page, 'coding.worktree-location').getByRole('combobox').click()
  await page.getByRole('option', { name: /One folder for every repo/ }).click()
  await expect(row(page, 'coding.worktree-location').getByRole('button', { name: 'Choose folder' })).toBeVisible()
  await expect.poll(async () => (await cfg(env)).worktreeLocation).toBe('folder')

  const prefix = row(page, 'coding.branch-prefix').locator('input')
  await prefix.fill('bad prefix')
  await prefix.blur()
  await expect(page.getByText(/letters, digits/)).toBeVisible()
  expect((await cfg(env)).branchPrefix).toBeUndefined()
  await prefix.fill('boathouse/')
  await prefix.blur()
  await expect.poll(async () => (await cfg(env)).branchPrefix).toBe('boathouse/')

  await sw.click()
  await expect.poll(async () => (await cfg(env)).autoCleanup).toBe(false)

  await page.reload()
  await page.locator('.rail').waitFor()
  await open(page)
  await expect(row(page, 'coding.branch-prefix').locator('input')).toHaveValue('boathouse/')
  await expect(row(page, 'coding.worktree-location')).toContainText('One folder for every repo')
  await expect(row(page, 'coding.worktree-cleanup').getByRole('switch')).not.toBeChecked()
})
