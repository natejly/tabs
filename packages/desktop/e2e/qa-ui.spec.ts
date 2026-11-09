import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { deleteBotsItCreates, expect, test } from './fixtures'
import { openSettingsPage } from './settingsNav'

deleteBotsItCreates()

/** Adds scripted replies for one test. The fake model re-reads the file on every call. */
function script(file: string, extra: Record<string, { match: string; tool: string; input: Record<string, unknown> }>) {
  const before = readFileSync(file, 'utf8')
  writeFileSync(file, JSON.stringify({ ...extra, ...JSON.parse(before) }, null, 2))
  return () => writeFileSync(file, before)
}

const send = async (page: Page, text: string) => {
  const box = page.locator('.composer textarea')
  await box.fill(text)
  await box.press('Enter')
}

const openBot = async (page: Page, name: string) => {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill(name)
  await page.keyboard.press('Enter')
  await expect(page.locator('.composer textarea')).toBeVisible()
}

const simple = async (page: Page) => {
  await page.evaluate(() => (window as any).desktop.setDevMode(false))
  await page.reload()
  await page.locator('.rail').waitFor()
}

type Sample = { working: boolean; cursor: number; texts: string[] }
/** Samples the transcript until `done`, so a bubble that streams in can be caught mid-way. */
async function watch(page: Page, done: (s: Sample) => boolean, ms = 25_000): Promise<Sample[]> {
  const samples: Sample[] = []
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    const s = await page.evaluate(() => ({
      working: document.querySelectorAll('.typing-row').length > 0,
      cursor: document.querySelectorAll('.md.caret').length,
      texts: [...document.querySelectorAll('.assistant .md')].map((el) => (el.textContent ?? '').replace(/\s+/g, ' ').trim()).filter(Boolean),
    }))
    samples.push(s)
    if (done(s)) return samples
    await new Promise((r) => setTimeout(r, 40))
  }
  return samples
}

const call = (env: { url: string; token: string }, method: string, path: string, body?: unknown) =>
  fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }).then(async (r) => {
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
    return r.json() as Promise<any>
  })

test('Claude Code sessions open as a read-only transcript, not under Code', async ({ page, env }) => {
  const repo = join(env.root, 'code-repo')
  mkdirSync(repo, { recursive: true })
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: repo })
  git('init', '-q')
  writeFileSync(join(repo, 'a.txt'), 'hi\n')
  git('add', '.')
  git('commit', '-q', '-m', 'init')
  await call(env, 'POST', '/api/claude-code/repos', { path: repo })
  const a = await call(env, 'POST', '/api/agents', { name: 'Code Bot' })
  await page.reload()
  await page.locator('.rail').waitFor()
  await openBot(page, 'Code Bot')
  const restore = script(env.fakeScript, {
    code: { match: 'start a coding session', tool: 'claude_code_start', input: { repo, prompt: 'Add a greeting file', title: 'Add greeting', worktree: 'none', confirm: 'yes' } },
  })
  try {
    await send(page, 'please start a coding session')
    await expect(page.getByRole('group', { name: 'Code', exact: true })).toHaveCount(0)
    await page.getByRole('button', { name: 'Show side panel' }).click()
    await page.getByRole('tab', { name: 'Coding' }).click()
    const row = page.locator('.pane-body').getByRole('button', { name: /Add greeting/ })
    await expect(row).toBeVisible({ timeout: 30_000 })
    await row.click()
    const panel = page.locator('.side-panel')
    await expect(panel).toBeVisible()
    await expect(panel.getByRole('heading', { name: 'Add greeting' })).toBeVisible()
    await panel.getByRole('radio', { name: 'Summary' }).click() // sessions open in Terminal by default (live CLI); the read-only transcript is the Summary view
    await expect(panel.locator('.code-activity')).toBeVisible()
    await expect(panel.getByRole('button', { name: 'Steer', exact: true })).toHaveCount(0)
    await expect(panel.getByRole('button', { name: 'Resume' })).toHaveCount(0)
    await expect(panel.getByRole('button', { name: 'Queue merge' })).toHaveCount(0)
    await expect(panel.getByRole('tab', { name: 'Changes' })).toHaveCount(0)
    await expect(panel.getByRole('tab', { name: 'Tests' })).toHaveCount(0)
    await expect(panel.getByRole('tab', { name: 'Activity' })).toHaveCount(0)
    expect(a.id).toBeTruthy()
  } finally { restore() }
})

/** A visible reply that later grows is a partial. Texts already on screen (the creation intro) are ignored. */
function grew(samples: Sample[], prior: Set<string>): string[] {
  const seen: string[] = []
  const bad: string[] = []
  for (const s of samples) {
    for (const t of s.texts) {
      if (prior.has(t) || seen.includes(t)) continue
      for (const prev of seen) if (t.startsWith(prev) && t.length > prev.length) bad.push(prev)
      seen.push(t)
    }
  }
  return [...new Set(bad)]
}

test('simple mode shows the working mark and each bubble arrives complete, one at a time', async ({ page }) => {
  await simple(page)
  await openBot(page, 'Bot 01')
  await expect(page.locator('.assistant').first()).toContainText('You were just', { timeout: 20_000 })
  await expect(page.locator('.typing-row')).toHaveCount(0)
  await expect(page.locator('.tool-line')).toHaveCount(0)
  const prior = new Set(await page.evaluate(() => [...document.querySelectorAll('.assistant .md')].map((el) => (el.textContent ?? '').replace(/\s+/g, ' ').trim()).filter(Boolean)))
  const a = 'bubble-alpha-end'
  const b = 'bubble-beta-end'
  await send(page, a)
  const first = await watch(page, (s) => s.texts.some((t) => t.includes(a)))
  const seenA = first.findIndex((s) => s.texts.some((t) => t.includes(a)))
  expect(seenA, 'the reply shows up').toBeGreaterThanOrEqual(0)
  expect(first.slice(0, seenA).some((s) => s.working), 'the working mark shows before the bubble').toBe(true)
  expect(first.every((s) => s.cursor === 0), 'no streaming cursor').toBe(true)
  expect(grew(first, prior), 'the first bubble is never a partial').toEqual([])
  await send(page, b)
  const second = await watch(page, (s) => s.texts.some((t) => t.includes(b)))
  const seenB = second.findIndex((s) => s.texts.some((t) => t.includes(b)))
  expect(seenB, 'the second reply shows up').toBeGreaterThanOrEqual(0)
  expect(second.every((s) => s.cursor === 0), 'still no streaming cursor').toBe(true)
  expect(grew(second, prior), 'each bubble is complete').toEqual([])
  expect(second.every((s) => !s.texts.some((t) => t.includes(b)) || s.texts.some((t) => t.includes(a))), 'the second bubble waits until the first is there').toBe(true)
  await expect(page.locator('.md.streaming')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Send to the running turn' })).toHaveCount(0)
})

test('replies have no thumbs bar', async ({ page }) => {
  await simple(page)
  await openBot(page, 'Bot 04')
  await send(page, 'remember this reply')
  const reply = page.locator('.assistant.msg').first()
  await expect(reply).toBeVisible({ timeout: 20_000 })
  await expect(reply.getByRole('group', { name: 'Reply feedback' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Thumbs up' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Thumbs down' })).toHaveCount(0)
})

// The danger list lives on the Autonomy page, which is in the plain Settings nav since the autonomy work (it replaced Dev-only "Approvals & review").
test('The Autonomy page shows the danger list, and a dangerous action still asks first', async ({ page, env }) => {
  await simple(page)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(page.getByRole('tab', { name: 'Approvals & review' })).toHaveCount(0)
  await openSettingsPage(page, 'Autonomy')
  await page.locator('.settings-page .more-toggle[aria-expanded=false]').evaluateAll((els) => els.forEach((e) => (e as HTMLElement).click()))
  await expect(page.getByRole('switch', { name: 'Let the Bot decide' })).toHaveAttribute('aria-checked', 'true')
  const payment = page.getByRole('checkbox', { name: 'Money and payments' })
  await payment.scrollIntoViewIfNeeded()
  await expect(payment).toBeChecked()
  await payment.click()
  await expect(payment).not.toBeChecked()
  await expect.poll(async () => (await call(env, 'GET', '/api/settings')).assistant.danger.includes('payment')).toBe(false)
  await payment.click()
  await expect.poll(async () => (await call(env, 'GET', '/api/settings')).assistant.danger.includes('payment')).toBe(true)
  for (const label of ['Deleting files outside the workspace', 'Force pushes', 'Sending as you (emails, messages, posts, invites to other people)', 'Passwords and secrets', 'System-level changes']) {
    await expect(page.getByRole('checkbox', { name: label })).toBeChecked()
  }
  await openBot(page, 'Bot 02')
  const restore = script(env.fakeScript, {
    danger: { match: 'run the dangerous push', tool: 'box_shell', input: { command: 'git push --force origin main' } },
  })
  try {
    await send(page, 'please run the dangerous push')
    const card = page.locator('.approval.pending') // earlier specs on this Bot may have left resolved cards
    await expect(card).toBeVisible({ timeout: 20_000 })
    await expect(card).toContainText('Needs your OK')
    await expect(card.getByRole('button', { name: /^Approve/ })).toBeVisible()
    await card.getByRole('button', { name: /^Deny/ }).click()
    await expect(card).toHaveCount(0)
    await expect(page.locator('.approval.bad.resolved').last()).toContainText('Denied') // resolved approval cards collapse to one muted line (d01de616)
  } finally { restore() }
})

test('hover controls, Save to Files, no chat-header menu, side panel tabs', async ({ page }) => {
  await simple(page)
  await openBot(page, 'Bot 03')
  await expect(page.locator('.chat-head').getByRole('button', { name: /more/i })).toHaveCount(0)
  await expect(page.locator('.chat-head [aria-haspopup="menu"]')).toHaveCount(0)
  await send(page, `${'Save this reply to the library. '.repeat(12)}`)
  // Pin the reply to the long answer: a reaction can start a hidden turn whose short reply would otherwise become `.last()`.
  const reply = page.locator('.assistant.msg').filter({ hasText: 'Save this reply to the library' }).first()
  await expect(reply).toContainText('Mock reply:', { timeout: 20_000 })
  await expect(page.getByRole('button', { name: 'Send to the running turn' })).toHaveCount(0)
  await reply.hover()
  const bar = reply.locator('.reaction-bar')
  await expect(bar).toBeVisible()
  await bar.getByRole('button', { name: 'Add reaction' }).click()
  await bar.getByRole('button', { name: /^React / }).first().click()
  await expect(reply.locator('.reaction-pill.mine')).toHaveCount(1)
  await reply.hover()
  await bar.getByRole('button', { name: 'More actions' }).click()
  await bar.getByRole('menuitem', { name: 'Save to Files' }).click()
  await expect(page.getByRole('menuitem', { name: 'Saved' })).toBeVisible()
  await page.getByRole('button', { name: 'Show side panel' }).click()
  const pane = page.getByRole('complementary', { name: 'Bot panel' })
  await expect(pane.getByRole('tab', { name: 'Details' })).toBeVisible()
  await expect(pane.getByRole('tab', { name: 'Subagents' })).toHaveCount(0)
  await expect(pane.getByRole('tab', { name: 'Coding' })).toHaveCount(0) // Coding appears only while a session is active
  await expect(pane.getByRole('tab', { name: 'Library' })).toBeVisible()
  await expect(pane.getByRole('tab', { name: 'Computer' })).toBeVisible()
  await expect(pane.getByRole('tab', { name: 'Context' })).toBeVisible()
  await pane.getByRole('tab', { name: 'Library' }).click()
  await expect(pane.getByRole('heading', { name: 'Files' })).toBeVisible()
  await pane.getByRole('tab', { name: 'Computer' }).click()
  await expect(pane.getByRole('heading', { name: "Bot's computer" })).toBeVisible()
  await pane.getByRole('tab', { name: 'Details' }).click()
  await expect(pane.getByRole('heading', { name: 'Memory', exact: true })).toHaveCount(0)
  await expect(pane.getByRole('form', { name: 'Add routine' })).toHaveCount(0) // the Details routines list (#216) only links to the Routines page; no inline form
  await expect(pane.getByRole('button', { name: 'New folder' })).toHaveCount(0)
  await pane.getByRole('tab', { name: 'Library' }).click()
  await expect(pane.getByRole('button', { name: 'New folder' })).toHaveCount(0)
  await expect(pane.getByRole('button', { name: 'Upload' })).toHaveCount(0)
})
