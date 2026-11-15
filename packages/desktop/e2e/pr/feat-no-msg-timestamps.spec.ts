import type { Locator, Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { expect, test } from '../fixtures'

const CLOCK = /\b\d{1,2}:\d{2}\s?(AM|PM)?\b/i
const composer = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const send = async (page: Page, text: string) => { await composer(page).fill(text); await composer(page).press('Enter') }
const openBot = async (page: Page, name: string) => {
  await page.keyboard.press('ControlOrMeta+n')
  await page.locator('.palette input').fill(name)
  await page.keyboard.press('Enter')
  await expect(page.locator(`.composer textarea[placeholder^="Message ${name === 'Crew' ? 'the crew' : name}"]`)).toBeVisible() // a Main chat (#828) is already open: wait for this Bot's own composer
}

/** No visible time anywhere; every nav message keeps it as a tooltip; Option+Up still jumps. */
async function expectNoTimes(page: Page, scope: Locator) {
  await expect(scope.locator('.msg-time')).toHaveCount(0)
  await expect(scope.locator('.transcript time')).toHaveCount(0)
  const rows = scope.locator('[data-nav-msg]')
  expect(await rows.count()).toBeGreaterThanOrEqual(2)
  for (const row of await rows.all()) await expect(row).toHaveAttribute('title', /\d{1,2}:\d{2}/)
  // outside message bodies (the fake model echoes its prompt, which carries a clock)
  const chrome = await scope.locator('.transcript').evaluate((el) => { const c = el.cloneNode(true) as HTMLElement; c.querySelectorAll('.md').forEach((n) => n.remove()); return c.textContent ?? '' })
  expect(chrome).not.toMatch(CLOCK)
  await composer(page).click(); await composer(page).fill('')
  await page.keyboard.press('Alt+ArrowUp')
  await expect(page.locator('.msg-flash')).toHaveCount(1)
}

test.describe('no per-message timestamps', () => {
  test('main chat', async ({ page }) => {
    await openBot(page, 'Bot 10')
    await send(page, 'plain hello')
    await expect(page.locator('.assistant .md', { hasText: 'plain hello' }).last()).toBeVisible({ timeout: 20_000 })
    await expectNoTimes(page, page.locator('body'))
  })

  test('crew chat', async ({ page }) => {
    await openBot(page, 'Crew')
    const crew = page.getByRole('region', { name: /^Crew/ })
    await expect(crew).toBeVisible()
    await send(page, 'crew hello')
    await expect(crew.locator('.assistant .md', { hasText: 'crew hello' }).last()).toBeVisible({ timeout: 20_000 })
    await expectNoTimes(page, crew)
  })

  test('subagent thread', async ({ page, env }) => {
    const r = await fetch(`${env.url}/api/agents`, { method: 'POST', headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Thread Bot' }) })
    const a = await r.json() as { id: string }
    // seeded straight into tasks (a real subagent only echoes under the fake model); the thread renders the task's result, no timed messages exist
    const t = { id: 'task-nt', agentId: a.id, kind: 'subagent', title: 'Short note', status: 'running', worker: 'task-nt', result: 'All fine.', startedAt: Date.now() - 5000 }
    execFileSync('sqlite3', [join(env.root, 'data', 'server.db'), `INSERT OR REPLACE INTO tasks(id, agent_id, data) VALUES('${t.id}', '${a.id}', '${JSON.stringify(t)}')`])
    await page.evaluate(() => (window as any).desktop.setDevMode(true))
    await page.reload()
    await page.locator('.rail').waitFor()
    await openBot(page, 'Thread Bot')
    await page.getByRole('button', { name: 'Show side panel' }).click()
    await page.getByRole('tab', { name: 'Subagents' }).click()
    await page.locator('.task-list > li').first().locator('button.task-head').click()
    const log = page.locator('.pane-body').getByRole('log', { name: 'Helper conversation' })
    await expect(log).toBeVisible()
    await expect(log).toContainText('All fine.')
    await expect(log.locator('time')).toHaveCount(0)
    expect(await log.innerText()).not.toMatch(CLOCK)
  })

  test('routine tag', async ({ page, env }) => {
    const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
    const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
    const entries = [{ seq: 1, updatedSeq: 1, entryId: 'rr', agentId: env.throwaway, sessionId, createdAt: Date.now(), body: { kind: 'routine_report', routineId: 'r1', name: 'Reminder', text: 'Stretch' } }]
    await page.addInitScript(({ id, entries }) => {
      const orig = window.fetch.bind(window)
      window.fetch = async (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        if (url.includes(`/api/agents/${id}/transcript`)) return new Response(JSON.stringify({ entries }), { status: 200, headers: { 'content-type': 'application/json' } })
        return orig(input, init)
      }
    }, { id: env.throwaway, entries })
    await page.reload()
    await page.locator('.rail').waitFor()
    await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
    const tag = page.locator('.msg-tag')
    await expect(tag).toHaveText('⏰ Reminder')
    await expect(tag).toHaveAttribute('title', /\d{1,2}:\d{2}/)
  })
})
