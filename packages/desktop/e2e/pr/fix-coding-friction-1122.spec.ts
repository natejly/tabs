import { mkdirSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openSessions } from '../stage'

// Coding-session friction fixes: the header in a narrow pane, the Split fallback, folded approval rows, the model chip and the themed, collapsed report.
// STUBBED session, routes and transcript (as feat-cc-details-panel.spec.ts), so rows and sizes are deterministic.
const SHOTS = '/private/tmp/claude-501/-Users-natejly-Desktop-personal-agent-app/67520788-5d3d-433c-9154-4751f76db0ac/scratchpad/coding-fix-shots'
const LONG = 'export const greeting = (name: string) => `Hello, ${name}! This line is deliberately very long so that it cannot fit a narrow diff pane without scrolling sideways`'
const DIFF = [{ path: 'src/greeting.ts', status: 'A', patch: `@@ -0,0 +1,2 @@\n+${LONG}\n+export const shout = (name: string) => greeting(name).toUpperCase()\n` }]
const T0 = 1_700_000_000_000
const note = (seq: number, text: string) => ({ seq, at: T0 + seq * 1000, kind: 'note', text })
const use = (seq: number, id: string, name: string, input: unknown) => ({ seq, at: T0 + seq * 1000, kind: 'tool_use', id, name, input })
const res = (seq: number, toolUseId: string) => ({ seq, at: T0 + seq * 1000, kind: 'tool_result', toolUseId, tail: '', isError: false })
const EVENTS = [
  use(1, 'w', 'EnterWorktree', { name: 'greeting' }), note(2, 'Waiting for approval: EnterWorktree'), note(3, 'Approved: EnterWorktree'), res(4, 'w'),
  note(5, 'Ships as a branch only (nothing is pushed): This is an existing checkout, not a task branch Tabs made.'),
  { seq: 6, at: T0 + 6000, kind: 'text', text: 'Now editing.' },
  note(7, 'Auto-approved by Coder: Write greeting.ts (Editing src/greeting.ts) — inside the worktree'), use(8, 'e1', 'Write', { file_path: '/r/src/greeting.ts', content: 'a\nb\n' }), res(9, 'e1'),
  note(10, 'Auto-approved by Coder: Write greeting.test.ts (Editing src/greeting.test.ts) — inside the worktree'), use(11, 'e2', 'Write', { file_path: '/r/src/greeting.test.ts', content: 'c\n' }), res(12, 'e2'),
]
const REPORT = 'Claude Code finished "Add greeting helper" (repo · worktree-greeting)\nMeasured: 1 commit ahead of main, 2 files changed (+4 −0), not pushed, working tree clean\n\n--- the worker\'s final message (its claim, not checked) ---\n\n> Done: added `src/greeting.ts`.'

async function openSession(page: Page, env: { url: string; token: string; throwaway: string }) {
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  await page.addInitScript(({ agentId, sessionId, DIFF, EVENTS, REPORT }) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const session = { id: 's1', agentId, repoId: 'r1', cwd: '/repo', title: 'Add greeting helper with a very long descriptive title', prompt: 'p', source: 'agent', engine: 'claude-code', model: 'claude-sonnet-4-5', branch: 'worktree-greeting', state: 'idle', live: true, phase: 'no_changes', files: [], costUsd: 0, turns: 1, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 200_000, result: { at: now, base: 'main', commitsAhead: 0, dirty: false } }
    const data = { sessionId: 's1', title: session.title, repo: 'repo', branch: session.branch, state: 'idle', live: true, phase: 'no_changes', files: [], filesCount: 0, costUsd: 0, turns: 1, startedAt: now - 200_000 }
    window.fetch = async (input, init) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      const p = u.pathname
      if (p === `/api/agents/${agentId}/transcript`) return json({ entries: [
        { seq: 1, updatedSeq: 1, entryId: 'cf-1', agentId, sessionId, createdAt: now, body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', state: 'active', fallback: 'Coding', data } },
        { seq: 2, updatedSeq: 2, entryId: 'cf-2', agentId, sessionId, createdAt: now + 1, body: { kind: 'notice', text: REPORT } },
      ] })
      if (p === '/api/claude-code/sessions') return json([session])
      if (p === '/api/claude-code/sessions/s1') return json(session)
      if (p === '/api/claude-code/sessions/s1/events') return json(u.searchParams.get('after') === '0' ? EVENTS : [])
      if (p === '/api/claude-code/engines') return json({ engines: [{ id: 'claude-code', label: 'Claude Code', models: [{ id: 'claude-opus-4-5', label: 'Opus 4.5' }] }] })
      if (p === '/api/claude-code/sessions/s1/details') return json({ machine: 'Mac', cwd: '/repo', editors: [], live: false, forge: 'github', folderGone: false, branch: session.branch, changes: { add: 0, del: 0, files: 0, base: 'main' } })
      if (p === '/api/claude-code/sessions/s1/ports') return json({ ports: [] })
      if (p === '/api/claude-code/sessions/s1/lineage') return json({ items: [] })
      if (p === '/api/claude-code/sessions/s1/branches') return json({ current: session.branch, branches: ['main'] })
      if (p === '/api/claude-code/sessions/s1/scripts') return json({ pm: 'npm', pmPath: '/usr/bin/npm', scripts: [], baseKnown: true, changed: [] })
      if (p === '/api/claude-code/sessions/s1/shells') return json([])
      if (p === '/api/claude-code/sessions/s1/git') return json({ branch: session.branch, base: 'main', forge: { kind: 'github', label: 'GitHub', noun: 'pull request' }, changed: [], can: {} })
      if (p === '/api/claude-code/sessions/s1/diff') return json({ base: 'main', files: DIFF })
      if (p === '/api/claude-code/sessions/s1/checkpoints') return json({ turns: [], latest: null, redo: null, none: 'Turns are recorded once the session works in a worktree of its own.' })
      return orig(input, init)
    }
  }, { agentId: env.throwaway, sessionId, DIFF, EVENTS, REPORT })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s1"]').click()
  await expect(page.getByTestId('code-session')).toBeVisible()
}

test('narrow pane: one-line header, compact model chip, folded approval rows, Split falls back, Details overlays', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
  mkdirSync(SHOTS, { recursive: true })
  await openSession(page, env)
  const tab = page.getByTestId('code-session')

  // header: title, chip and actions share one line; the meta row is one line too; no cost while it is unknown; no second title bar
  const head = tab.locator('.ct-head')
  await page.evaluate(() => localStorage.setItem('boathouse.diff.layout', 'split')) // asked for Split: a narrow body must still be stacked
  await tab.getByRole('button', { name: 'Diff' }).click()
  await expect(page.getByTestId('code-view-diff')).toContainText('src/greeting.ts', { timeout: 10_000 })
  const title = await tab.locator('.ct-title').boundingBox()
  const diffBtn = await tab.getByRole('button', { name: 'Diff' }).boundingBox()
  expect(Math.abs((title!.y + title!.height / 2) - (diffBtn!.y + diffBtn!.height / 2))).toBeLessThan(10)
  expect((await tab.locator('.ct-composer .ct-bar').boundingBox())!.height).toBeLessThan(44) // the bar stays one row
  await expect(head).not.toContainText('$0.00')
  await expect(page.locator('.stage-item-head', { hasText: /^Add greeting/ })).toHaveCount(0)

  // model chip: one button, raw id in plain text for a model the list does not know, never an error colour
  const chip = tab.getByTestId('ct-model')
  await expect(chip).toContainText('Sonnet') // the compact label, not the raw id (#1174)
  await expect(chip).not.toContainText('Unknown')
  expect(await chip.evaluate((e) => e.tagName)).toBe('BUTTON')
  await chip.click()
  await page.getByRole('menuitem', { name: /^Model/ }).click() // two sections, each showing its current value (#1174)
  await expect(page.getByRole('menuitemcheckbox', { name: 'Opus 4.5' })).toBeVisible()
  await page.getByRole('menuitem', { name: /^Effort/ }).click()
  await expect(page.getByRole('menuitemcheckbox', { name: /^Medium/ })).toBeVisible()
  await page.keyboard.press('Escape')

  // approval and automation notes are folded into their rows; the two edits are one group
  await expect(tab.locator('.ct-line')).toHaveCount(0)
  await expect(tab.locator('.tl-note', { hasText: 'Approved' }).first()).toBeVisible()
  await tab.getByText('Changed 2 files').click() // the group opens to its two rows
  await expect(tab.locator('.tl-note', { hasText: 'Auto-approved by Coder: inside the worktree' })).toHaveCount(2)
  await expect(tab.getByText('Created worktree greeting')).toBeVisible()
  await expect(tab.getByText('Changed 2 files')).toBeVisible()
  await expect(tab.getByText('Waiting for approval')).toHaveCount(0)

  // Split falls back to Stacked below its minimum width; long lines scroll inside their card
  const body = await page.getByTestId('code-view-diff').locator('.cd-main').boundingBox()
  if (body!.width < 640) await expect(page.getByTestId('code-view-diff').locator('.cd-srow')).toHaveCount(0)
  const patch = page.getByTestId('code-view-diff').locator('.cd-patch').first()
  expect(await patch.evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true)
  await page.screenshot({ path: `${SHOTS}/spec-diff-${info.project.name}.png` })

  // Details: closed under 1000px; opens as an overlay in a frame under 720px and never narrows the transcript
  await page.evaluate(() => localStorage.setItem('boathouse.cc.details', '1'))
  const before = await tab.boundingBox()
  const toggle = tab.getByTestId('ct-details-toggle')
  if ((await toggle.getAttribute('aria-pressed')) !== 'true') await toggle.click() // open by default in a wide window
  const panel = page.getByTestId('code-details')
  await expect(panel).toBeVisible()
  const frame = (await tab.locator('xpath=..').boundingBox())!
  if (frame.width < 720) {
    expect(await panel.evaluate((e) => getComputedStyle(e.closest('.dp')!).position)).toBe('absolute')
    expect(Math.round((await tab.boundingBox())!.width)).toBe(Math.round(before!.width))
    await expect(tab.getByTestId('ct-details-toggle')).toBeVisible() // the header stays in reach to close it
  }
  await page.screenshot({ path: `${SHOTS}/spec-details-${info.project.name}.png` })
})

test('the finished-session report follows the theme and starts folded', async ({ page, env }, info) => {
  mkdirSync(SHOTS, { recursive: true })
  await openSession(page, env)
  const block = page.locator('details.notice-block').first()
  if (!(await block.isVisible())) await page.keyboard.press('ControlOrMeta+i') // a 900px window shows the Stage or the chat, not both: back to the chat
  await expect(block).toBeVisible()
  expect(await block.evaluate((e) => (e as HTMLDetailsElement).open)).toBe(false)
  await block.locator('summary').click()
  const md = block.locator('.notice-body .md').first()
  await expect(md).toBeVisible()
  const [r, g, b] = (await md.evaluate((e) => getComputedStyle(e).backgroundColor)).match(/\d+(\.\d+)?/g)!.map(Number)
  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor)
  if (env.theme === 'dark') expect(r! + g! + b!).toBeLessThan(300) // not white paper on a dark page
  else expect(bg).toBeTruthy()
  await page.screenshot({ path: `${SHOTS}/spec-report-${info.project.name}.png` })
})
