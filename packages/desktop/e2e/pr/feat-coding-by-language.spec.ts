import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, openBotChat, test, shownChat, SHOWN_CHAT } from '../fixtures'
import { shotPath } from '../shot'
import { openSessionTab, showChat } from '../stage'

// Coding sessions by language alone. The scripted fake model calls the `code` tool as a real one would (real-model behaviour is untested here); the SDK and the Codex CLI are fakes (BOATHOUSE_FAKE_PROVIDER, fakecodex.mjs); temp git repos only, nothing is pushed.
const OUT = process.env.CBL_SHOTS ?? shotPath('coding-by-language')
const mkRepo = (name: string) => { const d = join(mkdtempSync(join(tmpdir(), 'cbl-')), name); mkdirSync(d); for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', ['-C', d, ...a]); return d }
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}

test('coding by language: start, Codex by name, one Allow card, follow-up, stop, finish; no pickers', async ({ page, env, theme, size }, info) => {
  test.skip(!['large-dark', 'small-light'].includes(info.project.name), 'large-dark and small-light only')
  test.setTimeout(240_000)
  mkdirSync(OUT, { recursive: true })
  const tag = `${size.width < 1000 ? 'small' : 'large'}-${theme}`
  const shot = (n: string) => page.screenshot({ path: join(OUT, `${n}-${tag}.png`) })
  const login = mkRepo('login-app')
  const fresh = mkRepo('brand-new')
  await call(env, 'POST', '/api/claude-code/repos', { path: login, label: 'login-app' })
  await expect.poll(async () => (await call(env, 'GET', '/api/agents')).find((a: { id: string }) => a.id === env.throwaway)?.status, { timeout: 60_000 }).toBe('idle') // an earlier spec's session wakes the Bot when it ends; fresh refuses while it works
  await call(env, 'POST', `/api/agents/${env.throwaway}/fresh`) // a coding session's report taints the chat it came back to (an earlier spec's), and a tainted chat's start asks the owner; start clean
  await openBotChat(page, 'Throwaway')
  const sessions = (): Promise<any[]> => call(env, 'GET', '/api/claude-code/sessions')
  const by = async (title: string) => (await sessions()).find((s) => s.title === title)
  const send = async (script: Record<string, unknown>, text: string) => {
    // A finished session wakes the Bot (#1228) and its report turn would take this message; let the Bot settle first.
    await expect.poll(async () => (await call(env, 'GET', '/api/agents')).find((a: { id: string }) => a.id === env.throwaway)?.status, { timeout: 60_000 }).toBe('idle')
    writeFileSync(env.fakeScript, JSON.stringify(script))
    await showChat(page)
    const b = shownChat(page).box; await b.fill(text); await b.press('Enter')
  }
  const noPickers = async () => {
    await expect(page.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Allow', exact: true })).toHaveCount(0)
    await expect(page.getByText(/Choose (a )?(repo|folder|engine)/)).toHaveCount(0)
    await expect(page.locator(`${SHOWN_CHAT} :is(.composer select, .composer [role="combobox"])`)).toHaveCount(0)
  }

  // (a) "fix the failing test in login-app": straight into its tab, zero cards.
  await send({ a: { match: 'qq-a', tool: 'code', input: { action: 'start', repo: 'login-app', prompt: 'Fix the failing test.', title: 'Fix failing test' } } }, 'qq-a fix the failing test in login-app')
  await expect.poll(async () => (await by('Fix failing test'))?.state, { timeout: 40_000 }).toBe('running')
  await openSessionTab(page, (await by('Fix failing test')).id) // no tab opens by itself and the chat card is gone (#1149)
  await expect(page.locator('.stage-item[data-kind="code"]:not(.kept)').first()).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('.top-rail .bs-tab.on [role="tab"]')).toHaveAttribute('title', 'Claude Code · login-app', { timeout: 10_000 })
  await noPickers()
  await shot('a-started')

  // (d) "also run the tests": no id, no card; the one running session gets it.
  await send({ d: { match: 'qq-d', tool: 'code', input: { action: 'message', prompt: 'Also run the tests.' } } }, 'qq-d also run the tests')
  await expect.poll(async () => (await by('Fix failing test'))?.lastBrief, { timeout: 30_000 }).toBe('Also run the tests.')
  await showChat(page)
  await noPickers()
  await shot('d-follow-up')

  // (g) "looks good, ship it": the session gets the server's own ship contract (branch mode here: no origin, so nothing is pushed).
  // The fake worker ends its turn on its own clock: finishing in the instant it closes (state still running, process gone) is a 409, so let it settle first. A finished session is resumed with the contract.
  await expect.poll(async () => (await by('Fix failing test'))?.state, { timeout: 30_000 }).toBe('idle')
  await send({ g: { match: 'qq-g', tool: 'code', input: { action: 'finish' } } }, 'qq-g looks good, ship it')
  await expect.poll(async () => (await by('Fix failing test'))?.lastBrief ?? '', { timeout: 30_000 }).toMatch(/The owner says to ship it\. Work only on branch .*Do not push/s)
  await noPickers()
  await shot('g-finish')

  // (f) "stop it".
  await send({ f: { match: 'qq-f', tool: 'code', input: { action: 'stop' } } }, 'qq-f stop it')
  await expect.poll(async () => (await by('Fix failing test'))?.state, { timeout: 30_000 }).toBe('stopped')
  await noPickers()
  await shot('f-stopped')

  // (b) "use codex ...": the engine word is enough; the Bot's own setting is not touched.
  const bot = env.throwaway
  await call(env, 'POST', '/api/claude-code/repos', { path: login, label: 'login-app' })
  await send({ b: { match: 'qq-b', tool: 'code', input: { action: 'start', repo: 'login-app', prompt: 'Add a dark mode toggle.', title: 'Dark mode', engine: 'use codex', effort: 'go hard' } } }, 'qq-b use codex to add a dark mode toggle, go hard')
  // Codex cannot make its own agent ask first, so its start always raises the owner's one Start Codex card (enforcesAsk === false); approve it.
  await expect.poll(async () => { const b = page.getByRole('button', { name: 'Approve', exact: true }).first(); if (await b.isVisible().catch(() => false)) await b.click().catch(() => undefined); return (await by('Dark mode'))?.engine }, { timeout: 40_000 }).toBe('codex')
  await openSessionTab(page, (await by('Dark mode')).id)
  await expect(page.locator('.top-rail .bs-tab.on [role="tab"]')).toHaveAttribute('title', 'Codex · login-app', { timeout: 10_000 })
  expect((await call(env, 'GET', '/api/agents')).find((a: { id: string }) => a.id === bot)?.codingEngine ?? '').toBe('')
  await noPickers()
  await shot('b-codex')
  await call(env, 'POST', `/api/claude-code/sessions/${(await by('Dark mode')).id}/stop`).catch(() => undefined)

  // (c) a new folder: exactly one Allow card, nothing started before the tap.
  // The Codex session's report taints this chat (#1228), and a tainted chat gets the Approve card, not the Allow card: start a clean chat.
  await expect.poll(async () => (await call(env, 'GET', '/api/agents')).find((a: { id: string }) => a.id === bot)?.status, { timeout: 60_000 }).toBe('idle')
  await call(env, 'POST', `/api/agents/${bot}/fresh`)
  await send({ c: { match: 'qq-c', tool: 'code', input: { action: 'start', repo: fresh, prompt: 'Scaffold it.', title: 'Scaffold' } } }, `qq-c start on ${fresh}`)
  await showChat(page)
  const card = page.locator('.wg').filter({ hasText: /Let Throwaway work in .*brand-new\?/ })
  await expect(card).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('button', { name: 'Allow', exact: true })).toHaveCount(1)
  await expect(page.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0)
  expect(await by('Scaffold')).toBeUndefined()
  await shot('c-allow-card')
  await card.getByRole('button', { name: 'Allow', exact: true }).click()
  await expect.poll(async () => (await by('Scaffold'))?.state, { timeout: 30_000 }).toBe('running')
  await shot('c-allowed')

  // (g, gate) a push the session asks for is still the owner's tap: Codex asks to run `git push` and waits on the existing card.
  await call(env, 'PATCH', `/api/agents/${bot}`, { autoMode: false })
  await send({ p: { match: 'qq-p', tool: 'code', input: { action: 'start', repo: 'login-app', prompt: 'SHELL: git push origin HEAD', title: 'Push attempt', engine: 'codex' } } }, 'qq-p push it')
  for (let i = 0; i < 40 && !(await by('Push attempt')); i++) { const b = page.getByRole('button', { name: 'Approve', exact: true }).first(); if (await b.isVisible().catch(() => false) && (await page.getByText(/Start Codex/).count()) > 0) await b.click().catch(() => undefined); await page.waitForTimeout(500) }
  await expect.poll(async () => (await by('Push attempt'))?.waiting?.toolName, { timeout: 60_000 }).toBe('Bash')
  expect((await by('Push attempt')).waiting.detail).toContain('git push')
  await showChat(page)
  await shot('g-push-gate')
  await page.locator(`${SHOWN_CHAT} .approval.pending`).getByRole('button', { name: /^Not now/ }).first().dispatchEvent('click') // the Deny button reads "Not now"

  for (const s of await sessions()) if (s.live) await call(env, 'POST', `/api/claude-code/sessions/${s.id}/stop`).catch(() => undefined)
})
