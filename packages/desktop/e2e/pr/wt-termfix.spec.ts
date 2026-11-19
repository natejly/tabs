import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'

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

test('an agent-started coding session takes owner text and adds no controls', async ({ page, env }) => {
  const repo = join(env.root, 'termfix-repo')
  mkdirSync(repo, { recursive: true })
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: repo })
  git('init', '-q')
  writeFileSync(join(repo, 'a.txt'), 'hi\n')
  git('add', '.')
  git('commit', '-q', '-m', 'init')
  const call = (method: string, path: string, body?: unknown) =>
    fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }).then(async (r) => {
      if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
      return r.json() as Promise<{ id: string }>
    })
  await call('POST', '/api/claude-code/repos', { path: repo })
  await call('POST', '/api/agents', { name: 'Term Bot' })
  await page.reload()
  await page.locator('.rail').waitFor()
  await openBot(page, 'Term Bot')
  const restore = script(env.fakeScript, {
    code: { match: 'start a coding session', tool: 'claude_code_start', input: { repo, prompt: 'Add a greeting file', title: 'Add greeting', worktree: 'none', confirm: 'yes' } },
  })
  try {
    await send(page, 'please start a coding session')
    await page.getByRole('button', { name: 'Show side panel' }).click()
    await page.getByRole('tab', { name: 'Coding' }).click()
    const row = page.locator('.pane-body').getByRole('button', { name: /Add greeting.*termfix-repo/ })
    await expect(row).toBeVisible({ timeout: 30_000 })
    await row.click()
    const panel = page.locator('.side-panel')
    await panel.getByRole('radio', { name: 'Summary' }).click() // Terminal is the default view
    const box = panel.getByRole('textbox', { name: 'Message this session' })
    await expect(panel.getByRole('heading', { name: 'Add greeting' })).toBeVisible()
    await expect(box).toBeEnabled()
    await expect(box).not.toBeFocused()
    // 'Stop' is the session header's own button since 1c3b1ac0, so it is not in this list
    for (const name of ['Steer', 'Interrupt', 'Resume', 'Queue merge']) {
      await expect(panel.getByRole('button', { name, exact: true })).toHaveCount(0)
    }
    await box.fill('hello from me')
    await box.press('Enter')
    await expect(panel.locator('.bubble.user', { hasText: 'hello from me' })).toBeVisible({ timeout: 10_000 })
    await expect(panel.getByText(/^Owner:/)).toHaveCount(0)
    await box.fill('pasted line')
    await box.press('Enter')
    await expect(panel.locator('.bubble.user', { hasText: 'pasted line' })).toBeVisible()
  } finally { restore() }
})
