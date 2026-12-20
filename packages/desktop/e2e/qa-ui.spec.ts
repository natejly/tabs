import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { deleteBotsItCreates, expect, test, shownChat, SHOWN_CHAT } from './fixtures'
import { openSettingsPage } from './settingsNav'
import { openSessionTab, openStagePanel, panelNames } from './stage'

deleteBotsItCreates()

/** Adds scripted replies for one test. The fake model re-reads the file on every call. */
function script(file: string, extra: Record<string, { match: string; tool: string; input: Record<string, unknown> }>) {
  const before = readFileSync(file, 'utf8')
  writeFileSync(file, JSON.stringify({ ...extra, ...JSON.parse(before) }, null, 2))
  return () => writeFileSync(file, before)
}

const send = async (page: Page, text: string) => {
  const box = shownChat(page).box
  await box.fill(text)
  await box.press('Enter')
}

const openBot = async (page: Page, name: string) => {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill(name)
  await page.keyboard.press('Enter')
  await expect(shownChat(page).box).toBeVisible()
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
      working: document.querySelectorAll('.cs-chat .chat:not([hidden] *) .typing-row').length > 0,
      cursor: document.querySelectorAll('.md.caret').length,
      texts: [...document.querySelectorAll('.cs-chat .chat:not([hidden] *) .assistant .md')].map((el) => (el.textContent ?? '').replace(/\s+/g, ' ').trim()).filter(Boolean),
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

test('a Claude Code task opens from the Sessions panel, with no Coding tab', async ({ page, env }) => {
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
    code: { match: 'start a coding session', tool: 'code', input: { action: 'start', repo, prompt: 'Add a greeting file', title: 'Add greeting', worktree: 'none', confirm: 'yes' } },
  })
  try {
    await send(page, 'please start a coding session')
    await expect(page.getByRole('group', { name: 'Code', exact: true })).toHaveCount(0)
    // No chat card (#1149) and no Coding tab: the session opens from the Sessions panel.
    let id = ''
    await expect.poll(async () => { id = (await call(env, 'GET', '/api/claude-code/sessions')).find((x: { title: string }) => x.title === 'Add greeting')?.id ?? ''; return id }, { timeout: 30_000 }).not.toBe('')
    await openSessionTab(page, id)
    await expect(page.getByTestId('code-session').getByText('Add greeting').first()).toBeVisible()
    await openStagePanel(page, 'Details')
    expect(await panelNames(page)).not.toContain('Coding')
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

test('simple mode shows the working mark and each bubble arrives complete, one at a time', async ({ page, env }) => {
  await simple(page)
  await openBot(page, 'Bot 01')
  // An earlier spec's turn on this shared Bot can still be finishing: its late reply would be mistaken for a partial bubble of this one. Let the Bot go idle before taking the baseline.
  await expect.poll(async () => ((await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json()) as { name: string; status: string }[]).find((a) => a.name === 'Bot 01')?.status, { timeout: 60_000 }).toBe('idle')
  await page.waitForTimeout(1500) // its last reply reaches the transcript a beat after the status
  // A new Bot opens with no greeting any more (#828, starter cards), so there is nothing to wait for before `prior` is read.
  await expect(page.locator(`${SHOWN_CHAT} .typing-row`)).toHaveCount(0)
  await expect(page.locator('.tool-line')).toHaveCount(0)
  const prior = new Set(await page.evaluate(() => [...document.querySelectorAll('.cs-chat .chat:not([hidden] *) .assistant .md')].map((el) => (el.textContent ?? '').replace(/\s+/g, ' ').trim()).filter(Boolean)))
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
  const reply = page.locator(`${SHOWN_CHAT} .assistant.msg`).first()
  await expect(reply).toBeVisible({ timeout: 20_000 })
  await expect(reply.getByRole('group', { name: 'Reply feedback' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Thumbs up' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Thumbs down' })).toHaveCount(0)
})

// The danger list lives on the Autonomy page, which is in the plain Settings nav since the autonomy work (it replaced Dev-only "Approvals & review").
test('Approvals & privacy shows the danger list, and a dangerous action still asks first', async ({ page, env }) => {
  await simple(page)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(page.getByRole('tab', { name: 'Approvals & review' })).toHaveCount(0)
  await openSettingsPage(page, 'Safety')
  await expect(page.getByRole('radiogroup', { name: 'Autonomy level' }).getByRole('radio', { name: 'Act on its own' })).toHaveAttribute('aria-checked', 'true') // the default level ('high'); "Let the Bot decide" is part of the level now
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
    const card = page.locator(`${SHOWN_CHAT} .approval.pending`) // earlier specs on this Bot may have left resolved cards
    await expect(card).toBeVisible({ timeout: 20_000 })
    await expect(card).toContainText("Run a command on Bot 02's computer?") // the card is titled by what it asks (#957); the chat's "Needs you" wording is gone
    await expect(card).toContainText('Force-pushes (overwrites remote history)')
    await expect(card.getByRole('button', { name: /^Approve/ })).toBeVisible()
    await card.getByRole('button', { name: /^Not now/ }).click()
    await expect(card).toHaveCount(0)
    await expect(page.locator(`${SHOWN_CHAT} .approval.bad.resolved`)).toHaveCount(0) // a card the owner answered leaves the chat
  } finally { restore() }
})

test('hover controls, Save to Files, no chat-header menu, side panel tabs', async ({ page, env }) => {
  await simple(page)
  await openBot(page, 'Bot 03')
  await expect(page.locator('.chat-head').getByRole('button', { name: /more/i })).toHaveCount(0)
  await expect(page.locator('.chat-head [aria-haspopup="menu"]')).toHaveCount(0)
  await send(page, `${'Save this reply to the library. '.repeat(12)}`)
  // Pin the reply to the long answer: a reaction can start a hidden turn whose short reply would otherwise become `.last()`.
  const reply = page.locator(`${SHOWN_CHAT} .assistant.msg`).filter({ hasText: 'Save this reply to the library' }).first()
  await expect(reply).toContainText('Mock reply:', { timeout: 20_000 })
  await expect(page.getByRole('button', { name: 'Send to the running turn' })).toHaveCount(0)
  await reply.hover()
  const bar = reply.locator('.reaction-bar')
  await expect(bar).toBeVisible()
  await bar.getByRole('button', { name: 'Add reaction' }).click()
  await page.getByRole('button', { name: /^React / }).first().click()
  await expect(reply.locator('.reaction-pill.mine')).toHaveCount(1)
  await reply.hover()
  await bar.getByRole('button', { name: 'More actions' }).click()
  await page.getByRole('menuitem', { name: 'Save to Files' }).click()
  await expect(page.getByRole('menuitem', { name: 'Saved' })).toBeVisible()
  const pane = await openStagePanel(page, 'Details')
  const names = await panelNames(page)
  expect(names).toContain('Details')
  expect(names).not.toContain('Computer') // the Computer pin shows only when the Bot has a box or a session (#920, #956); Bot 03 has neither
  for (const n of ['Subagents', 'Coding', 'Context']) expect(names).not.toContain(n) // Coding appears only while a session is active; Context is Dev mode only
  await expect(pane.getByRole('heading', { name: 'Memory', exact: true })).toHaveCount(0)
  await expect(pane.getByRole('form', { name: 'Add routine' })).toHaveCount(0) // the Details routines list (#216) only links to the Routines page; no inline form
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click() // the Throwaway Bot has a (stubbed) box: its Computer pin is there
  await expect.poll(() => panelNames(page)).toContain('Computer') // at 900px the Stage covers the chat, so wait on the pins, not the chat region
  const computer = await openStagePanel(page, 'Computer')
  await expect(computer.getByRole('heading', { name: /'s computer$/ })).toBeVisible()
})
