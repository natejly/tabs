import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// Settings > Serving > Add a computer: the command, one-click copy, and the live waiting > connected status, in every project (light and dark, small and large). The full join runs the real
// boathouse-daemon CLI against this throwaway server, so it needs Tailscale on this computer (the listener binds the tailnet address); without it the spec skips.
const run = promisify(execFile)
const CLI = join(dirname(fileURLToPath(import.meta.url)), '../../../../bin/boathouse-daemon')
const SHOTS = join(dirname(fileURLToPath(import.meta.url)), '../artifacts/pairing')

async function openAddComputer(page: Page): Promise<boolean> {
  await openSettingsPage(page, 'backends')
  const section = page.getByText('Let other computers use this server', { exact: true })
  await expect(section).toBeVisible()
  const box = section.locator('xpath=../..') // the section's own stack: the page has other "Turn on…" buttons
  const add = box.getByRole('button', { name: 'Add a computer', exact: true })
  const turnOn = box.getByRole('button', { name: 'Turn on', exact: true })
  await expect(add.or(turnOn).or(page.getByText(/Tailscale is not installed|Tailscale has no address/))).toBeVisible({ timeout: 15_000 })
  if (await turnOn.isVisible()) await turnOn.click({ timeout: 10_000 }).catch(() => {}) // disabled when Tailscale is missing: the skip below
  const ok = await add.waitFor({ timeout: 60_000 }).then(() => true, () => false) // the first `tailscale ip` from the app can take a while
  if (!ok) return false
  await add.click()
  await expect(page.getByRole('dialog', { name: 'Add a computer' })).toBeVisible()
  return true
}

test.describe('Add a computer', () => {
  test('copyable command, then waiting, then connected once the CLI joins', async ({ page }, info) => {
    test.skip(!(await openAddComputer(page)), 'needs Tailscale on this computer')
    const dlg = page.getByRole('dialog', { name: 'Add a computer' })
    const cmd = dlg.locator('.cmd-box code')
    await expect(cmd).toHaveText(/^boathouse-daemon join http:\/\/100\.\d+\.\d+\.\d+:\d+ \d{8}$/)
    await expect(dlg.getByText('Waiting for the other computer…')).toBeVisible()
    await expect(dlg.getByText(/Works once · expires in \d+:\d\d/)).toBeVisible()
    await dlg.getByRole('button', { name: 'Copy' }).click()
    await expect(dlg.getByRole('button', { name: 'Copied' })).toBeVisible()
    mkdirSync(SHOTS, { recursive: true })
    await dlg.screenshot({ path: join(SHOTS, `${info.project.name}-waiting.png`) })

    const [, addr, code] = (await cmd.textContent())!.match(/join (\S+) (\d+)/)!
    const root = mkdtempSync(join(tmpdir(), 'bh-pair-e2e-'))
    const env = { ...process.env, BOATHOUSE_DATA_ROOT: root }
    try {
      const out = await run(CLI, ['join', addr!, code!, '--start', '--label', 'e2e-box', '--timeout', '30'], { env, timeout: 60_000 })
      expect(out.stdout).toContain('✓ connected')
      await expect(dlg.getByText('is connected. It can now run tools for this server.')).toBeVisible({ timeout: 15_000 })
      await expect(dlg.getByText('e2e-box', { exact: true })).toBeVisible()
      await expect(dlg.getByRole('button', { name: 'Done' })).toBeVisible()
      await dlg.screenshot({ path: join(SHOTS, `${info.project.name}-connected.png`) })
    } finally {
      await run(CLI, ['stop'], { env, timeout: 30_000 }).catch(() => {})
      rmSync(root, { recursive: true, force: true })
    }
  })
})
