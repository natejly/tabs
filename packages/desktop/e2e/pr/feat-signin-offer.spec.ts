import http from 'node:http'
import { execFileSync } from 'node:child_process'
import { createCipheriv, pbkdf2Sync } from 'node:crypto'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '../fixtures'

// At a login page the owner's tab offers to fill a saved login, or to bring this one site's sign-in from a FIXTURE Chrome profile (BOATHOUSE_CHROME_ROOT, never the real one).
// The page is a local server with a login form; no real site, no real account.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/feat-signin-offer'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const FX = join(process.cwd(), 'e2e', 'chrome-fixture', 'Default')
const KEY = pbkdf2Sync('fixture-keychain-password', 'saltysalt', 1003, 16, 'sha1')
const WIN = 11_644_473_600
const enc = (plain: string) => { const c = createCipheriv('aes-128-cbc', KEY, Buffer.alloc(16, 0x20)); return Buffer.concat([Buffer.from('v10'), c.update(Buffer.from(plain)), c.final()]).toString('hex') }
const sqlite = (db: string, q: string) => execFileSync('/usr/bin/sqlite3', [db], { input: q })
let srv: http.Server, base = ''
test.beforeAll(async () => {
  srv = http.createServer((req, res) => {
    res.setHeader('content-type', 'text/html')
    res.end(req.url?.startsWith('/login')
      ? '<title>Sign in</title><body style="font:16px sans-serif;background:#fff;color:#222;padding:24px"><h1>Sign in</h1><form><input id="u" type="text" placeholder="Email"><br><br><input id="p" type="password" placeholder="Password"></form>'
      : '<title>Home</title><body style="font:16px sans-serif;padding:24px"><h1>Home</h1>')
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`
})
test.afterAll(() => { srv.close() })

test('sign-in offer: bring one site from Chrome, then fill; Not now hides it; Import sign-ins opens the sheet', async ({ page, env, theme }) => {
  test.skip(process.platform !== 'darwin', 'the Chrome reader runs /usr/bin/sqlite3 on macOS')
  test.setTimeout(150_000)
  mkdirSync(SHOTS, { recursive: true })
  rmSync(FX, { recursive: true, force: true }); mkdirSync(join(FX, 'Network'), { recursive: true })
  try {
    const now = Math.floor(Date.now() / 1000)
    sqlite(join(FX, 'Network', 'Cookies'), `CREATE TABLE meta(key TEXT, value TEXT); INSERT INTO meta VALUES('version','0');
      CREATE TABLE cookies(host_key TEXT, name TEXT, value TEXT, encrypted_value BLOB, path TEXT, expires_utc INTEGER, is_secure INTEGER, is_httponly INTEGER, samesite INTEGER);
      INSERT INTO cookies VALUES('.other.test','sid','',X'${enc('other-site-cookie')}','/',${(now + 86_400 + WIN) * 1e6},1,1,1);`)
    sqlite(join(FX, 'Login Data'), `CREATE TABLE logins(origin_url TEXT, username_value TEXT, password_value BLOB, blacklisted_by_user INTEGER);
      INSERT INTO logins VALUES('${base}/login','alice@example.test',X'${enc('fixture-password-1')}',0);
      INSERT INTO logins VALUES('https://other.test/login','bob',X'${enc('fixture-password-2')}',0);`)
    await page.evaluate(() => (window as any).desktop.chromeOwner.removeAll())
    await page.reload(); await page.locator('.rail').waitFor()
    await page.locator('.rail .rail-bot').first().click()
    await page.keyboard.press(`${MOD}+t`)
    const f = page.getByTestId('newtab').getByRole('combobox'); await f.fill(`${base}/home`); await f.press('Enter')
    await expect(page.locator('.web-view')).toBeVisible()
    await expect(page.locator('.web-offer')).toHaveCount(0) // a page with no sign-in form offers nothing

    // The login page: nothing saved yet, so it offers to bring this site from Chrome
    await env.app.evaluate(({ webContents }, u) => { void webContents.getAllWebContents().find((w) => w.getType() === 'webview')?.loadURL(u) }, `${base}/login`)
    const offer = page.getByRole('region', { name: 'Sign in' })
    await expect(offer).toContainText('Bring your sign-in for 127.0.0.1 from Chrome?')
    await expect(offer).toContainText('Only this site is copied')
    await page.mouse.move(1, 1)
    await page.screenshot({ path: `${SHOTS}/bring-${theme}.png` })
    await offer.getByRole('button', { name: 'Bring from Chrome' }).click()

    // Only this site came over: one password, no cookies from the other site. The page reloads and now offers the saved login.
    await expect(offer).toContainText('Fill your saved login for 127.0.0.1?')
    const st = await page.evaluate(() => (window as any).desktop.chromeOwner.status())
    expect({ passwords: st.passwords, cookies: st.cookies }).toEqual({ passwords: 1, cookies: 0 })
    const list = await page.evaluate(() => (window as any).desktop.chromeOwner.passwords.list())
    expect(list.map((l: any) => [l.host, l.username])).toEqual([['127.0.0.1', 'alice@example.test']])
    expect(JSON.stringify(list)).not.toContain('fixture-password') // the renderer never sees a password
    await page.screenshot({ path: `${SHOTS}/fill-${theme}.png` })

    // Nothing is filled until the click; the click fills in main
    const fields = () => env.app.evaluate(({ webContents }) => webContents.getAllWebContents().find((w) => w.getType() === 'webview')!.executeJavaScript(`({ u: document.querySelector('#u').value, p: document.querySelector('#p').value.length })`))
    expect(await fields()).toEqual({ u: '', p: 0 })
    await offer.getByRole('button', { name: 'Fill alice@example.test' }).click()
    await expect(offer).toHaveCount(0)
    expect(await fields()).toEqual({ u: 'alice@example.test', p: 'fixture-password-1'.length })

    // Not now hides it for the host
    await env.app.evaluate(({ webContents }, u) => { void webContents.getAllWebContents().find((w) => w.getType() === 'webview')?.loadURL(u) }, `${base}/login?again`)
    await expect(offer).toContainText('Fill your saved login')
    await offer.getByRole('button', { name: 'Not now' }).click()
    await expect(offer).toHaveCount(0)

    // Import sign-ins is the sheet, not a trip to Settings, and needs no Dev mode
    const rail = page.locator('.top-rail')
    await rail.getByRole('button', { name: 'More' }).click()
    await page.getByRole('menuitem', { name: /Import sign-ins/ }).click()
    await expect(page.getByRole('dialog', { name: 'Bring your Chrome into Boathouse' })).toBeVisible()
    expect(await page.evaluate(() => (window as any).desktop.getDevMode())).toBe(false)
  } finally {
    await page.evaluate(() => (window as any).desktop.chromeOwner.removeAll()).catch(() => {})
    rmSync(FX, { recursive: true, force: true })
  }
})
