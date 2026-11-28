import http from 'node:http'
import { execFileSync } from 'node:child_process'
import { createCipheriv, pbkdf2Sync } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { OPEN_LOG, resetOpenLog } from '../openInChromeStub'
import { gotoUrl } from '../stage'

// Google refuses sign-in inside apps. At Google's sign-in/rejected pages the owner's tab offers Chrome instead: open the sign-in there, then bring the Google session over with the per-site import.
// A 127.0.0.1 server stands in for accounts.google.com on the same paths (googleSignIn treats loopback as Google); the Chrome profile is the FIXTURE (BOATHOUSE_CHROME_ROOT), Open in Chrome is stubbed. No real site.
const SHOTS = '/Users/natejly/Desktop/personal-agent/app/.claude/worktrees/qa-shots/google-signin-chrome'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const FX = join(process.cwd(), 'e2e', 'chrome-fixture', 'Default')
const KEY = pbkdf2Sync('fixture-keychain-password', 'saltysalt', 1003, 16, 'sha1')
const WIN = 11_644_473_600
const enc = (plain: string) => { const c = createCipheriv('aes-128-cbc', KEY, Buffer.alloc(16, 0x20)); return Buffer.concat([Buffer.from('v10'), c.update(Buffer.from(plain)), c.final()]).toString('hex') }
const sqlite = (db: string, q: string) => execFileSync('/usr/bin/sqlite3', [db], { input: q })
const JS_OK = '<script>document.body.append(" js ok")</script>' // a page script really ran
let srv: http.Server, base = ''
let doneCookie = ''
test.beforeAll(async () => {
  srv = http.createServer((req, res) => {
    const p = (req.url ?? '/').split('?')[0]
    res.setHeader('content-type', 'text/html')
    if (p === '/done') doneCookie = String(req.headers.cookie ?? '')
    res.end(p === '/v3/signin/rejected'
      ? `<title>Sign in</title><body style="font:16px sans-serif;padding:24px"><h1>Couldn't sign you in</h1><p>This browser or app may not be secure.</p>${JS_OK}`
      : p === '/v3/signin/identifier'
        ? `<title>Sign in</title><body style="font:16px sans-serif;padding:24px"><h1>Sign in</h1><input aria-label="Email">${JS_OK}`
        : `<title>Page ${p}</title><body style="font:16px sans-serif;padding:24px"><h1>Page ${p}</h1>${JS_OK}`)
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`
})
test.afterAll(() => { srv.close() })

const guestText = (env: { app: import('@playwright/test').ElectronApplication }) => env.app.evaluate(({ webContents }) => webContents.getAllWebContents().find((w) => w.getType() === 'webview')!.executeJavaScript('document.body.innerText') as Promise<string>)
const opened = () => readFileSync(OPEN_LOG, 'utf8').trim().split('\n').filter(Boolean)
const fixture = (cookies: string) => {
  rmSync(FX, { recursive: true, force: true }); mkdirSync(join(FX, 'Network'), { recursive: true })
  sqlite(join(FX, 'Network', 'Cookies'), `CREATE TABLE meta(key TEXT, value TEXT); INSERT INTO meta VALUES('version','0');
    CREATE TABLE cookies(host_key TEXT, name TEXT, value TEXT, encrypted_value BLOB, path TEXT, expires_utc INTEGER, is_secure INTEGER, is_httponly INTEGER, samesite INTEGER);${cookies}`)
}
const exp = () => (Math.floor(Date.now() / 1000) + 86_400 + WIN) * 1e6
async function newOwnerTab(page: Page, url: string) {
  await page.locator('.rail .rail-bot').first().click()
  await page.keyboard.press(`${MOD}+t`)
  await gotoUrl(page, url)
  await expect(page.locator('.web-view')).toBeVisible()
}

test('Google sign-in rejected: banner, Sign in with Chrome opens it there, Bring it here imports the session and continues; no session says so; a Bot-driven tab shows nothing', async ({ page, env, theme, size: vp }) => {
  test.skip(process.platform !== 'darwin', 'the Chrome reader runs /usr/bin/sqlite3 on macOS')
  test.setTimeout(180_000)
  mkdirSync(SHOTS, { recursive: true })
  const tag = `${vp.width > 1000 ? 'large' : 'small'}`
  const rejected = `${base}/v3/signin/rejected?continue=${encodeURIComponent(`${base}/done`)}`
  try {
    fixture(`INSERT INTO cookies VALUES('.other.test','sid','',X'${enc('other')}','/',${exp()},0,1,1);`) // Chrome is not signed in here
    await page.evaluate(() => { localStorage.removeItem('boathouse.offerOff'); return (window as any).desktop.chromeOwner.removeAll() }) // "Not now" is remembered per site across runs
    await page.reload(); await page.locator('.rail').waitFor()
    resetOpenLog()
    await newOwnerTab(page, rejected)
    const banner = page.getByRole('region', { name: 'Sign in' })
    await expect(banner).toContainText("Google doesn't allow sign-in inside apps. Sign in with Chrome, then we'll bring it here.")
    await page.mouse.move(1, 1)
    await page.screenshot({ path: `${SHOTS}/${tag}-banner-${theme}.png` })

    // Sign in with Chrome: the stubbed Open in Chrome gets a fresh sign-in URL that keeps continue=
    await banner.getByRole('button', { name: 'Sign in with Chrome' }).click()
    await expect(banner).toContainText('Finished signing in? Bring it here')
    expect(opened()).toEqual([`chrome ${base}/ServiceLogin?continue=${encodeURIComponent(`${base}/done`)}`])
    await page.screenshot({ path: `${SHOTS}/${tag}-finished-${theme}.png` })

    // Chrome has no Google session yet: say so, import nothing, stay on the page
    await banner.getByRole('button', { name: 'Bring it here' }).click()
    await expect(banner).toContainText("Chrome isn't signed in to Google yet.")
    expect((await page.evaluate(() => (window as any).desktop.chromeOwner.status())).cookies).toBe(0)
    await page.screenshot({ path: `${SHOTS}/${tag}-no-session-${theme}.png` })

    // Now Chrome has the session: Bring it here imports that site's cookie (values stay in main) and the tab goes on to its continue target
    fixture(`INSERT INTO cookies VALUES('127.0.0.1','SID','',X'${enc('fixture-google-sid')}','/',${exp()},0,1,1);
      INSERT INTO cookies VALUES('.other.test','sid','',X'${enc('other')}','/',${exp()},0,1,1);`)
    await banner.getByRole('button', { name: 'Bring it here' }).click()
    await expect.poll(() => guestText(env), { timeout: 20_000 }).toContain('Page /done')
    expect(await guestText(env)).toContain('js ok')
    expect(doneCookie).toContain('SID=fixture-google-sid')
    await expect(banner).toHaveCount(0)
    expect((await page.evaluate(() => (window as any).desktop.chromeOwner.status())).cookies).toBe(1) // not the other site's
    await page.screenshot({ path: `${SHOTS}/${tag}-done-${theme}.png` })

    // Google's normal sign-in page offers Chrome too while the owner session has no Google sign-in (Electron has no passkey UI)
    await env.app.evaluate(({ webContents }, u) => { void webContents.getAllWebContents().find((w) => w.getType() === 'webview')?.loadURL(u) }, `${base}/v3/signin/identifier?continue=${encodeURIComponent(`${base}/done`)}`)
    await expect.poll(() => guestText(env)).toContain('Sign in')
    await expect(banner).toContainText('Stuck at a passkey?')
    await banner.getByRole('button', { name: 'Not now' }).click()
    await expect(banner).toHaveCount(0)

    // A Bot driving this tab: no banner (the Bot is told a sign-in needs the owner, via the existing hand-off)
    const g = (await env.app.evaluate(({ webContents }) => webContents.getAllWebContents().find((w) => w.getType() === 'webview')!.id))
    const bots = (await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json()) as { id: string; name: string }[]
    await page.evaluate(([bot, guest]) => window.desktop.botweb!.handTab(bot as string, guest as number), [bots.find((b) => b.name === 'Bot 05')!.id, g] as const)
    await expect(page.locator('.wtb-drive')).toBeVisible()
    await expect(banner).toHaveCount(0)
    await page.screenshot({ path: `${SHOTS}/${tag}-bot-driving-${theme}.png` })
  } finally {
    await page.evaluate(() => (window as any).desktop.chromeOwner.removeAll()).catch(() => {})
    rmSync(FX, { recursive: true, force: true })
  }
})

test('JavaScript runs in an owner tab and in a Bot tab', async ({ page, env }) => {
  test.setTimeout(240_000)
  const before = readFileSync(env.fakeScript, 'utf8')
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const api = async (m: string, p: string, body?: unknown): Promise<any> => (await fetch(env.url + p, { method: m, headers: auth, body: body === undefined ? undefined : JSON.stringify(body) })).json()
  try {
    const id = ((await api('GET', '/api/agents')) as { id: string; name: string }[]).find((b) => b.name === 'Bot 05')!.id
    writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), 'gs-js': { match: 'gs read the js page', steps: [{ tool: 'boathouse_browser', input: { action: 'tab_new', url: `${base}/js` } }, { tool: 'boathouse_browser', input: { action: 'get_text' } }] } }))
    await page.reload(); await page.locator('.rail').waitFor()
    await newOwnerTab(page, `${base}/js`)
    await expect.poll(() => guestText(env), { timeout: 20_000 }).toContain('js ok') // the owner tab's script ran
    await api('POST', '/api/sendPrompt', { agentId: id, messageId: crypto.randomUUID(), text: 'gs read the js page' })
    const t0 = Date.now()
    for (;;) {
      for (const ap of await api('GET', '/api/approvals')) await api('POST', `/api/approvals/${ap.approvalId}/resolve`, { resolution: 'allow-once', actionHash: ap.actionHash }).catch(() => {})
      const outs = ((await api('GET', `/api/agents/${id}/transcript`)).entries as { body: { kind: string; name?: string; output?: string } }[]).filter((e) => e.body.kind === 'tool_call' && e.body.name === 'boathouse_browser').map((e) => e.body.output ?? '')
      if (outs.some((o) => o.includes('js ok'))) break // the Bot tab's script ran: get_text read what it wrote
      if (Date.now() - t0 > 90_000) throw new Error('the Bot never read "js ok"')
      await new Promise((r) => setTimeout(r, 500))
    }
  } finally { writeFileSync(env.fakeScript, before) }
})
