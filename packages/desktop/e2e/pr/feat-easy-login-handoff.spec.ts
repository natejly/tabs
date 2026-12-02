import { createServer, type Server } from 'node:http'
import { mkdirSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { expect, test } from '../fixtures'
import { gotoUrl, openStagePanel, showChat } from '../stage'

process.env.BOATHOUSE_NO_FOCUS = '1'

// The Bot's Details tab lists the sites it may use your login on, shares a picked one from the "Share a login…" dropdown (the sites you are signed in to in your Tabs browser; Chrome has no daemon in this app),
// and revokes it. The real relay path runs: desktop main lists cookie counts, then shares the one site's cookies to the server. A localhost fixture only; no real site, no Chrome, no value in the window.
const SHOTS = '/private/tmp/claude-501/-Users-natejly-Desktop-personal-agent-app/67520788-5d3d-433c-9154-4751f76db0ac/scratchpad/logins'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const SECRET = 'owner-session-value-77ab'
let srv: Server, port = 0
test.beforeAll(async () => {
  srv = createServer((req, res) => {
    res.setHeader('content-type', 'text/html')
    if ((req.url ?? '').startsWith('/owner-signs-in')) res.setHeader('set-cookie', `sid=${SECRET}; Path=/`)
    res.end('<title>Owner session</title><h1>Owner session</h1>')
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })

test('Details > Logins: empty, share a signed-in site from the dropdown, listed with its source, revoke', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(180_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = (n: string) => page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? 'large' : 'small'}-${n}-${theme}.png` })
  const api = async (m: string, p: string, body?: unknown): Promise<any> => { const r = await fetch(env.url + p, { method: m, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); if (!r.ok) throw new Error(`${m} ${p} ${r.status}`); return r.json() }
  const bot = ((await api('GET', '/api/agents')) as { id: string; name: string }[]).find((b) => b.name === 'Bot 05')!
  const grants = async () => ((await api('GET', '/api/chromeimport/grants/all')) as { site: string; source: string; status: string; agentId: string }[]).filter((g) => g.agentId === bot.id && g.site === '127.0.0.1')

  // the owner signs in to the fixture in their own Browser tab (a cookie in the tab session)
  await page.keyboard.press(`${MOD}+t`)
  await gotoUrl(page, `http://127.0.0.1:${port}/owner-signs-in`)
  await expect.poll(async () => ((await api('GET', `/api/boathouse-browser/${bot.id}/login-sites`)).sites as { site: string }[]).map((s) => s.site), { timeout: 30_000 }).toContain('127.0.0.1')
  await page.locator(`.rail .rail-bot[data-id="${bot.id}"]`).click()
  await showChat(page)

  const panel = await openStagePanel(page, 'Details')
  const logins = panel.getByTestId('bot-logins')
  await expect(logins.getByRole('heading', { name: 'Logins' })).toBeVisible()
  await expect(logins.getByText('None yet.')).toBeVisible()
  await shot('empty')

  await logins.getByRole('button', { name: 'Share a login…' }).click()
  const combo = logins.getByRole('combobox', { name: 'Site to share' })
  await combo.fill('127.0')
  await expect(page.getByRole('option', { name: '127.0.0.1' })).toBeVisible()
  await shot('dropdown')
  await page.getByRole('option', { name: '127.0.0.1' }).click()

  const row = logins.getByTestId('bot-login-127.0.0.1')
  await expect(row).toBeVisible({ timeout: 30_000 })
  await expect(row).toContainText('Tabs browser')
  await expect(row).toContainText('shared')
  await shot('listed')
  expect((await grants()).map((g) => [g.source, g.status])).toEqual([['web-tab', 'active']])
  expect(await logins.innerText()).not.toContain(SECRET)
  expect(JSON.stringify(await api('GET', `/api/boathouse-browser/${bot.id}/logins`))).not.toContain(SECRET)

  await row.getByRole('button', { name: 'Revoke 127.0.0.1' }).click()
  await expect(row).toHaveCount(0)
  expect((await grants()).filter((g) => g.status === 'active')).toEqual([]) // the Bot's browser is down here, so the removal waits (revoking) for its next start
  await expect(logins.getByText('None yet.')).toBeVisible()
})
