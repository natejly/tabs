import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '../fixtures'
import { openNewTab, openSessions } from '../stage'

// ⌘T typed search has no Bookmarks heading (a bookmark is a History row); coding headings read "Coding", not "Sessions".
// The bookmark comes from an import of the FIXTURE Chrome root (never the owner's profile).
const FX = join(process.cwd(), 'e2e', 'chrome-fixture', 'Default')

test('⌘T typed search: bookmark under History, no Bookmarks group; the Import back button reads Coding', async ({ page, env }) => {
  test.skip(process.platform !== 'darwin', 'the Chrome reader runs /usr/bin/sqlite3 on macOS')
  test.setTimeout(120_000)
  rmSync(FX, { recursive: true, force: true }); mkdirSync(FX, { recursive: true })
  try {
    writeFileSync(join(FX, 'Bookmarks'), JSON.stringify({ roots: { bookmark_bar: { type: 'folder', children: [{ type: 'url', name: 'Zebrafish notes', url: 'https://zebrafish.fixture.test/', date_added: '0' }] } } }))
    await page.reload(); await page.locator('.rail').waitFor()
    expect((await page.evaluate(() => (window as any).desktop.chromeOwner.run('Default', { cookies: false, passwords: false, bookmarks: true, history: false }))).ok).toBe(true)
    await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
    if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
    await openNewTab(page)
    const root = page.getByTestId('newtab')
    await root.getByRole('combobox').fill('zebrafish')
    await expect(root.getByRole('option', { name: /Zebrafish notes/ })).toBeVisible({ timeout: 10_000 })
    await expect(root.locator('.ntp-head h3', { hasText: 'History' })).toBeVisible()
    await expect(root.locator('.ntp-head h3', { hasText: 'Bookmarks' })).toHaveCount(0)
    await page.evaluate(() => (window as any).desktop.chromeOwner.removeAll())

    await page.keyboard.press('Escape')
    await openSessions(page)
    await page.getByTestId('sessions-import').first().click()
    await expect(page.getByRole('button', { name: 'Back to coding' })).toHaveText('Coding')
  } finally { rmSync(FX, { recursive: true, force: true }) }
})
