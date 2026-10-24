import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, expectInside, test } from './fixtures'

/** Cmd-K, sidebar icons, the rowing status, the Coding tab, the Details panel, and the chat mic. */

const call = (env: { url: string; token: string }, method: string, path: string, body?: unknown) =>
  fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }).then(async (r) => {
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
    return r.json() as Promise<any>
  })

const openBot = async (page: Page, name: string) => {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill(name)
  await page.keyboard.press('Enter')
  await expect(page.locator('.composer textarea')).toBeVisible()
}

const send = async (page: Page, text: string) => {
  const box = page.locator('.composer textarea')
  await box.fill(text)
  await box.press('Enter')
}

test.beforeEach(async ({ page, size }) => {
  await page.evaluate(() => (window as any).desktop.setAdvancedMode(false))
  await page.reload()
  await page.locator('.rail').waitFor()
  const got = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
  expect(got, 'window content size').toEqual(size)
})

test('palette: no Settings, Activity, or Usage; has New crew and New agent', async ({ page }) => {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette-list').waitFor()
  const labels = (await page.locator('.palette-list li[role=option] .truncate').allTextContents()).map((s) => s.trim())
  const banned = labels.filter((l) => l === 'Settings' || l === 'Activity' || l === 'Usage' || l.startsWith('Settings:'))
  expect(banned, `palette labels: ${labels.join(' | ')}`).toEqual([])
  expect(labels, `palette labels: ${labels.join(' | ')}`).toContain('New crew')
  expect(labels, `palette labels: ${labels.join(' | ')}`).toContain('New agent')
})

test('sidebar: generated agent icons are gone', async ({ page }) => {
  const pebbles = () => page.locator('.rail .pb')
  await expect(pebbles(), 'icon rail shows generated pebbles').toHaveCount(0)
  await page.evaluate(() => localStorage.setItem('boathouse.railWidth', '280'))
  await page.reload()
  await page.locator('.rail.wide').waitFor()
  await expect(pebbles(), 'wide sidebar shows generated pebbles').toHaveCount(0)
  await expect(page.locator('.rail').getByRole('button', { name: 'Bot 01' })).toBeVisible()
})

type Sample = { working: boolean; boat: boolean; anim: string; reply: boolean }

/** Polls until the fake model echoes `token`, so a short busy state is caught. */
async function watch(page: Page, token: string): Promise<Sample[]> {
  const samples: Sample[] = []
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    const s = await page.evaluate((token) => {
      const hit = (sel: string) => [...document.querySelectorAll(sel)].some((el) => (el.textContent ?? '').includes('working…'))
      const boat = document.querySelector('svg.rower')
      const blade = boat?.querySelector('.boat')
      return {
        working: hit('.activity-line') || hit('.crew-thinking'),
        boat: !!boat,
        anim: blade ? getComputedStyle(blade).animationName : '',
        reply: [...document.querySelectorAll('.assistant .md')].some((el) => (el.textContent ?? '').includes(token)),
      }
    }, token)
    samples.push(s)
    if (s.reply) return samples
    await new Promise((r) => setTimeout(r, 25))
  }
  return samples
}

test('rowing: a busy chat shows the boat instead of working…', async ({ page }) => {
  await openBot(page, 'Bot 01')
  await send(page, 'boat-probe-status')
  const samples = await watch(page, 'boat-probe-status')
  const flags = samples.map((s) => `${s.working ? 'W' : '.'}${s.boat ? 'B' : '.'}`).join('')
  expect(samples.some((s) => s.reply), 'the reply arrived').toBe(true)
  expect.soft(samples.some((s) => s.boat), `rower missing (${flags})`).toBe(true)
  expect.soft(samples.some((s) => s.working), `working… still shown (${flags})`).toBe(false)
})

test('rowing: Settings Rowing animation toggle', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(page.locator('.settings')).toBeVisible()
  const tabs = page.locator('.set-nav [role=tab]')
  const names = (await tabs.count())
    ? (await tabs.allInnerTexts()).map((s) => s.trim()).filter(Boolean)
    : await page.locator('.set-select option').allTextContents()
  const seen: string[] = []
  let home = ''
  for (const name of names) {
    if (await tabs.count()) await page.getByRole('tab', { name, exact: true }).click()
    else await page.locator('.set-select').selectOption({ label: name })
    const labels = await page.getByRole('switch').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''))
    seen.push(...labels)
    if (labels.includes('Rowing animation')) home = name
  }
  expect(seen, 'switches found while walking Settings').toContain('Rowing animation')
  const reduce = await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)
  const toggle = page.getByRole('switch', { name: 'Rowing animation' })
  const show = async () => {
    if (!(await page.locator('.settings').isVisible())) await page.getByRole('button', { name: 'Settings', exact: true }).click()
    if (await tabs.count()) await page.getByRole('tab', { name: home, exact: true }).click()
    else await page.locator('.set-select').selectOption({ label: home })
  }

  const check = async (on: boolean, token: string) => {
    await show()
    if ((await toggle.getAttribute('aria-checked')) !== String(on)) await toggle.click()
    await expect(toggle).toHaveAttribute('aria-checked', String(on))
    await openBot(page, 'Bot 01')
    await send(page, token)
    const samples = await watch(page, token)
    expect(samples.some((s) => s.reply), token).toBe(true)
    expect(samples.some((s) => s.working), `${token} still says working…`).toBe(false)
    if (on && !reduce) expect(samples.some((s) => s.boat && s.anim && s.anim !== 'none'), `${token} boat is rowing`).toBe(true)
    if (!on) expect(samples.some((s) => s.boat && s.anim && s.anim !== 'none'), `${token} boat keeps rowing while the switch is off`).toBe(false)
  }
  await check(true, 'boat-probe-on')
  await check(false, 'boat-probe-off')
})

function script(file: string, extra: Record<string, { match: string; tool: string; input: Record<string, unknown> }>) {
  const before = readFileSync(file, 'utf8')
  writeFileSync(file, JSON.stringify({ ...extra, ...JSON.parse(before) }, null, 2))
  return () => writeFileSync(file, before)
}

test('panel: Coding tab opens a read-only session', async ({ page, env }) => {
  test.setTimeout(90_000)
  const repo = join(env.root, 'code-repo')
  mkdirSync(repo, { recursive: true })
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: repo })
  git('init', '-q')
  writeFileSync(join(repo, 'a.txt'), 'hi\n')
  git('add', '.')
  git('commit', '-q', '-m', 'init')
  await call(env, 'POST', '/api/claude-code/repos', { path: repo })
  await call(env, 'POST', '/api/agents', { name: 'Code Bot' })
  await page.reload()
  await page.locator('.rail').waitFor()
  await openBot(page, 'Code Bot')
  const restore = script(env.fakeScript, {
    code: { match: 'start a coding session', tool: 'claude_code_start', input: { repo, prompt: 'Add a greeting file', title: 'Add greeting', worktree: 'none', confirm: 'yes' } },
  })
  try {
    await send(page, 'please start a coding session')
    await page.getByRole('button', { name: 'Show side panel' }).click()
    const pane = page.getByRole('complementary', { name: 'Bot panel' })
    const coding = pane.getByRole('tab', { name: 'Coding', exact: true })
    await expect.soft(coding, 'the tab is named Coding').toBeVisible()
    await expect.soft(pane.getByRole('tab', { name: 'Coding sessions', exact: true }), 'the old Coding sessions tab is gone').toHaveCount(0)
    const tab = (await coding.count()) ? coding : pane.getByRole('tab', { name: /^Coding/ })
    await tab.click()
    const row = pane.getByRole('button', { name: /Add greeting/ })
    await expect(row).toBeVisible({ timeout: 30_000 })
    await row.click()
    const panel = page.locator('.side-panel')
    await expect(panel).toBeVisible()
    await expect(panel.getByRole('heading', { name: 'Add greeting' })).toBeVisible()
    await expect(panel.locator('.code-activity')).toBeVisible()
    await expect(panel.getByRole('button', { name: 'Steer', exact: true })).toHaveCount(0)
    await expect(panel.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0)
    await expect(panel.getByRole('button', { name: 'Resume' })).toHaveCount(0)
    await expect(panel.getByRole('button', { name: 'Queue merge' })).toHaveCount(0)
    await expect(panel.getByRole('tab', { name: 'Changes' })).toHaveCount(0)
    await expect(panel.getByRole('tab', { name: 'Tests' })).toHaveCount(0)
    await expect(panel.getByRole('tab', { name: 'Activity' })).toHaveCount(0)
  } finally { restore() }
})

test('details: no memories or add buttons; todo list and subagents stay', async ({ page, env }) => {
  const a = await call(env, 'POST', '/api/agents', { name: 'Detail Bot' })
  const now = Date.now()
  const task = { id: 'task-short', agentId: a.id, kind: 'subagent', title: 'Short note', status: 'done', worker: 'task-short', result: 'All fine.', startedAt: now - 5000, endedAt: now - 4000 }
  const entry = {
    seq: 50, updatedSeq: now, entryId: 'plan-reg', agentId: a.id, sessionId: a.currentSessionId, createdAt: now,
    body: { kind: 'plan', todos: [{ id: '1', content: 'Write the regression', status: 'in_progress' }] },
  }
  const db = join(env.root, 'data', 'server.db')
  const q = (sql: string) => execFileSync('sqlite3', [db, sql], { encoding: 'utf8' })
  q(`INSERT OR REPLACE INTO tasks(id, agent_id, data) VALUES('${task.id}', '${a.id}', '${JSON.stringify(task).replace(/'/g, "''")}')`)
  q(`INSERT OR REPLACE INTO entries(entry_id, agent_id, session_id, seq, updated_seq, kind, data) VALUES('plan-reg', '${a.id}', '${a.currentSessionId}', 50, ${now}, 'plan', '${JSON.stringify(entry).replace(/'/g, "''")}')`)
  await page.reload()
  await page.locator('.rail').waitFor()
  await openBot(page, 'Detail Bot')
  await page.getByRole('button', { name: 'Show side panel' }).click()
  const pane = page.locator('.pane-body')
  await expect(pane.getByRole('heading', { name: 'Subagents', exact: true })).toBeVisible()
  await expect(pane.getByText('Short note', { exact: true })).toBeVisible()
  await expect(pane.getByRole('list', { name: 'Plan' })).toContainText('Write the regression')
  await expect.soft(pane.getByRole('heading', { name: 'Memory', exact: true })).toHaveCount(0)
  await expect.soft(pane.getByRole('button', { name: /^Add\b/ })).toHaveCount(0)
})

test('composer: chat mic button', async ({ page }) => {
  await openBot(page, 'Bot 01')
  const mic = page.locator('.composer').getByRole('button', { name: /microphone|dictate|\bmic\b/i })
  await expect(mic).toHaveCount(1)
  await expect(mic).toBeVisible()
  await expectInside(mic, page, 'mic button inside the window')
})
