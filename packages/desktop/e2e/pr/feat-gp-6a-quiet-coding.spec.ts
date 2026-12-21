import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '../fixtures'
import { openNewTab } from '../stage'
import type { Page } from '@playwright/test'

// GP-6a: the New tab and `/c` show coding rows only when coding is in use (a project, a session, or a Bot with the coding plugin); ⌘K always has one row.
// The seeded roster holds the coding plugin (fixtures.ts), so each test removes it first; the baseline reset puts it back after the file.
type Env = { url: string; token: string; throwaway: string }
const call = async (env: Env, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
const quiet = async (env: Env) => {
  for (const a of (await call(env, 'GET', '/api/agents')) as { id: string; plugins?: string[] }[]) {
    if (a.plugins?.includes('claude-code')) await call(env, 'PATCH', `/api/agents/${a.id}`, { plugins: a.plugins.filter((p) => p !== 'claude-code') })
  }
}
const box = (page: Page) => page.getByTestId('newtab').getByRole('combobox')
async function fresh(page: Page, bot: string) {
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${bot}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openNewTab(page)
  await box(page).fill('')
}

const SHOTS = process.env.GP6A_SHOTS // a folder: the PR's after pictures are written there
/** The Bot edge tab floats over the Stage's edge: nothing on the New tab page (row actions such as Stop) may sit under it. */
async function expectClearOfEdgeTab(page: Page) {
  const tab = page.getByTestId('chat-edge-tab')
  if ((await tab.count()) === 0) return
  const over = await page.evaluate(() => {
    const t = document.querySelector('[data-testid="chat-edge-tab"]')!.getBoundingClientRect()
    const hits: string[] = []
    for (const el of document.querySelectorAll<HTMLElement>('.ntp .ntp-row, .ntp .ntp-row *')) {
      const r = el.getBoundingClientRect()
      if (r.width && r.height && r.right > t.left && r.left < t.right && r.bottom > t.top && r.top < t.bottom) hits.push(el.className || el.tagName)
    }
    return hits
  })
  expect(over).toEqual([])
}
/** At 900px the chat drawer sits over the Stage (⌘I): the picture is taken in Full (⌘O) so the whole New tab page shows, then Split (⌘I) is put back. A no-op at larger sizes. */
async function shot(page: Page, path?: string) {
  const narrow = (await page.locator('.chat-stage[data-narrow]').count()) > 0
  if (narrow) await page.keyboard.press('ControlOrMeta+o')
  await expect(page.getByTestId('newtab')).toBeVisible()
  await expect(page.locator('.cs-chat.over')).toHaveCount(0)
  await page.waitForTimeout(800) // the slide ends
  await expectClearOfEdgeTab(page)
  if (path) await page.screenshot({ path })
  if (narrow) { await page.keyboard.press('ControlOrMeta+i'); await page.waitForTimeout(400) }
}
test('quiet root: no coding rows on the New tab, /c is a search, ⌘K and ⌘⇧C reach coding', async ({ page, env }, info) => {
  test.setTimeout(150_000)
  await quiet(env)
  const sessions = (await call(env, 'GET', '/api/claude-code/sessions')) as unknown[]
  const cfg = (await call(env, 'GET', '/api/claude-code/config')) as { repos?: unknown[] }
  test.skip(sessions.length > 0 || (cfg.repos?.length ?? 0) > 0, 'an earlier spec of this worker left a project or a session: coding is in use')
  await fresh(page, env.throwaway)
  await page.waitForTimeout(1500) // the in-use read answers; the rows must stay away
  await expect(page.getByTestId('ntp-start-coding')).toHaveCount(0)
  await shot(page, SHOTS ? join(SHOTS, `quiet-newtab-${info.project.name}.png`) : undefined) // also asserts the page clears the edge tab
  await box(page).fill('/c')
  await expect(page.getByTestId('newtab').getByRole('option').first()).not.toContainText('Start coding session')
  await expect(page.getByTestId('ntp-start-coding')).toHaveCount(0)
  await box(page).fill('')

  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette-list').waitFor()
  // The plugin rows load after ⌘K opens: wait for the row itself, and press Enter only once it is the first one.
  const row = page.locator('.palette-list li[role=option]').filter({ hasText: 'Start a coding session…' })
  await page.keyboard.type('Start a coding session')
  await expect(row).toBeVisible({ timeout: 10_000 })
  await expect(page.locator('.palette-list li[role=option]').first()).toContainText('Start a coding session…')
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `cmdk-row-${info.project.name}.png`) })
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('sessions-panel')).toBeVisible()
  await expect(page.getByTestId('ncs').getByRole('textbox', { name: 'Coding request' })).toBeFocused()

  await page.keyboard.press('Escape')
  await page.keyboard.press('ControlOrMeta+Shift+c')
  await expect(page.getByTestId('sessions-panel')).toBeVisible()
})

test('a project brings the rows back; so does a Bot made from the Coding template', async ({ page, env }, info) => {
  test.setTimeout(150_000)
  await quiet(env)
  const sessions = (await call(env, 'GET', '/api/claude-code/sessions')) as unknown[]
  const cfg = (await call(env, 'GET', '/api/claude-code/config')) as { repos?: unknown[] }
  if (sessions.length === 0 && (cfg.repos?.length ?? 0) === 0) {
    // The Coding template holds the plugin: its Bot alone makes coding "in use".
    const coder = await call(env, 'POST', '/api/agents', { name: 'Coder', instructions: 'x', plugins: ['memory', 'web', 'files', 'code', 'claude-code'] })
    await fresh(page, env.throwaway)
    await expect(page.getByTestId('ntp-start-coding')).toBeVisible({ timeout: 15_000 })
    if (SHOTS) await shot(page, join(SHOTS, `inuse-newtab-bot-${info.project.name}.png`))
    await call(env, 'PATCH', `/api/agents/${coder.id}`, { plugins: ['memory'] })
    await call(env, 'PATCH', `/api/agents/${coder.id}`, { archived: true }).catch(() => undefined)
  }
  await quiet(env)
  const d = join(mkdtempSync(join(tmpdir(), 'gp6a-')), 'proj'); mkdirSync(d)
  for (const a of [['init', '-q', '-b', 'main'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '-q', '--allow-empty', '-m', 'init']]) execFileSync('git', a, { cwd: d })
  await call(env, 'POST', '/api/claude-code/repos', { path: d })
  await fresh(page, env.throwaway)
  await expect(page.getByTestId('ntp-start-coding')).toBeVisible({ timeout: 15_000 })
  if (SHOTS) await shot(page, join(SHOTS, `inuse-newtab-project-${info.project.name}.png`))
  await box(page).fill('/c')
  await expect(page.getByTestId('newtab').getByRole('option').first()).toContainText('Start coding session')
})
