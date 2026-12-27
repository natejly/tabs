import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

/**
 * Backends: a list of servers this computer is paired to, switchable from ⌘K and Settings > Serving.
 * Never confirms a switch (that relaunches the shared app): it cancels the dialog, and removes only a non-active, unreachable backend.
 * The second backend is written into the throwaway data folder's settings.json (main reads it on each call); the file is restored afterwards.
 */
const DEAD = 'http://127.0.0.1:9' // nothing listens: reads as offline fast
const SECRET = 'owner-token-must-never-reach-the-page'

test.describe.configure({ mode: 'serial' })

let file = '', original = ''
test.beforeAll(({ env }) => { file = join(env.root, 'data', 'settings.json'); try { original = readFileSync(file, 'utf8') } catch { original = '' } })
test.afterAll(() => { try { writeFileSync(file, original || '{}') } catch { /* gone */ } })

const addRemote = () => {
  const cur = original ? JSON.parse(original) : {}
  const local = { id: 'local', name: 'This Mac (local)', url: 'http://localhost', token: '', kind: 'local', pairedAt: 1, lastUsedAt: 1 }
  const linux = { id: 'linux1', name: 'sliger-ubuntu', url: DEAD, token: SECRET, kind: 'remote', pairedAt: 2, lastUsedAt: 2 }
  writeFileSync(file, JSON.stringify({ ...cur, backends: [local, linux], activeBackendId: 'local', remoteServer: null }))
}

test.beforeEach(addRemote)

test('the page never sees a token: not in the list, not in getRemoteServer', async ({ page }) => {
  const seen = await page.evaluate(async () => JSON.stringify([await window.desktop.listBackends!(), await window.desktop.getRemoteServer()]))
  expect(seen).toContain('sliger-ubuntu')
  expect(seen).not.toContain(SECRET)
  expect(seen).not.toMatch(/token/i)
})

test('⌘K "Serving settings…" opens Settings > Serving', async ({ page }) => {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette-list').waitFor()
  await page.keyboard.insertText('>Serving settings')
  await page.getByRole('option', { name: /Serving settings…/ }).first().click()
  await expect(page.getByRole('button', { name: 'Pair another computer' })).toBeVisible()
  await expect(page.getByTestId('backend-chip')).toHaveCount(0)
})

test('Settings > Serving: rename, and remove a non-active backend after confirming', async ({ page }) => {
  // Dev mode stays off: Serving is an everyday page, like the chip and the palette entry above.
  expect(await page.evaluate(() => document.documentElement.hasAttribute('data-dev'))).toBe(false)
  await openSettingsPage(page, 'backends')
  const sec = page.locator('.settings-page')
  await expect(sec.getByRole('button', { name: 'Pair another computer' })).toBeVisible()
  const row = sec.locator('.set-row').filter({ hasText: 'sliger-ubuntu' })
  await expect(row).toContainText(DEAD)
  await row.getByRole('button', { name: 'Rename' }).click()
  const dlg = page.getByRole('dialog', { name: 'Rename server' })
  await dlg.getByRole('textbox', { name: 'Name' }).fill('Linux box')
  await dlg.getByRole('button', { name: 'Save' }).click()
  const renamed = sec.locator('.set-row').filter({ hasText: 'Linux box' })
  await expect(renamed).toBeVisible()
  expect(JSON.parse(readFileSync(file, 'utf8')).backends.find((b: { id: string }) => b.id === 'linux1').name).toBe('Linux box')
  await renamed.getByRole('button', { name: 'Remove' }).click()
  const ok = page.getByRole('alertdialog', { name: /Remove Linux box\?/ })
  await expect(ok).toContainText('Nothing on')
  await ok.getByRole('button', { name: 'Remove' }).click()
  await expect(sec.locator('.set-row').filter({ hasText: 'Linux box' })).toHaveCount(0)
  expect(JSON.parse(readFileSync(file, 'utf8')).backends.map((b: { id: string }) => b.id)).toEqual(['local'])
  await expect(sec.locator('.set-row').filter({ hasText: '(local)' }).getByRole('button', { name: 'Remove' })).toHaveCount(0) // local is not deletable
})
