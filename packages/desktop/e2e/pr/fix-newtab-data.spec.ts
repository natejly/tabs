import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '../fixtures'

// The New tab's data after an import from the FIXTURE Chrome root (never the owner's profile): favorites titled by site not address, Recent without sign-in pages and repeats, Chrome's own icons.
const FX = join(process.cwd(), 'e2e', 'chrome-fixture', 'Default')
const WIN = 11_644_473_600
const usec = (msAgo: number) => Math.round((Date.now() / 1000 - msAgo / 1000 + WIN) * 1_000_000)
const PNG = '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360f8cfc0f01f0005000201a5f645400000000049454e44ae426082'
const sql = (db: string, s: string) => execFileSync('/usr/bin/sqlite3', [db], { input: s })
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

test('New tab data: favorites by site name, Recent without sign-in steps or repeats, Chrome icons', async ({ page, theme, size: vp }) => {
  test.skip(process.platform !== 'darwin', 'the Chrome reader runs /usr/bin/sqlite3 on macOS')
  test.setTimeout(120_000)
  rmSync(FX, { recursive: true, force: true }); mkdirSync(FX, { recursive: true })
  try {
    writeFileSync(join(FX, 'Bookmarks'), JSON.stringify({ roots: { bookmark_bar: { type: 'folder', children: [
      { type: 'url', name: 'canvas.yale.edu', url: 'https://canvas.yale.edu/', date_added: '0' }, { type: 'url', name: 'Mail', url: 'https://mail.fixture.test/', date_added: '0' }] } } }))
    sql(join(FX, 'History'), `CREATE TABLE urls(url TEXT, title TEXT, visit_count INTEGER, last_visit_time INTEGER);
      INSERT INTO urls VALUES('https://accounts.fixture.test/signin?continue=x','Sign in',1,${usec(1000)});
      INSERT INTO urls VALUES('https://shop.fixture.test/oauth/callback?code=1','Back',1,${usec(2000)});
      INSERT INTO urls VALUES('https://mail.fixture.test/u/0/#inbox','Inbox (2) - me@fixture.test - Mail',3,${usec(3000)});
      INSERT INTO urls VALUES('https://mail.fixture.test/u/1/#inbox','Inbox - you@fixture.test - Mail',2,${usec(4000)});
      INSERT INTO urls VALUES('https://docs.fixture.test/plan','Trip plan',1,${usec(5000)});`)
    sql(join(FX, 'Favicons'), `CREATE TABLE icon_mapping(id INTEGER PRIMARY KEY, page_url TEXT, icon_id INTEGER); CREATE TABLE favicon_bitmaps(id INTEGER PRIMARY KEY, icon_id INTEGER, width INTEGER, image_data BLOB);
      INSERT INTO icon_mapping VALUES(1,'https://mail.fixture.test/',1); INSERT INTO favicon_bitmaps VALUES(1,1,32,X'${PNG}');`)
    await page.reload(); await page.locator('.rail').waitFor()
    const r = await page.evaluate(() => (window as any).desktop.chromeOwner.run('Default', { cookies: false, passwords: false, bookmarks: true, history: true }))
    expect(r.ok).toBe(true)
    await page.locator('.rail .rail-bot').first().click()
    await page.keyboard.press(`${MOD}+t`)
    const body = page.getByTestId('newtab')
    await expect(body.locator('.ntp-tile', { hasText: 'Canvas' })).toBeVisible() // a bookmark titled by its address shows the site's name
    await expect(body.locator('.ntp-tile', { hasText: 'Mail' })).toBeVisible()
    await expect(body.locator('.ntp-tile', { hasText: 'canvas.yale.edu' })).toHaveCount(0)
    const recent = body.locator('section[aria-label="Recent"] [role="option"]')
    // The window carries pages earlier specs visited, so count the fixture's own rows: one Mail (the newest) and the plan, no sign-in or callback rows
    await expect(recent.filter({ hasText: 'Mail' })).toHaveCount(1)
    await expect(recent.filter({ hasText: 'Trip plan' })).toHaveCount(1)
    await expect(recent.filter({ hasText: /Sign in|\bBack\b/ })).toHaveCount(0)
    await expect(body.getByText('Sign in', { exact: true })).toHaveCount(0)
    await expect(body.locator('.ntp-tile', { hasText: 'Mail' }).locator('img.favicon')).toBeVisible({ timeout: 10_000 }) // Chrome's own icon, no fetch
    await expect(body.locator('.ntp-tile', { hasText: 'Canvas' }).locator('.favicon-tile')).toContainText('C') // no icon anywhere: a letter tile, not a globe
    await page.screenshot({ path: `/Users/natejly/Desktop/personal-agent/qa-shots/newtab-data/${vp.width > 1000 ? '1440' : '900'}-newtab-${theme}.png` })
    await page.evaluate(() => (window as any).desktop.chromeOwner.removeAll())
  } finally { rmSync(FX, { recursive: true, force: true }) }
})
