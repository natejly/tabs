import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from '../fixtures'

const here = dirname(fileURLToPath(import.meta.url))
const repo = join(here, '../../../..')
const fixture = join(repo, 'packages/server/src/plugins/mcp/testdata/stdio-fixture.mjs')

test.skip(process.platform !== 'darwin', 'local command servers are sandboxed with the macOS sandbox')

test('add a local command server: sandboxed review of its tools, Running, Not sandboxed absent, remove', async ({ page, env }) => {
  // the native folder picker is a main-process dialog: answer it with the checkout (the fixture and its node_modules live there)
  await env.app.evaluate(({ dialog }, folder) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as never }, repo)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('tab', { name: 'Connections', exact: true }).click()
  await page.getByRole('button', { name: 'Add a custom server' }).click()
  await page.getByRole('dialog', { name: 'Add a custom server' }).getByRole('button', { name: 'Bots', exact: true }).click()
  const dlg = page.getByRole('dialog')
  await dlg.getByText('Local command', { exact: true }).click()

  // pasting a standard mcpServers block only fills the form
  await dlg.getByText('Paste a server block').click()
  await dlg.getByLabel('Server block').fill(JSON.stringify({ mcpServers: { 'E2E Fixture': { command: process.execPath, args: [fixture], env: { E2E_VAR: 'visible-name-hidden-value' } } } }))
  await dlg.getByRole('button', { name: 'Fill the form' }).click()
  await expect(dlg.getByLabel('Name', { exact: true })).toHaveValue('E2E Fixture')
  await expect(dlg.getByLabel('Command', { exact: true })).toHaveValue(process.execPath)
  await expect(dlg.getByLabel('Variable value')).toHaveAttribute('type', 'password')
  await expect(dlg.getByText(/inside a sandbox/)).toBeVisible()

  await dlg.getByRole('button', { name: 'Choose folder…' }).click()
  await expect(dlg.getByText(repo, { exact: true })).toBeVisible()
  await dlg.getByRole('button', { name: 'Connect' }).click()
  await expect(dlg.getByRole('region', { name: 'Tools' })).toContainText('read_file')
  await expect(dlg.getByText('Exact command:')).toBeVisible()
  await dlg.getByRole('button', { name: 'Add' }).click()

  // the server page: running, sandboxed, the secret value never shown
  await expect(page.getByText('Running', { exact: true })).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText('Sandboxed', { exact: true })).toBeVisible()
  await expect(page.getByText('Not sandboxed')).toHaveCount(0)
  await expect(page.getByText('E2E_VAR', { exact: false })).toBeVisible()
  await expect(page.getByText('visible-name-hidden-value')).toHaveCount(0)
  await page.getByRole('button', { name: 'View log' }).click()
  await expect(page.getByLabel('Log')).toBeVisible()

  // remove (two-step confirm), and the process goes with it
  await page.getByRole('button', { name: 'Remove' }).first().click()
  await page.getByRole('button', { name: 'Confirm remove' }).click()
  await expect(page.getByRole('region', { name: 'Connected', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /E2E Fixture/ })).toHaveCount(0)
})
