import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, openBotChat, test } from '../fixtures'
import { showChat } from '../stage'

// The tab's git header (#1072) asks for /git, which these stubbed sessions do not serve: that 404 is expected.
test.beforeEach(({}, info) => { info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }) })

// Real server, fake engine (BOATHOUSE_FAKE_PROVIDER): the take/give/send routes, the codecontrol event, transcript events and approvals are the production ones.
// The only stub is the last test, which makes the control routes 404 to check the read-only path.
const SHOTS = '/Users/natejly/Desktop/personal-agent/app/.claude/worktrees/qa-shots/code-tab'
const mkRepo = (name: string) => { const d = join(mkdtempSync(join(tmpdir(), 'cc-tab-')), name); mkdirSync(d); for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', a, { cwd: d }); return d }
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}

test('coding tab on the real routes: take over, send and steer, approve in the tab clears the chat card, hand back', async ({ page, env }, info) => {
  test.setTimeout(150_000)
  const shot = (n: string) => page.screenshot({ path: `${SHOTS}/${n}-${info.project.name}.png` })
  const repo = mkRepo('tab-repo')
  await call(env, 'POST', '/api/claude-code/repos', { path: repo })
  await call(env, 'PATCH', `/api/agents/${env.throwaway}`, { autonomy: 'careful', skipPermissions: false, autoMode: false }) // Ask first: the fake tool call raises a card
  writeFileSync(env.fakeScript, JSON.stringify({ go: { match: 'zz-tab', tool: 'code', input: { action: 'start', repo: 'tab-repo', prompt: 'Add a farewell file', title: 'Add farewell', worktree: 'none' } } }))
  await openBotChat(page, 'Throwaway')
  await showChat(page)
  const box = page.locator('.composer textarea')
  await box.fill('zz-tab'); await box.press('Enter')
  const sessions = (): Promise<any[]> => call(env, 'GET', '/api/claude-code/sessions')
  const approveChat = async () => { const b = page.locator('.approval.pending').getByRole('button', { name: /^Approve/ }).first(); if (await b.isVisible().catch(() => false)) await b.click({ timeout: 5000 }) }
  await expect.poll(async () => { await approveChat(); return (await sessions()).some((s) => s.title === 'Add farewell') }, { timeout: 30_000 }).toBe(true)
  const s = (await sessions()).find((x) => x.title === 'Add farewell')
  const holder = async () => (await call(env, 'GET', `/api/claude-code/sessions/${s.id}`)).control?.holder
  const tab = page.getByTestId('code-session')
  const card = page.locator('.wg').filter({ hasText: 'Add farewell' })
  // The chat card and the tab read one state: same chip word after every change.
  const same = () => expect.poll(async () => [await tab.locator('.ct-head .wg-chip').textContent(), await card.locator('.wg-chip').textContent()].join('|'), { timeout: 15_000 }).toMatch(/^(.+)\|\1$/)
  await expect(tab).toBeVisible({ timeout: 20_000 })

  // The Bot drives: header says so, the composer is a placeholder, and the header holds the only Take over.
  await expect(tab.locator('.ct-title')).toHaveText('Add farewell')
  await expect(tab).toContainText('Claude Code')
  await expect(tab.getByTestId('ct-control')).toContainText('Throwaway is driving')
  await expect(tab.getByLabel('Message to the session')).toBeDisabled()
  await expect(tab.getByRole('button', { name: 'Take over' })).toHaveCount(1)
  await expect(tab.locator('.ct-scroll')).toContainText('Fake session: nothing ran.')
  await shot('bot-driving')

  // Take over makes the composer active (server holds it too).
  await tab.getByRole('button', { name: 'Take over' }).click()
  await expect(tab.getByTestId('ct-control')).toContainText("You're driving")
  await expect(tab.getByLabel('Message to the session')).toBeEnabled()
  expect(await holder()).toBe('owner')
  await same()

  // Send (queued behind the running turn) and steer both reach the engine.
  const msg = tab.getByLabel('Message to the session')
  await msg.fill('hello engine')
  await tab.getByRole('button', { name: 'Queue' }).click()
  await expect(tab.getByTestId('ct-queue')).toHaveText('1 queued') // held while the turn runs: Boathouse sends it as its own turn once this one ends
  await expect(tab.locator('.ct-scroll')).not.toContainText('Fake session got: hello engine')
  await msg.fill('steer now')
  await msg.press('ControlOrMeta+Enter') // steering ends the running turn; the queued message then goes out as the next one
  await expect(tab.locator('.ct-scroll')).toContainText('Fake session got: steer now', { timeout: 15_000 })
  await expect(tab.locator('.ct-scroll')).toContainText('Fake session got: hello engine', { timeout: 20_000 })
  await expect(tab.getByTestId('ct-queue')).toHaveCount(0, { timeout: 15_000 })
  await same()
  await shot('you-driving')

  // An approval the session raises: shown in the tab, answered there, and the chat card clears.
  await msg.fill('this needs approval')
  await tab.getByRole('button', { name: /^(Send|Queue)$/ }).click() // the turn ended: the session is idle, so this is a Send
  await expect(tab.getByTestId('ct-needs')).toBeVisible({ timeout: 20_000 })
  await expect(card.locator('.wg-chip')).toHaveText('Needs you')
  const ask = tab.locator('.approval.pending')
  await expect(ask).toBeVisible()
  await ask.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished))) // the card rises in: shoot and judge it settled
  expect(await ask.evaluate((el) => getComputedStyle(el).opacity)).toBe('1')
  await expect(ask.getByRole('button', { name: /^Approve/ })).toBeEnabled()
  await expect(ask).toContainText('/etc/hosts') // the change is on the card's face
  const pv = await ask.locator('.approval-preview').boundingBox(), dt = await ask.getByRole('button', { name: 'Details' }).boundingBox()
  if (pv && dt) expect(pv.y + pv.height).toBeLessThanOrEqual(dt.y) // above whatever the worker wrote
  await expect(page.getByTestId('needs-toast')).toHaveCount(0) // the tab shows the ask itself; the toast would cover its composer
  await shot('needs-you')
  await ask.getByRole('button', { name: /^Approve/ }).click()
  await expect(tab.getByTestId('ct-needs')).toHaveCount(0, { timeout: 15_000 })
  await expect(tab.locator('.ct-scroll')).toContainText('Fake tool allowed', { timeout: 15_000 })
  await expect(card.locator('.wg-chip')).not.toHaveText('Needs you', { timeout: 15_000 })
  await expect(card.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0)
  await same()

  // Diff opens as a Stage split beside the transcript (a worktree-less session has no base: the view says so).
  await tab.getByRole('button', { name: 'Diff', exact: true }).click()
  await expect(page.getByTestId('code-view-diff')).toBeVisible()
  await expect(tab).toBeVisible()
  await shot('diff-split')

  // Hand to the Bot: the composer goes back to the placeholder.
  await tab.getByRole('button', { name: /^Hand to / }).click()
  await expect(tab.getByTestId('ct-control')).toContainText('Throwaway is driving')
  await expect(tab.getByLabel('Message to the session')).toBeDisabled()
  expect(await holder()).toBe('bot')

  // One actions row and no horizontal overflow, also squeezed to 320px.
  const ys = await Promise.all(['Diff', 'Stop', 'Hide tool calls'].map(async (n) => (await tab.getByRole('button', { name: n, exact: true }).boundingBox())!.y))
  expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(4)
  const overflow = () => tab.evaluate((el) => { const bad: string[] = []; el.querySelectorAll('*').forEach((n) => { const e = n as HTMLElement; if (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX === 'visible' && e.clientWidth > 0) bad.push(`${e.className}:${e.scrollWidth}>${e.clientWidth}`) }); return { root: el.scrollWidth - el.clientWidth, bad } })
  expect((await overflow()).root).toBeLessThanOrEqual(0)
  await tab.evaluate((el) => { el.style.width = '320px'; el.style.flex = 'none' })
  const o = await overflow()
  expect(o.root).toBeLessThanOrEqual(0)
  expect(o.bad).toEqual([])
  await shot('narrow')
  for (const x of await sessions()) if (x.live) await call(env, 'POST', `/api/claude-code/sessions/${x.id}/stop`).catch(() => undefined)
})

test('an ask in a background session of the same Bot still raises the toast, above the front tab\'s composer', async ({ page, env }, info) => {
  test.setTimeout(150_000)
  await call(env, 'POST', '/api/claude-code/repos', { path: mkRepo('bg-repo-a') })
  await call(env, 'POST', '/api/claude-code/repos', { path: mkRepo('bg-repo-b') })
  await call(env, 'PATCH', `/api/agents/${env.throwaway}`, { autonomy: 'careful', skipPermissions: false, autoMode: false })
  const start = (repo: string, title: string) => ({ match: `zz-${title}`, tool: 'code', input: { action: 'start', repo, prompt: `Do ${title}`, title, worktree: 'none' } })
  writeFileSync(env.fakeScript, JSON.stringify({ a: start('bg-repo-a', 'alpha'), b: start('bg-repo-b', 'bravo') }))
  await openBotChat(page, 'Throwaway')
  await showChat(page)
  const box = page.locator('.composer textarea')
  const sessions = (): Promise<any[]> => call(env, 'GET', '/api/claude-code/sessions')
  const approveChat = async () => { const b = page.locator('.approval.pending').getByRole('button', { name: /^Approve/ }).first(); if (await b.isVisible().catch(() => false)) await b.click() }
  for (const t of ['alpha', 'bravo']) {
    await showChat(page)
    await box.fill(`zz-${t}`); await box.press('Enter')
    await expect.poll(async () => { await approveChat(); return (await sessions()).some((x) => x.title === t) }, { timeout: 30_000 }).toBe(true)
  }
  const alpha = (await sessions()).find((x) => x.title === 'alpha')
  // Bravo's tab is in front. The ask is raised by alpha, which no tab in front shows.
  await expect(page.getByTestId('code-session').locator('.ct-title')).toHaveText('bravo', { timeout: 20_000 })
  await call(env, 'POST', `/api/claude-code/sessions/${alpha.id}/take`)
  await call(env, 'POST', `/api/claude-code/sessions/${alpha.id}/send`, { text: 'this needs approval', steer: true }) // steered: the brief's turn never ends in the fake, so a queued message would be held
  const toast = page.getByTestId('needs-toast')
  if (await page.locator('.chat-stage[data-narrow]').count()) { // the chat is behind the Stage: the ask is raised as a toast, above the front tab's composer
    await expect(toast).toBeVisible({ timeout: 25_000 })
    await expect(toast).toContainText('needs you')
    const t = (await toast.boundingBox())!
    const c = (await page.getByTestId('code-session').locator('.ct-composer').boundingBox())!
    expect(t.y + t.height).toBeLessThanOrEqual(c.y + 1)
    await page.screenshot({ path: `${SHOTS}/toast-background-${info.project.name}.png` })
  } else { // the chat shows its card beside the Stage: no toast needed, and none covers the composer
    await expect(page.locator('.wg').filter({ hasText: 'alpha' }).locator('.wg-chip')).toHaveText('Needs you', { timeout: 25_000 })
    await expect(toast).toHaveCount(0)
  }
  await call(env, 'POST', '/api/approvals/deny-all').catch(() => undefined)
  for (const x of await sessions()) if (x.live) await call(env, 'POST', `/api/claude-code/sessions/${x.id}/stop`).catch(() => undefined)
})

// The one stubbed test: a server without the control routes (404) leaves the tab read-only with a plain banner.
test('coding tab: control routes missing (404) keep it read-only', async ({ page, env }, info) => {
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  await page.addInitScript(({ agentId, sessionId }) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const session = { id: 's1', agentId, repoId: 'r1', cwd: '/repo', title: 'Old server', prompt: 'p', source: 'agent', engine: 'claude-code', state: 'running', live: true, files: [], costUsd: 0, turns: 1, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 1000, startedAt: now - 1000 }
    const data = { sessionId: 's1', title: 'Old server', repo: 'repo', state: 'running', live: true, phase: 'running', files: [], filesCount: 0, costUsd: 0, turns: 1, startedAt: now - 1000 }
    window.fetch = async (input, init) => {
      const p = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href).pathname
      if (p === `/api/agents/${agentId}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 'ro-1', agentId, sessionId, createdAt: now, body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', state: 'active', fallback: 'Coding "Old server"', data } }] })
      if (p === '/api/claude-code/sessions') return json([session])
      if (p === '/api/claude-code/sessions/s1') return json(session)
      if (p === '/api/claude-code/sessions/s1/events') return json([])
      if (/\/sessions\/s1\/(take|give|send)$/.test(p)) return json({ error: 'Not found' }, 404)
      return orig(input, init)
    }
  }, { agentId: env.throwaway, sessionId })
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await showChat(page)
  await page.locator('.wg').filter({ hasText: 'Old server' }).getByRole('button', { name: 'Open', exact: true }).click()
  const tab = page.getByTestId('code-session')
  await tab.getByRole('button', { name: 'Take over' }).click()
  await expect(tab).toContainText("can't hand control over yet")
  await expect(tab.getByRole('button', { name: 'Take over' })).toBeEnabled() // read-only clears on the next call that works, so it can be retried
  await expect(tab.getByLabel('Message to the session')).toBeDisabled()
})
