import { createCipheriv, pbkdf2Sync } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'
import { shotPath } from '../shot'

// The owner's import, against a made-up profile in the FIXTURE Chrome root (BOATHOUSE_CHROME_ROOT) with a made-up key: never a real browser or keyring.
const FX = join(process.cwd(), 'e2e', 'chrome-fixture', 'Default')
const mac = process.platform === 'darwin'
const COOKIE = 'FIXTURE-cookie-value-7319', PASSWORD = 'FIXTURE-password-value-4471'
const enc = (v: string, prefix = mac ? 'v10' : 'v11') => { const c = createCipheriv('aes-128-cbc', pbkdf2Sync('fixture-keychain-password', 'saltysalt', mac ? 1003 : 1, 16, 'sha1'), Buffer.alloc(16, 0x20)); return Buffer.concat([Buffer.from(prefix), c.update(v), c.final()]) }
const usec = (s: number) => BigInt(s + 11_644_473_600) * 1_000_000n

function profile() {
  const now = Math.floor(Date.now() / 1000)
  rmSync(FX, { recursive: true, force: true }); mkdirSync(FX, { recursive: true })
  const db = (name: string, schema: string, sql: string, rows: (string | Buffer | bigint)[][]) => { const d = new DatabaseSync(join(FX, name)); d.exec(schema); const q = d.prepare(sql); for (const r of rows) q.run(...r); d.close() }
  db('Cookies', 'CREATE TABLE cookies(host_key, name, value, encrypted_value, path, expires_utc, is_secure, is_httponly, samesite)', "INSERT INTO cookies VALUES(?, ?, '', ?, '/', ?, 1, 1, 1)",
    [['.shop.example', 'sid', enc(COOKIE), usec(now + 86_400)], ['.locked.example', 'sid', enc('x', 'v20'), usec(now + 86_400)]])
  db('Login Data', 'CREATE TABLE logins(origin_url, username_value, password_value, blacklisted_by_user)', 'INSERT INTO logins VALUES(?, ?, ?, 0)', [['https://shop.example/', 'sam', enc(PASSWORD)]])
  db('History', 'CREATE TABLE urls(url, title, visit_count, last_visit_time)', 'INSERT INTO urls VALUES(?, ?, 3, ?)', [['https://recipes.example/soup', 'Soup recipe', usec(now - 60)]])
  writeFileSync(join(FX, 'Bookmarks'), JSON.stringify({ roots: { bookmark_bar: { type: 'folder', children: [{ type: 'url', name: 'Fixture Docs', url: 'https://docs.example/' }, { type: 'folder', name: 'Fixture Folder', children: [{ type: 'url', name: 'Deep', url: 'https://deep.example/' }] }] } } }))
  writeFileSync(join(FX, 'Preferences'), JSON.stringify({ default_search_provider_data: { template_url_data: { url: 'https://duckduckgo.com/?q={searchTerms}' } } }))
}
const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const p = join(dir, n); try { return statSync(p).isDirectory() ? files(p) : [p] } catch { return [] } })

test('import: only what is ticked, counts, no duplicates, honest about what was left, and removable', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(240_000)
  const shot = (n: string) => page.screenshot({ path: shotPath('fix-chrome-import', `${vp.width > 1000 ? 'large' : 'small'}-${n}-${theme}.png`) })
  const call = async (m: string, p: string, body?: unknown) => (await fetch(env.url + p, { method: m, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })).json() as Promise<any>
  const titles = async () => (await call('GET', '/api/bookmarks')).items.map((b: { title: string }) => b.title).sort()
  const status = () => page.evaluate(() => (window as any).desktop.chromeOwner.status())
  await page.locator('.rail').waitFor()
  await page.evaluate(() => (window as any).desktop.chromeOwner.removeAll())
  for (const b of (await call('GET', '/api/bookmarks')).items) await call('DELETE', `/api/bookmarks/${b.id}`)
  await call('POST', '/api/bookmarks', { title: 'My own', url: 'https://own.example/' })
  profile()
  try {
    await page.reload(); await page.locator('.rail').waitFor() // bookmarks are loaded before the import: it still has to show up without a restart
    await openSettingsPage(page, 'browser')
    const sec = page.getByRole('region', { name: 'Import from Chrome', exact: true })
    const open = async (name: string) => { await sec.getByRole('button', { name }).click(); return page.getByRole('dialog', { name: /Chrome/ }) }
    let sheet = await open('Import from Chrome…')
    for (const n of [/Sign-ins \(cookies\)/, /Bookmarks/, /History/]) await expect(sheet.getByRole('checkbox', { name: n })).toBeChecked()
    await sheet.getByRole('button', { name: 'Count what is there' }).click()
    await expect(sheet.locator('.cis-n')).toHaveText(['2', '1', '2', '1']) // bookmarks, history, sign-ins, passwords
    await shot('pick')
    for (const n of [/Sign-ins \(cookies\)/, /Passwords/]) await sheet.getByRole('checkbox', { name: n }).uncheck() // left out: nothing of them is read
    await sheet.getByRole('button', { name: 'Import', exact: true }).click()
    await expect(sheet.getByRole('status').locator('div')).toHaveText(['2bookmarks', '1pages of history'])
    expect(await status()).toMatchObject({ cookies: 0, passwords: 0, bookmarks: 2, history: 1 })
    expect(await titles()).toEqual(['Deep', 'Fixture Docs', 'Fixture Folder', 'My own'])
    await sheet.getByRole('button', { name: 'Use DuckDuckGo here too' }).click()
    await expect.poll(async () => (await call('GET', '/api/settings')).searchEngine).toBe('duckduckgo')
    await shot('done')
    await sheet.getByRole('button', { name: 'Done', exact: true }).click()
    expect((await page.evaluate(() => (window as any).desktop.chromeOwner.suggest('recip'))).rows[0].url).toBe('https://recipes.example/soup')

    // Again, now with sign-ins: nothing doubles, and the sign-in Tabs cannot open is said out loud.
    sheet = await open('Import again')
    for (const n of [/Sign-ins \(cookies\)/, /Passwords/]) await sheet.getByRole('checkbox', { name: n }).check()
    await sheet.getByRole('button', { name: 'Import', exact: true }).click()
    await expect(sheet).toContainText('1 sign-in is locked in a way Tabs cannot open')
    expect(await status()).toMatchObject({ cookies: 1, passwords: 1, bookmarks: 2, history: 1 })
    expect(await titles()).toEqual(['Deep', 'Fixture Docs', 'Fixture Folder', 'My own'])
    await shot('done-signins')
    await sheet.getByRole('button', { name: 'Done', exact: true }).click()
    // Sign-in values are nowhere the server keeps (so not in sync or backups) and not in the sealed store as plain text.
    const kept = [...files(join(env.root, 'data')), join(env.root, 'user', 'chrome-import.bin')]
    for (const f of kept) for (const v of [COOKIE, PASSWORD]) expect(readFileSync(f).includes(v), `${f} holds a sign-in`).toBe(false)

    // Cancelled part way: nothing is written.
    await page.evaluate(() => (window as any).desktop.chromeOwner.removeAll())
    const stopped = await page.evaluate(() => { const o = (window as any).desktop.chromeOwner; const r = o.run('Default', { cookies: true, passwords: true, bookmarks: true, history: true }); void o.cancel(); return r })
    expect(stopped).toMatchObject({ ok: false, cancelled: true })
    expect(await status()).toMatchObject({ cookies: 0, passwords: 0, bookmarks: 0, history: 0 })
    expect((await page.evaluate(() => (window as any).desktop.chromeOwner.run('Default', { cookies: true, passwords: true, bookmarks: true, history: true }))).ok).toBe(true)

    // A damaged file: said so, and what was imported before stays.
    writeFileSync(join(FX, 'Bookmarks'), '{"roots":')
    sheet = await open('Import again')
    await sheet.getByRole('button', { name: 'Import', exact: true }).click()
    await expect(sheet.getByRole('heading', { name: 'Partly imported from Chrome' })).toBeVisible()
    await expect(sheet).toContainText('Could not read: bookmarks.')
    expect(await status()).toMatchObject({ bookmarks: 2 })
    await shot('damaged')
    await sheet.getByRole('button', { name: 'Done', exact: true }).click()

    await sec.getByRole('button', { name: 'Remove imported data' }).click()
    await page.getByRole('button', { name: 'Remove', exact: true }).click()
    await expect.poll(titles).toEqual(['My own'])
    expect(await status()).toMatchObject({ cookies: 0, passwords: 0, bookmarks: 0, history: 0 })
  } finally {
    await page.evaluate(() => (window as any).desktop.chromeOwner.removeAll()).catch(() => {})
    rmSync(FX, { recursive: true, force: true })
  }
})
