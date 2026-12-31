import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { closeSettings, openCodingAgents, openSettingsPage, openBotTab } from '../settingsNav'
import { openSessions } from '../stage'

// The Cursor engine's desktop surfaces against the scripted fake CLI (server/src/plugins/cursor-cli/fakecursor.mjs; TABS_CURSOR_BIN is set in e2e/fixtures.ts): no `cursor-agent` and no Cursor account is ever touched.
test.use({ keys: false })
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
const openComposer = async (page: Page) => { if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i'); await openSessions(page); await expect(page.getByTestId('ncs')).toBeVisible() }

test('Cursor settings card shows the CLI status and Refresh re-checks; Cursor is a default and per-Bot engine', async ({ page, env }) => {
  const st = await call(env, 'GET', '/api/cursor/status?fresh=1')
  expect(st.state).toBe('ready')
  await openSettingsPage(page, 'models')
  await openCodingAgents(page)
  const card = page.locator('[data-setting="models.cursor"]')
  await expect(card.getByText('Ready', { exact: true })).toBeVisible({ timeout: 30_000 })
  await expect(card).toContainText(/Cursor \d{4}\.\d+\.\d+/)
  await expect(card).toContainText('dev@example.test')
  await expect(card.getByTestId('cursor-models')).toContainText('Auto')
  await card.scrollIntoViewIfNeeded()
  const fresh = page.waitForRequest((r) => r.url().includes('/api/cursor/status?fresh=1'))
  await card.getByRole('button', { name: 'Refresh' }).click()
  await fresh
  await expect(card.getByText('Ready', { exact: true })).toBeVisible()
  await expect(page.locator('[data-setting="models.coding-engine"] select option')).toContainText(['Claude Code', 'Codex', 'Cursor'])

  const bot = env.throwaway
  await closeSettings(page)
  await page.locator(`.rail-bot[data-id="${bot}"]`).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Bot settings', exact: true }).click()
  const dlg = page.getByTestId('bot-settings')
  await openBotTab(dlg, 'Model')
  await expect(dlg.getByRole('combobox', { name: 'Coding engine' }).locator('option')).toContainText(['Use default', 'Claude Code', 'Codex', 'Cursor'])
})

test('Cursor is a selectable start engine with its own models, and choosing it shows the Agent decides chip', async ({ page, env }) => {
  const repo = mkdtempSync(join(tmpdir(), 'cursor-e2e-repo-'))
  for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', ['-C', repo, ...a])
  await call(env, 'POST', '/api/claude-code/repos', { path: repo, label: 'cursor-repo' })
  await page.evaluate(() => localStorage.removeItem('boathouse.newtab.coding'))
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await openComposer(page)
  const ncs = page.getByTestId('ncs')
  await ncs.getByRole('button', { name: /^Engine and model/ }).click()
  const card = page.getByRole('dialog', { name: 'Choose an engine and model' })
  await card.getByRole('button', { name: 'Cursor', exact: true }).click()
  // the list follows the rail: Cursor's own models from the CLI, not Claude's or Codex's
  await expect(card.getByRole('option', { name: 'GPT-5', exact: true })).toBeVisible()
  await expect(card.getByRole('option', { name: 'Claude 4 Sonnet' })).toBeVisible()
  await card.getByRole('option', { name: 'GPT-5', exact: true }).click()
  await expect(ncs.getByRole('button', { name: 'Engine and model: Cursor · GPT-5' })).toBeVisible()
  await expect(ncs.getByTestId('ncs-decides')).toBeVisible()
  await expect(ncs.getByTestId('ncs-decides')).toContainText('Agent decides')
  // back on Claude Code the mode chip returns
  await ncs.getByRole('button', { name: /^Engine and model/ }).click()
  await card.getByRole('button', { name: 'Claude Code', exact: true }).click()
  await card.getByRole('option').first().click()
  await expect(ncs.getByTestId('ncs-decides')).toHaveCount(0)
})
