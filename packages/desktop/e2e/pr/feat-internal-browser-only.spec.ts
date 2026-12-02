import { execFileSync } from 'node:child_process'
import { createCipheriv, pbkdf2Sync } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'
import { showChat } from '../stage'

// Bots browse only in the app (their own webview tab in the Stage); the Chrome extension is gone. 127.0.0.1 fixtures and the FIXTURE Chrome root
// (BOATHOUSE_CHROME_ROOT, never the real Chrome or Keychain). Before any import a Bot's tab is simply signed out; a site's sign-in reaches one Bot only
// through the per-Bot, per-site share (Hand to <Bot>), never by copying the owner's cookies wholesale.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/feat-internal-browser-only'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const FX = join(process.cwd(), 'e2e', 'chrome-fixture', 'Default')
const KEY = pbkdf2Sync('fixture-keychain-password', 'saltysalt', 1003, 16, 'sha1')
const WIN = 11_644_473_600
const enc = (plain: string) => { const c = createCipheriv('aes-128-cbc', KEY, Buffer.alloc(16, 0x20)); return Buffer.concat([Buffer.from('v10'), c.update(Buffer.from(plain)), c.final()]).toString('hex') }
const sqlite = (db: string, q: string) => execFileSync('/usr/bin/sqlite3', [db], { input: q })
const GONE = /Chrome extension|browser extension|Your Chrome|Chrome connection|Let Tabs use Chrome|Boathouse-extension|side panel/i

let srv: Server, port = 0
const seen: string[] = [] // the Cookie header of every /whoami request
test.beforeAll(async () => {
  srv = createServer((req, res) => {
    const p = (req.url ?? '/').split('?')[0]!
    if (p === '/whoami') seen.push(String(req.headers.cookie ?? ''))
    res.setHeader('content-type', 'text/html')
    res.end(p === '/login' ? '<title>Sign in</title><body style="font:16px sans-serif;padding:24px"><h1>Sign in</h1><form><input id="u" type="text"><br><br><input id="p" type="password"></form>'
      : `<title>Whoami</title><body style="font:20px sans-serif"><h1>Whoami</h1><p>cookie: ${req.headers.cookie ?? 'none'}</p>`)
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })
let before = ''
test.beforeEach(async ({ env }) => { before = readFileSync(env.fakeScript, 'utf8') })
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

test('no extension or Chrome-control UI in Settings or onboarding, and no extension routes', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(120_000)
  mkdirSync(SHOTS, { recursive: true })
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const api = async (m: string, p: string, body?: unknown) => fetch(env.url + p, { method: m, headers: auth, body: body === undefined ? undefined : JSON.stringify(body) })
  expect((await api('GET', '/api/chromectl/status')).status).toBe(404)
  expect((await api('POST', '/api/chromectl/pair')).status).toBe(404)
  const plugins = (await (await api('GET', '/api/plugins')).json()) as { id: string }[] | { plugins: { id: string }[] }
  const ids = (Array.isArray(plugins) ? plugins : plugins.plugins).map((p) => p.id)
  expect(ids).not.toContain('chromectl')
  expect(ids).toContain('boathouse-browser')
  const bots = (await (await api('GET', '/api/agents')).json()) as { plugins?: string[] }[]
  expect(bots.every((b) => !b.plugins?.includes('chromectl'))).toBe(true)

  await page.locator('.rail').waitFor()
  for (const p of ['General', 'Models', 'Safety', 'Connections', 'Shortcuts']) {
    await openSettingsPage(page, p)
    const t = await page.locator('.settings-page').first().innerText()
    expect(t, `Settings > ${p}`).not.toMatch(GONE)
  }
  await openSettingsPage(page, 'Connections')
  await page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? 'large' : 'small'}-connections-${theme}.png` })
  // Setup's browser step is the Chrome import (no extension step): reset to it and read it.
  await api('POST', '/api/onboarding/reset')
  await api('POST', '/api/onboarding/progress', { step: 'browser' })
  await page.reload(); await page.locator('.rail').waitFor()
  const dlg = page.getByRole('dialog', { name: 'Setup' })
  await expect(dlg.getByRole('region', { name: 'Bring your browser' })).toBeVisible()
  expect(await dlg.innerText()).not.toMatch(GONE)
  await api('POST', '/api/onboarding/complete')
})

test('a Bot browses in its own Stage tab; a site sign-in reaches only the Bot it was handed to', async ({ page, env, theme, size: vp }) => {
  test.skip(process.platform !== 'darwin', 'the Chrome reader runs /usr/bin/sqlite3 on macOS')
  test.setTimeout(300_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = (name: string) => page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? 'large' : 'small'}-${name}-${theme}.png` })
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const call = async (m: string, p: string, body?: unknown) => { const r = await fetch(env.url + p, { method: m, headers: auth, body: body === undefined ? undefined : JSON.stringify(body) }); if (!r.ok) throw new Error(`${m} ${p} ${r.status} ${await r.text()}`); return r.json() as Promise<any> }
  const bots = (await call('GET', '/api/agents')) as { id: string; name: string }[]
  const [a, b] = ['Bot 05', 'Bot 06'].map((n) => bots.find((x) => x.name === n)!.id) as [string, string]
  const base = `http://127.0.0.1:${port}`
  const step = (input: Record<string, unknown>) => ({ tool: 'boathouse_browser', input })
  const script = JSON.parse(readFileSync(env.fakeScript, 'utf8'))
  writeFileSync(env.fakeScript, JSON.stringify({
    ...script,
    'ib-a1': { match: 'ib a before import', steps: [step({ action: 'tab_new', url: `${base}/whoami?a1` }), step({ action: 'get_text' })] },
    'ib-a2': { match: 'ib a after share', steps: [step({ action: 'navigate', url: `${base}/whoami?a2` }), step({ action: 'get_text' })] },
    'ib-b1': { match: 'ib b after share', steps: [step({ action: 'tab_new', url: `${base}/whoami?b1` }), step({ action: 'get_text' })] },
  }))
  const run = async (id: string, text: string) => {
    await call('POST', '/api/sendPrompt', { agentId: id, messageId: crypto.randomUUID(), text })
    const t0 = Date.now()
    for (;;) {
      for (const ap of await call('GET', '/api/approvals')) await call('POST', `/api/approvals/${ap.approvalId}/resolve`, { resolution: 'allow-once', actionHash: ap.actionHash }).catch(() => {})
      const st = (await call('GET', '/api/agents')).find((x: { id: string }) => x.id === id).status
      if (st === 'idle' && Date.now() - t0 > 1500) break
      if (Date.now() - t0 > 90_000) throw new Error('the run did not finish')
      await new Promise((r) => setTimeout(r, 400))
    }
  }
  const outputs = async (id: string): Promise<string[]> => ((await call('GET', `/api/agents/${id}/transcript`)).entries as { body: { kind: string; name?: string; output?: string } }[]).filter((e) => e.body.kind === 'tool_call' && e.body.name === 'boathouse_browser').map((e) => e.body.output ?? '')
  const openBot = async (id: string) => { await page.locator(`.rail .rail-bot[data-id="${id}"]`).click(); await showChat(page); await page.locator('.cs-chat').waitFor() }
  const pagesChip = (_n: number) => expect(page.getByTestId('pages-chip')).toHaveCount(0) // Chat only shows no tab count any more; the run finishing means the page is open

  await page.reload(); await page.locator('.rail').waitFor()
  // Before any import: the Bot browses anyway, in its own tab in the Stage, signed out.
  await openBot(a)
  await run(a, 'ib a before import')
  await pagesChip(1)
  const first = (await outputs(a)).find((o) => o.includes('Whoami') && o.includes('cookie:'))! // the page text (get_text; tab_new and navigate return only the title and address); other specs may have used this Bot before
  expect(first).toContain('Whoami')
  expect(first).not.toContain('lost your tab') // the app's tab (relay), not the hidden fallback
  expect(first).toContain('cookie: none')
  await shot('bot-tab-before-import')

  // The owner imports one site's sign-in from the FIXTURE Chrome profile into their own tab, then hands it to Bot A only.
  rmSync(FX, { recursive: true, force: true }); mkdirSync(join(FX, 'Network'), { recursive: true })
  try {
    const now = Math.floor(Date.now() / 1000)
    sqlite(join(FX, 'Network', 'Cookies'), `CREATE TABLE meta(key TEXT, value TEXT); INSERT INTO meta VALUES('version','0');
      CREATE TABLE cookies(host_key TEXT, name TEXT, value TEXT, encrypted_value BLOB, path TEXT, expires_utc INTEGER, is_secure INTEGER, is_httponly INTEGER, samesite INTEGER);
      INSERT INTO cookies VALUES('127.0.0.1','sid','',X'${enc('fixture-session-A')}','/',${(now + 86_400 + WIN) * 1e6},0,0,1);
      INSERT INTO cookies VALUES('.other.test','sid','',X'${enc('other-site-cookie')}','/',${(now + 86_400 + WIN) * 1e6},1,1,1);`)
    sqlite(join(FX, 'Login Data'), `CREATE TABLE logins(origin_url TEXT, username_value TEXT, password_value BLOB, blacklisted_by_user INTEGER);`)
    await page.evaluate(() => (window as any).desktop.chromeOwner.removeAll())
    await page.reload(); await page.locator('.rail').waitFor()
    await openBot(a)
    await page.keyboard.press(`${MOD}+t`)
    const f = page.getByTestId('newtab').getByRole('combobox'); await f.fill(`${base}/login`); await f.press('Enter')
    await expect(page.locator('.web-view')).toBeVisible()
    const offer = page.getByRole('region', { name: 'Sign in' })
    await expect(offer).toContainText('Bring your sign-in for 127.0.0.1 from Chrome?')
    await offer.getByRole('button', { name: 'Bring from Chrome' }).click()
    await expect.poll(() => page.evaluate(() => (window as any).desktop.chromeOwner.status().then((s: { cookies: number }) => s.cookies))).toBe(1) // this site only
    const shared = await page.evaluate(([id, url]) => (window as any).desktop.web.share(id, url), [a, `${base}/login`])
    expect(shared, JSON.stringify(shared)).toMatchObject({ ok: true })

    // Bot A now sees the sign-in in its own tab; Bot B (never handed anything) and every other site's cookie stay out.
    await openBot(a)
    await run(a, 'ib a after share')
    expect((await outputs(a)).at(-1)).toContain('cookie: sid=[secret hidden]') // the Bot sees that it is signed in, never the value
    await openBot(b)
    await run(b, 'ib b after share')
    const bOut = (await outputs(b)).find((o) => o.includes('Whoami') && o.includes('cookie:'))!
    expect(bOut).toContain('cookie: none')
    expect(bOut).not.toContain('other-site-cookie')
    expect(seen).toEqual(['', 'sid=fixture-session-A', '']) // what the site really received: A signed out, A after the share, B signed out; no other site's cookie anywhere
    await openBot(a)
    await shot('bot-tab-after-share')
  } finally {
    await page.evaluate(() => (window as any).desktop.chromeOwner.removeAll()).catch(() => {})
    rmSync(FX, { recursive: true, force: true })
  }
})
