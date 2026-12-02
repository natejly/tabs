import { createServer, type Server } from 'node:http'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { gotoUrl, showChat } from '../stage'
import { openSettingsPage } from '../settingsNav'

// A Bot's browser hits a sign-in wall and hands off with reason "login". When the owner already has a login for that site in their Browser tab, the card offers "Use my <site> login";
// one click shares that site's login into the Bot's browser (grant in Settings > Browser > Shared with Bots), reloads the tab and the Bot carries on signed in. With no login the card is today's.
// 127.0.0.1 and localhost fixtures only (two different sites, so the owner's cookie for one is no login for the other); no real site, no Chrome (the e2e app has no daemon).
const SHOTS = '/private/tmp/claude-501/-Users-natejly-Desktop-personal-agent-app/67520788-5d3d-433c-9154-4751f76db0ac/scratchpad/login-offer'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const SECRET = 'owner-session-value-9f31'
let srv: Server, port = 0
test.beforeAll(async () => {
  srv = createServer((req, res) => {
    const p = (req.url ?? '/').split('?')[0]!
    const signedIn = /(^|;\s*)sid=/.test(req.headers.cookie ?? '')
    res.setHeader('content-type', 'text/html')
    if (p === '/owner-signs-in') res.setHeader('set-cookie', `sid=${SECRET}; Path=/`)
    res.end(p === '/owner-signs-in' ? '<title>Owner session</title><h1>Owner session</h1>'
      : signedIn ? '<title>Dashboard</title><body style="font:20px sans-serif"><h1>Welcome back, owner</h1><p>3 repositories</p>'
        : '<title>Sign in</title><body style="font:20px sans-serif"><h1>Sign in</h1><label>Password <input type="password" aria-label="Password"></label>')
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })
let before = ''
test.beforeEach(async ({ env }) => { before = readFileSync(env.fakeScript, 'utf8') })
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

type Env = { url: string; token: string; fakeScript: string; app: import('@playwright/test').ElectronApplication }
const mkApi = (env: Env) => {
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  return async (m: string, p: string, body?: unknown): Promise<any> => { const r = await fetch(env.url + p, { method: m, headers: auth, body: body === undefined ? undefined : JSON.stringify(body) }); if (!r.ok) throw new Error(`${m} ${p} ${r.status} ${await r.text()}`); return r.json() }
}
const step = (input: Record<string, unknown>) => ({ tool: 'boathouse_browser', input })
const script = (env: Env, extra: Record<string, unknown>) => writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), ...extra }))
const guestOf = (env: Env, part: string) => env.app.evaluate(({ webContents }, p) => webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().includes(p))?.id ?? null, part)

/** The handoff card is posted once the Bot reaches the sign-in wall; the Bot's tab takes the 900px window when it opens, so bring the chat back after the card exists. */
async function chatShows(page: Page, env: Env, id: string, button: import('@playwright/test').Locator) {
  const posted = async () => ((await mkApi(env)('GET', `/api/agents/${id}/transcript`)).entries as { body: { kind: string; data?: { title?: string; closed?: boolean } } }[]).some((e) => e.body.kind === 'widget' && !!e.body.data?.title?.includes('sign-in needed') && !e.body.data.closed)
  await expect.poll(posted, { timeout: 60_000 }).toBe(true)
  await expect(async () => { await showChat(page); await expect(button).toBeVisible({ timeout: 1000 }) }).toPass({ timeout: 20_000 })
}

async function setup(page: Page, env: Env) {
  const api = mkApi(env)
  const id = ((await api('GET', '/api/agents')) as { id: string; name: string }[]).find((b) => b.name === 'Bot 05')!.id
  /** Starts the run and approves every ordinary card it raises (a navigation to an unlisted site); the handoff card is the test's to press. */
  const start = async (text: string) => {
    await api('POST', '/api/sendPrompt', { agentId: id, messageId: crypto.randomUUID(), text })
    let on = true
    void (async () => { while (on) { for (const ap of await api('GET', '/api/approvals').catch(() => [])) await api('POST', `/api/approvals/${ap.approvalId}/resolve`, { resolution: 'allow-once', actionHash: ap.actionHash }).catch(() => {}); await new Promise((r) => setTimeout(r, 300)) } })()
    return () => { on = false }
  }
  const idle = async () => { for (const t0 = Date.now(); Date.now() - t0 < 60_000;) { if ((await api('GET', '/api/agents')).find((x: { id: string }) => x.id === id).status === 'idle') return; await new Promise((r) => setTimeout(r, 300)) } throw new Error('the run did not finish') }
  const outputs = async (): Promise<string[]> => ((await api('GET', `/api/agents/${id}/transcript`)).entries as { body: { kind: string; name?: string; output?: string } }[]).filter((e) => e.body.kind === 'tool_call' && e.body.name === 'boathouse_browser').map((e) => e.body.output ?? '')
  const openBot = async () => { await page.locator(`.rail .rail-bot[data-id="${id}"]`).click(); await showChat(page); await page.locator('.cs-chat').waitFor() }
  return { api, id, start, idle, outputs, openBot }
}

test('no login for the site: the sign-in card is exactly what it was (I\'m done, Cancel)', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(240_000)
  mkdirSync(SHOTS, { recursive: true })
  const { start, idle, openBot, outputs, id } = await setup(page, env)
  const site = `http://localhost:${port}` // a different site from the one the owner is signed in on below
  script(env, { 'lo-none': { match: 'lo no login', steps: [step({ action: 'navigate', url: `${site}/` }), step({ action: 'wait_for', url: `${site}/`, text: 'Password' }), step({ action: 'handoff', reason: 'login' }), step({ action: 'get_text' })] } })
  await page.reload(); await page.locator('.rail').waitFor()
  await openBot()
  const stop = await start('lo no login')
  await chatShows(page, env, id, page.getByRole('button', { name: "I'm done" }))
  await expect(page.getByRole('button', { name: 'Cancel' }).last()).toBeVisible()
  await expect(page.getByRole('button', { name: /^Use my .* login$/ })).toHaveCount(0)
  await expect(page.getByText('Finish it in the browser window on localhost').last()).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? 'large' : 'small'}-no-login-${theme}.png` })
  await page.getByRole('button', { name: 'Cancel' }).last().click() // not "I'm done": that starts the 10 s hand-back grace, which would hold the Bot's tab for the next test
  await idle(); stop()
  expect((await outputs()).some((o) => /The owner cancelled/.test(o))).toBe(true)
})

test('the owner is signed in on the site in their Browser tab: the card offers it, one click signs the Bot in, and the login is in Settings > Shared with Bots', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(300_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = (n: string) => page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? 'large' : 'small'}-${n}-${theme}.png` })
  const { start, idle, openBot, outputs, id } = await setup(page, env)
  const site = `http://127.0.0.1:${port}`
  script(env, { 'lo-offer': { match: 'lo offer login', steps: [step({ action: 'navigate', url: `${site}/` }), step({ action: 'wait_for', url: `${site}/`, text: 'Password' }), step({ action: 'handoff', reason: 'login' }), step({ action: 'get_text' })] } })
  await page.reload(); await page.locator('.rail').waitFor()
  await openBot()
  // the owner signs in to the site in their own Browser tab (a cookie in the tab session, never in the Bot's)
  await page.keyboard.press(`${MOD}+t`)
  await gotoUrl(page, `${site}/owner-signs-in`)
  await expect.poll(() => guestOf(env, '/owner-signs-in'), { timeout: 20_000 }).not.toBeNull()
  await openBot()

  const stop = await start('lo offer login')
  const use = page.getByRole('button', { name: /Use my 127\.0\.0\.1 login/ })
  await chatShows(page, env, id, use)
  await expect(page.getByRole('button', { name: "I'm done" }).last()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Cancel' }).last()).toBeVisible()
  await expect(page.getByText("You're signed in to 127.0.0.1 in your Tabs browser").last()).toBeVisible()
  await shot('offer')
  await use.click()
  await idle(); stop()

  // the Bot was told, read the page signed in, and never saw a value
  const outs = await outputs()
  expect(outs.some((o) => o.includes('The owner shared their 127.0.0.1 login. Call read_page before you act.'))).toBe(true)
  expect(outs.at(-1)).toContain('Welcome back, owner')
  expect(outs.join('\n')).not.toContain(SECRET)
  const g = (await mkApi(env)('GET', '/api/chromeimport/grants/all')) as { site: string; source: string; status: string; agentName: string }[]
  expect(g.filter((x) => x.site === '127.0.0.1').map((x) => [x.source, x.status, x.agentName])).toEqual([['web-tab', 'active', 'Bot 05']])
  expect(JSON.stringify(g)).not.toContain(SECRET)

  // it is listed where the owner can revoke it
  await openSettingsPage(page, 'General')
  const shared = page.locator('[data-setting="general.browser-shared"]')
  await shared.scrollIntoViewIfNeeded()
  await expect(shared.getByText('Your login for 127.0.0.1')).toBeVisible()
  await shot('settings')
  await shared.getByRole('button', { name: "Revoke Bot 05's login for 127.0.0.1" }).click()
  await expect(shared.getByText('Your login for 127.0.0.1')).toHaveCount(0)
})
