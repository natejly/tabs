import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

/** The menu bar pill (notch) was cut. An app updated over one that had it saved must start clean: no setting, no error, no helper process. */
test('an old notch setting on disk is ignored: no notch row, search says it was cut, no helper child, no console error', async ({ page, env }) => {
  const file = join(env.root, 'data', 'settings.json')
  const had = JSON.parse(readFileSync(file, 'utf8') || '{}') as Record<string, unknown>
  const hdr = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const st = await (await fetch(`${env.url}/api/settings`, { headers: hdr })).json() as { disabledPlugins?: string[] }
  try {
    writeFileSync(file, JSON.stringify({ ...had, notch: { on: true, hideFullscreen: false, fallback: true, display: '1' } }))
    await fetch(`${env.url}/api/settings`, { method: 'PUT', headers: hdr, body: JSON.stringify({ ...st, disabledPlugins: [...(st.disabledPlugins ?? []), 'notch'] }) }) // the stale plugin-off entry
    await page.reload()
    await page.locator('.rail').waitFor()

    expect(await page.evaluate(() => 'notch' in (window as unknown as { desktop: object }).desktop)).toBe(false) // the preload surface is gone
    await openSettingsPage(page, 'General')
    await expect(page.locator('[data-setting="general.notch"]')).toHaveCount(0)
    await expect(page.getByText(/menu bar pill|Show Bots in the menu bar/i)).toHaveCount(0)

    await page.getByRole('combobox', { name: 'Search settings' }).fill('notch')
    await expect(page.locator('.set-search-gone').first()).toContainText('the notch pill was cut')

    // No helper: none of the app's own child processes is a notch process.
    const children = (() => { try { return execFileSync('pgrep', ['-P', String(env.app.process().pid)], { encoding: 'utf8' }).split('\n').filter(Boolean) } catch { return [] as string[] } })()
    for (const pid of children) expect(execFileSync('ps', ['-o', 'command=', '-p', pid], { encoding: 'utf8' })).not.toMatch(/boathouse-notch/) // not /notch/: this worktree's own path says cut-notch

    // The next local-settings write drops the stale key and keeps the rest.
    await page.evaluate(() => (window as unknown as { desktop: { setDevMode(on: boolean): Promise<void> } }).desktop.setDevMode(false))
    await expect.poll(() => 'notch' in (JSON.parse(readFileSync(file, 'utf8')) as object)).toBe(false)
  } finally {
    await fetch(`${env.url}/api/settings`, { method: 'PUT', headers: hdr, body: JSON.stringify(st) })
  }
})
