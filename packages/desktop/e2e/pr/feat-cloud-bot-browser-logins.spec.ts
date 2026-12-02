import { createServer, type Server } from 'node:http'
import { readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { gotoUrl } from '../stage'
import { openSettingsPage } from '../settingsNav'

// Copy logins from the owner's Chrome import to a Bot that browses on the server (cloud mode), from Settings > Browser > Logins for Bots.
// Fixture sites on 127.0.0.1 and localhost (two different sites); a real headless Chromium on the server with its own temp profile; no real site, no Chrome (e2e has the fixture jar and a seeded password).
// 1. A copied session cookie signs the Bot in; 2. a copied password is filled by the server and the Bot only presses Sign in; neither value is in anything the model sees; 3. Sign the Bot out signs it out.
const SESSION = 'OWNERSESSION-9f31abcdef0123'
const PASSWORD = 'pw-for-the-fixture-Zk83'
let srv: Server, port = 0
const posted: string[] = []
test.beforeAll(async () => {
  srv = createServer((req, res) => {
    const p = (req.url ?? '/').split('?')[0]!
    const cookie = req.headers.cookie ?? ''
    res.setHeader('content-type', 'text/html')
    if (req.method === 'POST' && p === '/login') {
      let b = ''
      req.on('data', (d) => (b += d))
      req.on('end', () => { const f = new URLSearchParams(b); posted.push(`${f.get('e')}:${f.get('p')}`); const good = f.get('e') === 'alice' && f.get('p') === PASSWORD; res.writeHead(302, { location: '/', ...(good ? { 'set-cookie': 'sid=SIGNEDIN-by-password-0001; Path=/' } : {}) }); res.end() })
      return
    }
    if (p === '/owner-signs-in') { res.setHeader('set-cookie', `sid=${SESSION}; Path=/`); return void res.end('<title>Owner session</title><h1>Owner session</h1>') }
    const signedIn = /(^|;\s*)sid=(OWNERSESSION|SIGNEDIN)/.test(cookie)
    res.end(signedIn ? '<title>Dashboard</title><body style="font:20px sans-serif"><h1>Welcome back, owner</h1>'
      : '<title>Sign in</title><body style="font:20px sans-serif"><h1>Please sign in</h1><form method="post" action="/login"><label>Email <input name="e" type="text" aria-label="Email"></label><label>Password <input name="p" type="password" aria-label="Password"></label><button type="submit">Sign in</button></form>')
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })
let before = ''
test.beforeEach(async ({ env }) => { before = readFileSync(env.fakeScript, 'utf8') })
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

type Env = { url: string; token: string; fakeScript: string }
const mkApi = (env: Env) => {
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  return async (m: string, p: string, body?: unknown): Promise<any> => { const r = await fetch(env.url + p, { method: m, headers: auth, body: body === undefined ? undefined : JSON.stringify(body) }); if (!r.ok) throw new Error(`${m} ${p} ${r.status} ${await r.text()}`); return r.status === 204 ? undefined : r.json() }
}
const step = (input: Record<string, unknown>) => ({ tool: 'boathouse_browser', input })

async function bot(env: Env, page: Page) {
  const api = mkApi(env)
  const id = ((await api('GET', '/api/agents')) as { id: string; name: string }[]).find((b) => b.name === 'Bot 05')!.id
  await api('PUT', '/api/plugins/boathouse-browser/enabled', { enabled: true })
  const a = (await api('GET', '/api/agents')).find((b: { id: string }) => b.id === id)
  await api('PATCH', `/api/agents/${id}`, { plugins: [...new Set([...(a.plugins ?? []), 'boathouse-browser'])] })
  const cur = await api('GET', '/api/settings')
  await api('PUT', '/api/settings', { ...cur, loop: { ...cur.loop, toolSearch: 'off' } })
  await api('PUT', `/api/boathouse-browser/${id}/backend`, { backend: 'cloud' })
  const run = async (key: string, steps: unknown[]) => {
    writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), [key]: { match: key, steps } }))
    const n0 = ((await api('GET', `/api/agents/${id}/transcript`)).entries as unknown[]).length
    await api('POST', '/api/sendPrompt', { agentId: id, messageId: crypto.randomUUID(), text: key })
    let on = true
    void (async () => { while (on) { for (const ap of await api('GET', '/api/approvals').catch(() => [])) await api('POST', `/api/approvals/${ap.approvalId}/resolve`, { resolution: 'allow-once', actionHash: ap.actionHash }).catch(() => {}); await new Promise((r) => setTimeout(r, 300)) } })()
    for (const t0 = Date.now(); Date.now() - t0 < 90_000;) { await new Promise((r) => setTimeout(r, 400)); if ((await api('GET', '/api/agents')).find((x: { id: string }) => x.id === id).status === 'idle' && Date.now() - t0 > 2000) break }
    on = false
    const all = (await api('GET', `/api/agents/${id}/transcript`)).entries as { body: { kind: string; name?: string; output?: string } }[]
    return all.slice(n0).filter((e) => e.body.kind === 'tool_call' && e.body.name === 'boathouse_browser').map((e) => e.body.output ?? '')
  }
  return { api, id, run, cur }
}

async function copyVia(page: Page, site: string, opts: { passwords: boolean }) {
  await openSettingsPage(page, 'general')
  await page.getByRole('button', { name: 'Copy logins from my Chrome…' }).click()
  const dlg = page.getByRole('dialog', { name: 'Copy logins from my Chrome' })
  await expect(dlg).toBeVisible()
  await dlg.getByRole('combobox', { name: 'Copy to' }).click()
  await page.getByRole('option', { name: 'Bot 05' }).click()
  await dlg.getByRole('searchbox', { name: 'Search sites' }).fill(site)
  const sites = dlg.getByTestId('copy-sites')
  await expect(sites.getByRole('checkbox')).toHaveCount(1)
  await expect(sites.getByRole('checkbox').first()).not.toBeChecked() // nothing is pre-ticked
  await sites.getByRole('checkbox').first().check()
  if (opts.passwords) await dlg.getByRole('checkbox', { name: /Also copy the saved passwords/ }).check()
  await dlg.getByRole('button', { name: /^Copy 1 login/ }).click()
  await expect(dlg).toHaveCount(0, { timeout: 20_000 })
}

test('copy a session cookie and a password to a cloud Bot; neither is ever shown to it; sign out removes them', async ({ page, env }) => {
  test.setTimeout(300_000)
  const { api, id, run, cur } = await bot(env as Env, page)
  const cookieSite = `http://127.0.0.1:${port}`, pwSite = `http://localhost:${port}`
  await page.reload(); await page.locator('.rail').waitFor()
  // The owner is signed in to the fixture in their own Browser tab, and has one saved password (e2e seed, in memory).
  await page.keyboard.press('ControlOrMeta+t')
  await gotoUrl(page, `${cookieSite}/owner-signs-in`)
  await expect.poll(() => env.app.evaluate(({ webContents }) => webContents.getAllWebContents().some((w) => w.getType() === 'webview' && w.getURL().includes('/owner-signs-in')))).toBe(true)
  await page.evaluate((l) => window.desktop!.chromeOwner!.autofill.e2eSeed!(l), [{ origin: pwSite, username: 'alice', secret: PASSWORD }])

  // 1. Copy the cookie site (no password): the Bot is signed in on its first read.
  await copyVia(page, '127.0.0.1', { passwords: false })
  await expect(page.getByTestId('copied-127.0.0.1')).toContainText('Bot 05')
  expect((await api('GET', '/api/boathouse-browser/logins/copied')).logins.map((l: { site: string; passwords: number }) => [l.site, l.passwords])).toEqual([['127.0.0.1', 0]])
  const a = await run('copy go cookie', [step({ action: 'navigate', url: `${cookieSite}/` }), step({ action: 'get_text' })])
  expect(a.at(-1)).toContain('Welcome back, owner')

  // 2. Copy the password-only site: the server fills the form, the Bot only presses Sign in.
  await copyVia(page, 'localhost', { passwords: true })
  const b = await run('copy go password', [step({ action: 'navigate', url: `${pwSite}/` }), step({ action: 'read_page' }), step({ action: 'click', snapshotId: '$snapshotId', ref: 'e1' }), step({ action: 'get_text' })])
  expect(posted).toContain(`alice:${PASSWORD}`)
  expect(b.at(-1)).toContain('Welcome back, owner')
  const readPage = b.find((o) => o.includes('snapshotId'))!
  expect(readPage).toContain('"Password"')
  // nothing the Bot saw, and nothing the server logged to the owner's audit, has either value
  const transcript = JSON.stringify((await api('GET', `/api/agents/${id}/transcript`)).entries)
  for (const v of [SESSION, PASSWORD]) expect(transcript).not.toContain(v)
  expect(JSON.stringify(await api('GET', '/api/audit'))).not.toContain(PASSWORD)
  expect(JSON.stringify(await api('GET', '/api/audit'))).not.toContain(SESSION)

  // 3. Sign the Bot out: its cookie is gone, the next visit shows the sign-in form again.
  await openSettingsPage(page, 'general')
  await page.getByRole('button', { name: "Sign Bot 05 out of 127.0.0.1" }).click()
  await expect(page.getByTestId('copied-127.0.0.1')).toHaveCount(0)
  const c = await run('copy go after signout', [step({ action: 'navigate', url: `${cookieSite}/` }), step({ action: 'get_text' })])
  expect(c.at(-1)).toContain('Please sign in')
  // and "Sign out everywhere" clears the rest (the password site)
  await page.getByRole('button', { name: 'Sign out everywhere' }).click()
  await expect.poll(async () => (await api('GET', '/api/boathouse-browser/logins/copied')).logins.length).toBe(0)
  await api('POST', `/api/boathouse-browser/${id}/stop`)
  await api('PUT', `/api/boathouse-browser/${id}/backend`, { backend: null })
  await api('PUT', '/api/settings', cur)
})
