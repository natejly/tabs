import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// Join links: Add a computer shows one (with copy) next to the terminal command, and Settings > Serving > Pair another computer takes one.
// Add a computer needs Tailscale on this computer (the listener binds the tailnet address); without it that test skips.

async function openAddComputer(page: Page): Promise<boolean> {
  await openSettingsPage(page, 'backends')
  const section = page.getByText('Let other computers use this server', { exact: true })
  await expect(section).toBeVisible()
  const box = page.getByRole('region', { name: 'This computer’s server' })
  const add = box.getByRole('button', { name: 'Add a computer', exact: true })
  const turnOn = box.getByRole('button', { name: 'Turn on', exact: true })
  await expect(add.or(turnOn).or(page.getByText(/Tailscale is not installed|Tailscale has no address/))).toBeVisible({ timeout: 15_000 })
  if (await turnOn.isVisible()) await turnOn.click({ timeout: 10_000 }).catch(() => {})
  if (!(await add.waitFor({ timeout: 60_000 }).then(() => true, () => false))) return false
  await add.click()
  return true
}

test('Add a computer shows a copyable join link and the command for the same code', async ({ page }, info) => {
  test.skip(!(await openAddComputer(page)), 'needs Tailscale on this computer')
  const dlg = page.getByRole('dialog', { name: 'Add a computer' })
  const app = dlg.getByRole('group', { name: 'Tabs app on the other computer' })
  const term = dlg.getByRole('group', { name: 'Or a terminal there, no app needed' })
  const link = (await app.locator('.cmd-box code').textContent())!
  expect(link).toMatch(/^boathouse:\/\/join\?v=1&n=[A-Za-z0-9_-]+$/)
  const nodes = JSON.parse(Buffer.from(new URL(link).searchParams.get('n')!, 'base64url').toString('utf8')) as { url: string; code: string }[]
  await expect(term.locator('.cmd-box code')).toHaveText(`boathouse-daemon join ${nodes[0]!.url} ${nodes[0]!.code}`)
  await expect(app.getByText('Settings > Serving > Pair another computer')).toBeVisible()
  await app.getByRole('button', { name: 'Copy' }).click()
  await expect(app.getByRole('button', { name: 'Copied' })).toBeVisible()
  await expect(term.getByRole('button', { name: 'Copy' })).toBeVisible() // each box keeps its own state
  await dlg.screenshot({ path: info.outputPath('add-computer.png') })
})

test('Pair another computer takes a join link and refuses a bad one', async ({ page }, info) => {
  await openSettingsPage(page, 'backends')
  await page.getByRole('button', { name: 'Pair another computer' }).click()
  const dlg = page.getByRole('dialog', { name: 'Pair another computer' })
  const field = dlg.getByLabel('Join link')
  await dlg.getByText('Or use a join link').click()
  await expect(field).toBeVisible()
  await expect(dlg.getByLabel('Join link')).toHaveCount(1) // once, though the form is shared with Advanced
  await field.fill('boathouse://join?v=1&n=nope')
  await dlg.getByRole('button', { name: 'Join', exact: true }).click()
  await expect(dlg.getByRole('alert').filter({ hasText: 'not a valid join link' })).toBeVisible()
  await dlg.screenshot({ path: info.outputPath('pair-new-server.png') })
})
