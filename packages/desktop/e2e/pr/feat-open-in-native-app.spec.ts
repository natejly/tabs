import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, stubApi, test } from '../fixtures'
import { openSessions, openSessionTab } from '../stage'
import { shotPath } from '../shot'

// "Open in Claude" on a real session of the fake engine. The operating system is stubbed at the two calls that would reach the real app: which app takes the link, and opening it.
const UUID = '0198c2f0-1111-7222-8333-444455556666'
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => (await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })).json().catch(() => ({})) as Promise<any>

test('a session opens in its own app by its own id; Tabs lets go of it first, and says when the app is missing', async ({ page, env }) => {
  test.setTimeout(120_000)
  const cfg = await call(env, 'GET', '/api/claude-code/config')
  await call(env, 'PUT', '/api/claude-code/config', { ...cfg, scratchRoot: join(realpathSync(mkdtempSync(join(tmpdir(), 'native-'))), 'scratch') })
  const s = await call(env, 'POST', '/api/claude-code/scratch', { prompt: 'Throwaway sketch' })
  const get = () => call(env, 'GET', `/api/claude-code/sessions/${s.id}`)
  await expect.poll(async () => (await get()).live, { timeout: 30_000 }).toBe(true)
  await env.app.evaluate(({ app, shell }) => {
    const g = globalThis as any
    g.nat = { opened: [], name: 'Claude', open: shell.openExternal, get: app.getApplicationNameForProtocol }
    shell.openExternal = async (u: string) => { g.nat.opened.push(u) }
    app.getApplicationNameForProtocol = () => g.nat.name
  })
  const opened = () => env.app.evaluate(() => (globalThis as any).nat.opened as string[])
  try {
    // The fake engine's session id is not a uuid, as the real ones are, and its first turn never ends: shown as between turns while it is live.
    await stubApi(page, new RegExp(`/api/claude-code/sessions/${s.id}$`), async ({ method }) => (method === 'GET' ? { json: await get().then((r) => ({ ...r, sdkSessionId: UUID, ...(r.live ? { state: 'idle' } : {}) })) } : undefined))
    await page.reload()
    await page.locator('.rail').waitFor()
    await openSessionTab(page, s.id)
    const btn = page.getByTestId('dp-native')
    await page.getByTestId('ct-details-toggle').waitFor()
    if (!(await page.getByTestId('code-details').isVisible())) await page.getByTestId('ct-details-toggle').click()
    await expect(btn).toBeEnabled()
    await expect(btn).toHaveText('Open in Claude')
    await page.screenshot({ path: shotPath('open-in-native-app.png') })
    await btn.click()
    await page.getByRole('dialog').getByRole('button', { name: 'Open in Claude' }).click()
    await expect.poll(opened).toEqual([`claude://resume?session=${UUID}`])
    expect((await get()).live).toBe(false)

    await env.app.evaluate(() => { (globalThis as any).nat.name = '' })
    await btn.click()
    await expect(page.getByText('Claude is not installed on this computer')).toBeVisible()
    expect(await opened()).toHaveLength(1)

    const list = await openSessions(page)
    await list.locator(`[data-session="${s.id}"]`).first().dispatchEvent('contextmenu', { clientX: 200, clientY: 200 }) // in a small window the chat lies over the list
    await expect(page.getByRole('menuitem', { name: /Open in Claude/ })).toBeVisible()
  } finally {
    await env.app.evaluate(({ app, shell }) => { const n = (globalThis as any).nat; shell.openExternal = n.open; app.getApplicationNameForProtocol = n.get })
    await call(env, 'POST', `/api/claude-code/sessions/${s.id}/stop`)
    await call(env, 'PUT', '/api/claude-code/config', cfg)
  }
})
