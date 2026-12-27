import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '../fixtures'
import { shotsDir } from '../shots'

// The ⌘T New tab is laid out (its stylesheet was dropped by the full-view dock merge), and neither Bookmarks nor Favorites are on it.
// Bookmarks come from an import of the FIXTURE Chrome root (never the owner's profile); the throwaway Bot is pinned in the rail.
const FX = join(process.cwd(), 'e2e', 'chrome-fixture', 'Default')
const SHOTS = shotsDir('fix-newtab-page')
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

test('New tab: styled sections and tiles, no Bookmarks group or Favorites', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(120_000)
  rmSync(FX, { recursive: true, force: true }); mkdirSync(FX, { recursive: true })
  try {
    writeFileSync(join(FX, 'Bookmarks'), JSON.stringify({ roots: { bookmark_bar: { type: 'folder', children: [
      { type: 'url', name: 'Mail', url: 'https://mail.fixture.test/', date_added: '0' }, { type: 'url', name: 'Schedule', url: 'https://sched.fixture.test/', date_added: '0' }] } } }))
    const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
    const crews = await (await fetch(`${env.url}/api/crews`, { headers: auth })).json() as { layout: { order: string[]; pins: string[] } }
    const put = await fetch(`${env.url}/api/crews/layout`, { method: 'PUT', headers: auth, body: JSON.stringify({ order: crews.layout.order, pins: [env.throwaway] }) })
    expect(put.ok).toBe(true)
    await fetch(`${env.url}/api/files`, { method: 'POST', headers: auth, body: JSON.stringify({ agentId: env.throwaway, name: 'Notes.md', text: '# n' }) })
    await page.reload(); await page.locator('.rail').waitFor()
    expect((await page.evaluate(() => (window as any).desktop.chromeOwner.run('Default', { cookies: false, passwords: false, bookmarks: true, history: false }))).ok).toBe(true)
    await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
    await page.keyboard.press(`${MOD}+t`)
    const body = page.getByTestId('newtab')
    await expect(body).toBeVisible()

    // Styled: the stylesheet is loaded (centred column, spaced sections, grid tiles, muted right-aligned time).
    const css = (sel: string, prop: string) => body.locator(sel).first().evaluate((e, p) => getComputedStyle(e).getPropertyValue(p), prop)
    expect(await css('.ntp-col', 'max-width')).toBe('880px')
    expect(parseFloat(await css('.ntp-sec', 'margin-top'))).toBeGreaterThan(0)
    expect(parseFloat(await css('.ntp-row:not(.ntp-session)', 'column-gap'))).toBeGreaterThan(0)
    expect(parseFloat(await css('.ntp-row:not(.ntp-session)', 'height'))).toBe(36)
    const row = body.locator('section[aria-label="Library"] .ntp-item').first() // a big picture, the name and what it is under it
    await expect(row).toBeVisible()
    const [thumb, label] = await Promise.all([row.locator('.file-thumb').boundingBox(), row.locator('.truncate').first().boundingBox()])
    expect(label!.y).toBeGreaterThan(thumb!.y + thumb!.height - 1)

    // Bookmarks: no group, no bar, and no Favorites.
    await expect(body.locator('section[aria-label="Bookmarks"], section[aria-label="Favorites"]')).toHaveCount(0)
    await expect(body.getByTestId('bookmarks-bar')).toHaveCount(0)
    await expect(body.getByText('Mail')).toHaveCount(0)
    await page.mouse.move(1, 1)
    await page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? 'large' : 'small'}-newtab-${theme}.png` })
    await page.evaluate(() => (window as any).desktop.chromeOwner.removeAll())
  } finally { rmSync(FX, { recursive: true, force: true }) }
})
