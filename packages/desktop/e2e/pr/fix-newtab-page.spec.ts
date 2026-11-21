import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '../fixtures'

// The ⌘T New tab is laid out (its stylesheet was dropped by the full-view dock merge), and Favorites (what is starred in Tabs) are not Bookmarks (Chrome's).
// Bookmarks come from an import of the FIXTURE Chrome root (never the owner's profile); the favorite is the throwaway Bot pinned in the rail.
const FX = join(process.cwd(), 'e2e', 'chrome-fixture', 'Default')
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/fix-newtab-page'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

test('New tab: styled sections and tiles, Bookmarks are Chrome bookmarks, Favorites are pinned items', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(120_000)
  mkdirSync(SHOTS, { recursive: true })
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
    expect(await css('.ntp-col', 'margin-left')).not.toBe('0px')
    expect(parseFloat(await css('.ntp-sec', 'margin-top'))).toBeGreaterThan(0)
    expect(await css('.ntp-tiles', 'display')).toBe('grid')
    expect(parseFloat(await css('.ntp-tiles', 'column-gap'))).toBeGreaterThan(0)
    expect(parseFloat(await css('.ntp-tile-ico', 'border-top-left-radius'))).toBeGreaterThan(0)
    expect(parseFloat(await css('.ntp-row', 'column-gap'))).toBeGreaterThan(0)
    expect(parseFloat(await css('.ntp-row', 'height'))).toBe(30)
    const row = body.locator('section[aria-label="Library"] .ntp-row').first()
    await expect(row).toBeVisible()
    const [name, age] = await Promise.all([row.locator('.truncate').first().boundingBox(), row.locator('.ntp-age').boundingBox()])
    expect(age!.x - (name!.x + name!.width)).toBeGreaterThan(8) // the time is apart from the name, at the right edge
    expect(await row.locator('.ntp-age').evaluate((e) => getComputedStyle(e).color)).not.toBe(await row.locator('.truncate').first().evaluate((e) => getComputedStyle(e).color))

    // Bookmarks: the imported Chrome bookmarks, as tiles. Favorites: the pinned Bot, and no bookmarks.
    const bookmarks = body.locator('section[aria-label="Bookmarks"]')
    await expect(bookmarks.locator('.ntp-tile')).toHaveCount(2)
    await expect(bookmarks.locator('.ntp-tile', { hasText: 'Mail' })).toBeVisible()
    const favs = body.locator('section[aria-label="Favorites"]')
    await expect(favs.locator('.ntp-row', { hasText: 'Throwaway' })).toBeVisible()
    await expect(favs.getByText('Mail')).toHaveCount(0)
    await expect(favs.getByText('Schedule')).toHaveCount(0)
    await page.mouse.move(1, 1)
    await page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? 'large' : 'small'}-newtab-${theme}.png` })
    await page.evaluate(() => (window as any).desktop.chromeOwner.removeAll())
  } finally { rmSync(FX, { recursive: true, force: true }) }
})
