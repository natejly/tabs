import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { IMPORT_HOME, expect, test, SHOWN_CHAT } from '../fixtures'
import { call, LONG } from '../chatfix'
import { openSessions, showChat } from '../stage'

// feat/spectate-resume-terminals-pending: the Stage's tab column lines up with the Stage under it; each Bot keeps its workspace (layout and chat scroll,
// following new messages when it was at the bottom); a send shows at once, grey until stored; any Claude Code session on this computer can be resumed.
test.use({ size: { width: 1280, height: 800 } })
test.beforeAll(async ({ env }) => { await env.app.evaluate(({ BrowserWindow }) => { for (const w of BrowserWindow.getAllWindows()) if (w.isMaximized()) w.unmaximize() }) })
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const layout = async (page: import('@playwright/test').Page, k: 'u' | 'i') => { await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()); await page.keyboard.press(`${MOD}+${k}`) } // ⌘U Chat only, ⌘I Split (blurred first: the composer reads ⌘I as italic)
const box = (page: import('@playwright/test').Page, sel: string) => page.locator(sel).first().evaluate((e) => { const b = e.getBoundingClientRect(); return { l: b.left, r: b.right } })

test('the active Stage tab starts exactly where the Stage starts: no step at the divider', async ({ page }) => {
  await page.locator('.rail').waitFor()
  await page.keyboard.press(`${MOD}+t`)
  await expect(page.locator('.top-rail .bs-tab.on')).toBeVisible()
  const [tab, stage, rail, body] = [await box(page, '.top-rail .bs-tab.on'), await box(page, '.stage'), await box(page, '.top-rail'), await box(page, '.cs-body')]
  expect(Math.abs(tab.l - stage.l), `tab ${tab.l} vs stage ${stage.l}`).toBeLessThan(0.5)
  expect(Math.abs(rail.r - body.r)).toBeLessThan(0.5)
})

test('switching Bots keeps each Bot\'s workspace; a chat left at the bottom shows the new messages on return, one scrolled up stays put', async ({ page, env }) => {
  test.setTimeout(240_000)
  writeFileSync(env.fakeScript, JSON.stringify({ 'ws-long': { match: 'ws long', tool: '', input: {}, reply: LONG } }))
  const a = await call(env, 'POST', '/api/agents', { name: 'Ws One' }), b = await call(env, 'POST', '/api/agents', { name: 'Ws Two' })
  await page.reload(); await page.locator('.rail').waitFor()
  const pick = (n: string) => page.locator('.rail').getByRole('button', { name: n, exact: true }).click()
  await pick('Ws One')
  const tr = page.locator(`.transcript[data-agent="${a.id}"]`)
  for (let i = 0; i < 4; i++) {
    await call(env, 'POST', '/api/sendPrompt', { agentId: a.id, text: 'ws long', messageId: crypto.randomUUID() })
    await expect(tr.locator('.assistant').nth(i)).toBeVisible({ timeout: 30_000 })
  }
  const gap = () => tr.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight)
  // Layout per Bot: One has the Stage open, Two has it hidden.
  await layout(page, 'i')
  await expect(page.locator('.chat-stage')).toHaveAttribute('data-stage', 'on')
  await pick('Ws Two'); await page.waitForTimeout(300)
  await layout(page, 'u')
  await expect(page.locator('.chat-stage')).toHaveAttribute('data-stage', 'off')
  await pick('Ws One')
  await expect(page.locator('.chat-stage'), 'One\'s Stage comes back with it').toHaveAttribute('data-stage', 'on')
  await pick('Ws Two')
  await expect(page.locator('.chat-stage'), 'Two stays hidden').toHaveAttribute('data-stage', 'off')
  await pick('Ws One')

  // At the bottom, away, a new reply: back at the bottom with it on screen.
  await tr.evaluate((el) => { el.scrollTop = el.scrollHeight })
  await expect.poll(gap).toBeLessThan(4)
  await pick('Ws Two')
  await call(env, 'POST', '/api/sendPrompt', { agentId: a.id, text: 'ws long', messageId: crypto.randomUUID() })
  await expect(tr.locator('.assistant').nth(4)).toBeAttached({ timeout: 30_000 })
  await page.waitForTimeout(500)
  await pick('Ws One')
  // A long reply opens at its first line (as it does while you watch): the new reply's top is on screen.
  const inView = () => tr.evaluate((el) => { const row = el.querySelectorAll('.assistant')[4]; if (!row) return 'none'; const a = row.getBoundingClientRect(), v = el.getBoundingClientRect(); return a.top >= v.top - 2 && a.top < v.bottom ? 'in view' : `top ${Math.round(a.top - v.top)} of ${Math.round(v.height)}` })
  await expect.poll(inView, { message: 'the new reply is in view' }).toBe('in view')

  // Scrolled up, away, back: the same place.
  await tr.evaluate((el) => { el.scrollTop = 200 })
  await page.waitForTimeout(300)
  await pick('Ws Two'); await page.waitForTimeout(300)
  await pick('Ws One')
  await expect.poll(() => tr.evaluate((el) => Math.round(el.scrollTop))).toBeGreaterThan(150)
  expect(await tr.evaluate((el) => el.scrollTop)).toBeLessThan(250)
  void b
})

test('a sent message shows at once, grey while sending, and turns normal once stored', async ({ page, env }) => {
  writeFileSync(env.fakeScript, JSON.stringify({ 'sp-hi': { match: 'pending hello', tool: '', input: {}, reply: 'Hi.' } }))
  const a = await call(env, 'POST', '/api/agents', { name: 'Pending Bot' })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail').getByRole('button', { name: 'Pending Bot', exact: true }).click()
  await showChat(page)
  // Hold the request so the in-flight state can be seen.
  let release!: () => void
  const held = new Promise<void>((r) => { release = r })
  await page.route('**/api/sendPrompt', async (route) => { await held; await route.continue() })
  const box = page.getByRole('textbox', { name: 'Message' })
  await box.fill('pending hello'); await box.press('Enter')
  const bubble = page.locator(`.transcript[data-agent="${a.id}"] .bubble.user`).filter({ hasText: 'pending hello' })
  await expect(bubble).toBeVisible()
  await expect(bubble).toHaveClass(/sending/)
  release()
  await expect(bubble).not.toHaveClass(/sending/, { timeout: 15_000 })
  await page.unroute('**/api/sendPrompt')

  // A send that fails stays, grey, with the reason and Retry.
  test.info().annotations.push({ type: 'allow-console-error', description: 'ERR_FAILED|Failed to fetch|net::' })
  await page.route('**/api/sendPrompt', (route) => route.abort())
  await box.fill('pending hello again'); await box.press('Enter')
  const failed = page.locator(`.transcript[data-agent="${a.id}"] .bubble.user`).filter({ hasText: 'pending hello again' })
  await expect(failed).toHaveClass(/failed/)
  await expect(page.locator(`${SHOWN_CHAT} .send-failed`)).toContainText('Not sent')
  await page.unroute('**/api/sendPrompt')
  await page.locator(`${SHOWN_CHAT} .send-failed`).getByRole('button', { name: 'Retry' }).click()
  await expect(failed).not.toHaveClass(/failed|sending/, { timeout: 15_000 })
})

test('Import lists every Claude Code session on this computer, any folder; Resume approves the folder and opens it', async ({ page, env }) => {
  test.setTimeout(180_000)
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'any-'))), cwd = join(dir, 'loose-folder-qx'); mkdirSync(cwd)
  const id = 'dddddddd-1111-4222-8333-000000000009'
  const proj = join(IMPORT_HOME, '.claude', 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-')); mkdirSync(proj, { recursive: true })
  writeFileSync(join(proj, `${id}.jsonl`), [
    { type: 'user', cwd, gitBranch: 'main', timestamp: '2026-11-20T09:00:00Z', message: { role: 'user', content: 'Tidy the loose scripts' } },
    { type: 'assistant', timestamp: '2026-11-20T09:01:00Z', message: { role: 'assistant', content: [{ type: 'text', text: 'Done.' }] } },
  ].map((x) => JSON.stringify(x)).join('\n') + '\n')
  await call(env, 'POST', '/api/agents', { name: 'Resume Bot' })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail').getByRole('button', { name: 'Resume Bot', exact: true }).click()
  await openSessions(page)
  await page.getByTestId('sessions-panel').getByTestId('sessions-import').click()
  const all = page.getByTestId('import-all')
  const row = all.locator(`[data-any="${id}"]`)
  await expect(row).toContainText('Tidy the loose scripts')
  await expect(row).toContainText('loose-folder-qx')
  await page.getByRole('searchbox', { name: 'Search all Claude sessions' }).fill('loose scripts')
  await expect(all.locator('li')).toHaveCount(1)
  await row.getByTestId('import-any').click()
  await page.getByRole('button', { name: 'Approve and resume' }).click()
  await expect(page.locator('[data-testid="code-session"]').first()).toBeVisible({ timeout: 30_000 })
  const repos = (await call(env, 'GET', '/api/claude-code/config')).repos as { path: string }[]
  expect(repos.some((r) => realpathSync(r.path) === cwd), 'the folder was approved').toBe(true)

  // The coding tab's composer: a send shows at once under the transcript; a failed one says so and offers Retry, and its words are not lost.
  test.info().annotations.push({ type: 'allow-console-error', description: 'ERR_FAILED|Failed to fetch|net::' })
  const tab = page.locator('[data-testid="code-session"]').first()
  await page.route('**/api/claude-code/sessions/*/send', (route) => route.abort())
  const input = tab.locator('.ct-composer textarea').first()
  await input.fill('keep these words'); await input.press('Enter')
  const out = tab.getByTestId('ct-outbox')
  await expect(out).toContainText('keep these words')
  await expect(out).toContainText('Not sent')
  await expect(input).toHaveValue('') // the words live in the failed bubble, not back in the box
  await page.unroute('**/api/claude-code/sessions/*/send')
  await out.getByRole('button', { name: 'Retry' }).click()
  await expect(out).toHaveCount(0, { timeout: 20_000 })
})

test('thinking: the character shows with no dots over it; once the reply streams in, the character and status line under it are gone', async ({ page, env }) => {
  writeFileSync(env.fakeScript, JSON.stringify({ 'pr-hold': { match: 'hold think', tool: '', input: {}, reply: 'ok', holdMs: 4000 } })) // otherwise the fake model echoes the prompt a word every 30 ms
  const a = await call(env, 'POST', '/api/agents', { name: 'Stream Bot' })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail').getByRole('button', { name: 'Stream Bot', exact: true }).click()
  await showChat(page)
  const tr = page.locator(`.transcript[data-agent="${a.id}"]`)
  await call(env, 'POST', '/api/sendPrompt', { agentId: a.id, text: 'hold think', messageId: crypto.randomUUID() })
  await expect(tr.locator('.presence:not(.out)')).toBeVisible({ timeout: 20_000 })
  await page.waitForTimeout(1200) // the dots would have faded in by now
  expect(await tr.locator('.presence circle[data-c^="dot"]').evaluateAll((cs) => cs.filter((c) => Number(c.getAttribute('opacity') ?? 0) > 0.01).length), 'no thinking dots').toBe(0)
  await expect(tr.locator('.assistant').filter({ hasText: 'ok' })).toBeVisible({ timeout: 20_000 })
  await call(env, 'POST', '/api/sendPrompt', { agentId: a.id, text: Array.from({ length: 200 }, (_, i) => `word${i}`).join(' '), messageId: crypto.randomUUID() })
  const reply = tr.locator('.assistant').filter({ hasText: 'word5' })
  await expect(reply).toBeVisible({ timeout: 30_000 })
  await expect(tr.locator('.presence:not(.out)')).toHaveCount(0)
  expect(await reply.textContent(), 'still streaming when checked').not.toContain('word199')
})
