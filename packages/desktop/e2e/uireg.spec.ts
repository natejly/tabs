import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, expectInside, test } from './fixtures'
import { openStagePanel, panelNames } from './stage'

/** Cmd-K, sidebar icons, the shimmer status indicator, the Details panel, and the chat composer. */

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
  await page.evaluate(() => (window as any).desktop.setDevMode(false))
  await page.reload()
  await page.locator('.rail').waitFor()
  const got = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
  test.skip(got.width < size.width || got.height < size.height, `this display is too small for a ${size.width}x${size.height} window (got ${got.width}x${got.height})`)
  expect(got, 'window content size').toEqual(size)
})

test('⌘N empty state: no Settings, Activity, or Usage; offers New crew and New bot', async ({ page }) => {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette-list').waitFor()
  const labels = (await page.locator('.palette-list li[role=option] .truncate').allTextContents()).map((s) => s.trim())
  const banned = labels.filter((l) => l === 'Settings' || l === 'Activity' || l === 'Usage' || l.startsWith('Settings:'))
  expect(banned, `palette labels: ${labels.join(' | ')}`).toEqual([])
  expect(labels, `palette labels: ${labels.join(' | ')}`).toContain('New crew')
  expect(labels, `palette labels: ${labels.join(' | ')}`).toContain('New bot')
})

test('sidebar: each agent row shows its icon', async ({ page }) => {
  await expect(page.locator('.rail .rail-bot :is(.pb, .ava)').first()).toBeVisible()
  await page.evaluate(() => localStorage.setItem('boathouse.railWidth', '280'))
  await page.reload()
  await page.locator('.rail.wide').waitFor()
  const row = page.locator('.rail-rows .rail-row', { has: page.locator('b', { hasText: /^Bot 01$/ }) })
  await expect(row).toBeVisible()
  await expect(row.locator('.pb, .ava')).toBeVisible()
})

test('status indicator: shimmer text while active, no boat animation', async ({ page }) => {
  await openBot(page, 'Bot 01')
  await send(page, 'shimmer-probe-status')
  const deadline = Date.now() + 20_000
  let sawShimmer = false
  let sawDots = false
  while (Date.now() < deadline) {
    const s = await page.evaluate((token) => ({
      shimmer: !!document.querySelector('.typing-row .activity-line.shimmer'),
      dots: !!document.querySelector('.typing-row .typing-bubble'),
      reply: [...document.querySelectorAll('.assistant .md')].some((el) => (el.textContent ?? '').includes(token)),
      boat: !!document.querySelector('.working-mark'),
    }), 'shimmer-probe-status')
    if (s.shimmer) sawShimmer = true
    if (s.dots) sawDots = true
    expect(s.boat, 'no working-mark boat').toBe(false)
    if (s.reply) break
    await new Promise((r) => setTimeout(r, 25))
  }
  expect.soft(sawShimmer || sawDots, 'some indicator showed').toBe(true)
})

function script(file: string, extra: Record<string, { match: string; tool: string; input: Record<string, unknown> }>) {
  const before = readFileSync(file, 'utf8')
  writeFileSync(file, JSON.stringify({ ...extra, ...JSON.parse(before) }, null, 2))
  return () => writeFileSync(file, before)
}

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
  const pane = await openStagePanel(page, 'Details')
  // Subagents are cards in Details (finished ones too, newest few), never a panel tab.
  expect(await panelNames(page)).not.toContain('Subagents')
  await expect(pane.getByTestId('subagent-card')).toContainText('Short note')
  await expect(pane.getByRole('list', { name: 'Plan' })).toContainText('Write the regression')
  await expect.soft(pane.getByRole('heading', { name: 'Memory', exact: true })).toHaveCount(0)
  await expect.soft(pane.getByRole('button', { name: /^Add\b(?! routine$)/ })).toHaveCount(0) // the always-on Routines section keeps its Add routine (#216)
})

test('composer: no mic button, Send and attach stay inside the window', async ({ page }) => {
  await openBot(page, 'Bot 01')
  const composer = page.locator('.composer')
  await expect(composer.getByRole('button', { name: /hands-free voice|microphone|dictate|\bmic\b/i })).toHaveCount(0)
  const send = composer.getByRole('button', { name: 'Send', exact: true })
  await expect(send).toBeVisible()
  await expectInside(send, page, 'send button inside the window')
})
