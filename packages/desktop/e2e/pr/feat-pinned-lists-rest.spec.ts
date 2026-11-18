import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '../fixtures'
import { openStagePanel } from '../stage'

// The rest of "a pinned icon is a list; an opened tab is the thing itself": a subagent and a shell job open as closable tabs after the divider (⌘-click beside).
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/pinned-lists-rest'

test('Subagents and shell jobs open as tabs; ⌘-click opens beside', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(120_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = (n: string) => page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? '1440' : '900'}-${n}-${theme}.png` })
  const a = { id: env.throwaway } // a Bot with a computer
  const now = Date.now()
  const rows = [
    { id: 'plr-sub', agentId: a.id, kind: 'subagent', title: 'Research flights', status: 'running', worker: 'plr-sub', result: 'Looking at fares.', startedAt: now - 3000 },
    { id: 'plr-sh', agentId: a.id, kind: 'shell', title: 'npm run build', status: 'running', startedAt: now - 2000 },
  ]
  for (const t of rows) execFileSync('sqlite3', [join(env.root, 'data', 'server.db'), `INSERT OR REPLACE INTO tasks(id, agent_id, data) VALUES('${t.id}', '${a.id}', '${JSON.stringify(t).replace(/'/g, "''")}')`])
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${a.id}"]`).click()

  // Subagents: the list in Details; a row is a tab of its own, not an in-place thread with Back
  await openStagePanel(page, 'Details')
  await page.getByRole('button', { name: /Subagents/ }).first().click()
  await page.getByRole('button', { name: /Research flights/ }).first().click()
  await expect(page.locator('.stage-item[data-kind="subagent"]:not(.kept)')).toBeVisible()
  await expect(page.locator('.top-rail .bs-tab[data-kind="subagent"]')).toHaveCount(1)
  await shot('subagent-tab')

  // A shell job: the Computer list row opens its log as a tab
  await openStagePanel(page, 'Computer')
  const row = page.locator('[data-session="plr-sh"]')
  await expect(row).toBeVisible({ timeout: 20_000 })
  await row.click()
  await expect(page.locator('.stage-item[data-kind="viewer"]:not(.kept) .task-log')).toBeVisible()
  await shot('shell-log-tab')
  // ⌘-click on the list row while another tab is in front opens beside
  await page.locator('.top-rail .bs-tab[data-kind="subagent"] .bs-body').click()
  await openStagePanel(page, 'Computer')
  await row.click({ modifiers: [process.platform === 'darwin' ? 'Meta' : 'Control'] })
  await expect(page.locator('.stage-item.split')).toHaveCount(2)
})
