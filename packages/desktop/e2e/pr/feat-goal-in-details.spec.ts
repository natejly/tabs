import { execFileSync, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from '../fixtures'
import { openSessionTab, showChat } from '../stage'
import { spawnServer } from '../serverProc'

// Real server and routes, fake engine (BOATHOUSE_FAKE_PROVIDER). The goal shows in the header line and in Details at once, is set and cleared from Details, and survives a server restart.
const SHOTS = '/tmp/claude-1001/goal-details'
const serverDir = join(dirname(fileURLToPath(import.meta.url)), '../../../server')
const mkRepo = (name: string) => { const d = join(mkdtempSync(join(tmpdir(), 'cc-goal-')), name); mkdirSync(d); for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', a, { cwd: d }); return d }
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}

test('a /goal shows at once in the header and in Details; Clear removes it; Set goal works from Details', async ({ page, env }, info) => {
  test.setTimeout(180_000)
  mkdirSync(SHOTS, { recursive: true })
  const repo = mkRepo('goal-repo')
  await call(env, 'POST', '/api/onboarding/complete').catch(() => undefined)
  const sid = (await call(env, 'POST', '/api/claude-code/sessions', { path: repo, engine: 'claude-code', prompt: 'Look at the files', workspace: 'current' })).id as string
  await expect.poll(async () => (await call(env, 'GET', `/api/claude-code/sessions/${sid}`)).state, { timeout: 30_000 }).toBe('running')
  await showChat(page)
  await openSessionTab(page, sid)
  const tab = page.getByTestId('code-session')
  await expect(tab).toBeVisible({ timeout: 20_000 })
  const take = tab.getByRole('button', { name: 'Take over' })
  if (await take.isVisible().catch(() => false)) await take.click()
  const dp = page.getByTestId('code-details')
  if (!(await dp.isVisible())) await tab.getByTestId('ct-details-toggle').click()
  const msg = tab.getByLabel('Message to the session')
  await expect(msg).toBeEnabled()
  await expect(dp.getByTestId('dp-goal-none')).toHaveText('No goal')

  // /goal x: in the header and in Details at once, then confirmed by the engine.
  await msg.fill('/goal every test passes'); await tab.getByRole('button', { name: /^(Send|Queue|Steer)\b/ }).first().click()
  const line = tab.getByTestId('ct-goal')
  await expect(line).toContainText('every test passes', { timeout: 5000 })
  await expect(dp.getByTestId('dp-goal-text')).toHaveText('every test passes', { timeout: 5000 })
  // The fake engine's first turn never ends, so the goal waits behind it: "Setting…" until the turn is interrupted and the engine reads it.
  await expect(dp.getByTestId('dp-goal-status')).toHaveText('Setting…')
  await expect(line).toContainText('Setting…')
  await call(env, 'POST', `/api/claude-code/sessions/${sid}/interrupt`)
  await expect(dp.getByTestId('dp-goal-status')).toHaveText('Active', { timeout: 30_000 })
  await expect(line).toHaveAttribute('title', 'every test passes')
  await expect(dp.getByTestId('dp-goal-meta')).toContainText('set by you')
  expect((await call(env, 'GET', `/api/claude-code/sessions/${sid}`)).goal.text).toBe('every test passes')
  await page.screenshot({ path: `${SHOTS}/details-goal-${info.project.name}.png` })
  await dp.screenshot({ path: `${SHOTS}/details-panel-${info.project.name}.png` })

  // Details: Edit sends a new /goal; Clear removes it everywhere and the panel says it was cleared.
  await dp.getByTestId('dp-goal-edit').click()
  await dp.getByRole('textbox', { name: 'Goal text' }).fill('the build is green')
  await dp.getByTestId('dp-goal-save').click()
  await expect(line).toContainText('the build is green', { timeout: 10_000 })
  await expect(dp.getByTestId('dp-goal-status')).toHaveText('Active', { timeout: 30_000 })
  await dp.getByTestId('dp-goal-clear').click()
  await expect(line).toHaveCount(0, { timeout: 15_000 })
  await expect(dp.getByTestId('dp-goal-status')).toHaveText('Cleared')
  await expect(dp.getByTestId('dp-goal-text')).toHaveText('the build is green')
  await expect(dp.getByTestId('dp-goal-set')).toBeVisible()

  // Set goal from Details opens an input.
  await dp.getByTestId('dp-goal-set').click()
  await dp.getByRole('textbox', { name: 'Goal text' }).fill('docs are updated')
  await dp.getByTestId('dp-goal-save').click()
  await expect(line).toContainText('docs are updated', { timeout: 10_000 })
  await expect(dp.getByTestId('dp-goal-text')).toHaveText('docs are updated')
  await expect(dp.getByTestId('dp-goal-status')).toHaveText('Active', { timeout: 30_000 })

  // End session: last in the panel, small and quiet.
  const end = dp.getByTestId('dp-end')
  if (await end.count()) {
    const bb = await end.boundingBox(); const pb = await dp.boundingBox()
    expect(bb!.width).toBeLessThan(pb!.width * 0.6)
    expect(await dp.locator('section').last().getByTestId('dp-end').count()).toBe(1)
    await end.scrollIntoViewIfNeeded()
    await dp.screenshot({ path: `${SHOTS}/details-end-${info.project.name}.png` })
  }
})

// The goal is on the session's record: it survives a server crash and restart. Its own server.
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const freePort = () => new Promise<number>((res, rej) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)) }); s.on('error', rej) })
test.describe('server restart', () => {
  let root = '', port = 0, token = '', server: ChildProcess | undefined
  const url = () => `http://127.0.0.1:${port}`
  const api = (m: string, p: string, b?: unknown) => call({ url: url(), token }, m, p, b)
  const start = async () => {
    server = spawnServer(serverDir, { PORT: String(port), BOATHOUSE_E2E_CLEANUP: root, BOATHOUSE_DATA_ROOT: join(root, 'data'), BOATHOUSE_FAKE_PROVIDER: '1', BOATHOUSE_CODE_MEM_LEVEL: '100', ANTHROPIC_API_KEY: 'sk-ant-fake' })
    for (let i = 0; ; i++) { if (i > 120) throw new Error('server did not start'); try { if ((await fetch(`${url()}/health`)).ok) break } catch { /* not yet */ } await sleep(250) }
    token = JSON.parse(readFileSync(join(root, 'data', 'server.json'), 'utf8')).token as string
  }
  const kill = async () => { const s = server; if (!s || s.exitCode !== null || s.signalCode) return; const gone = new Promise<void>((r) => s.once('exit', () => r())); s.kill('SIGKILL'); await gone }
  test.beforeAll(async ({}, i) => { test.skip(i.project.name !== 'small-dark', 'one run is enough: this spec owns its server'); root = mkdtempSync(join(tmpdir(), 'boathouse-goalr-')); mkdirSync(join(root, 'data'), { recursive: true }); port = await freePort(); await start() })
  test.afterAll(async () => { await kill(); if (root) rmSync(root, { recursive: true, force: true }) })
  test('an active goal and an ended one both survive a restart', async () => {
    test.setTimeout(150_000)
    const repo = mkRepo('r')
    await api('POST', '/api/onboarding/complete')
    const id = (await api('POST', '/api/claude-code/sessions', { path: repo, engine: 'claude-code', prompt: 'hello there', workspace: 'current' })).id as string
    const get = () => api('GET', `/api/claude-code/sessions/${id}`)
    await expect.poll(async () => (await get()).state, { timeout: 30_000 }).toBe('running')
    await api('PUT', `/api/claude-code/sessions/${id}/goal`, { text: 'all tests pass', key: crypto.randomUUID() })
    expect((await get()).goal).toMatchObject({ text: 'all tests pass', status: 'pending', by: 'owner' }) // shown at once, before the engine has read it
    await kill(); await start()
    expect((await get()).goal?.text, 'kept across the restart').toBe('all tests pass')
    await api('PUT', `/api/claude-code/sessions/${id}/goal`, { text: null })
    const after = await get()
    expect(after.goal).toBeUndefined()
    await kill(); await start()
    expect((await get()).goal).toBeUndefined()
  })
})
