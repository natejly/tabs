import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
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

test('coding session: summary bubbles, terminal view, close and escape leave it running', async ({ page, env }) => {
  const repo = join(env.root, 'codeterm-repo')
  mkdirSync(repo, { recursive: true })
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: repo })
  git('init', '-q')
  writeFileSync(join(repo, 'a.txt'), 'hi\n')
  git('add', '.')
  git('commit', '-q', '-m', 'init')
  const call = (method: string, path: string, body?: unknown) =>
    fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }).then(async (r) => {
      if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
      return r.json() as Promise<{ id: string; live?: boolean; sessions?: { id: string; title: string; live: boolean }[] } | { id: string; title: string; live: boolean }[]>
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
    const row = page.locator('.pane-body').getByRole('button', { name: /Add greeting/ })
    await expect(row).toBeVisible({ timeout: 30_000 })
    await row.click()
    const panel = page.locator('.side-panel')
    const term = panel.getByRole('log', { name: 'Session terminal' })
    await panel.getByRole('radio', { name: 'Terminal' }).click() // Summary is the default view
    await expect(term).toBeVisible()
    const shots = join(homedir(), 'Desktop/personal-agent/qa-shots/final')
    mkdirSync(shots, { recursive: true })
    await panel.screenshot({ path: join(shots, `${test.info().project.name}-session-terminal.png`) })
    await panel.getByRole('radio', { name: 'Summary' }).click()
    await expect(panel.locator('.bub-agent', { hasText: 'Fake session: nothing ran.' })).toBeVisible()
    await panel.screenshot({ path: join(shots, `${test.info().project.name}-session-summary.png`) })
    await expect(panel.locator('.bub-user')).toHaveCount(0)
    const box = panel.getByRole('textbox', { name: 'Message this session' })
    await box.fill('hello from me')
    await box.press('Enter')
    const mine = panel.locator('.bubble.user', { hasText: 'hello from me' })
    await expect(mine).toBeVisible({ timeout: 10_000 })
    await expect(panel.getByText(/^Owner:/)).toHaveCount(0)
    const mineBox = await mine.boundingBox()
    const agentBox = await panel.locator('.bub-agent .assistant').boundingBox()
    expect(mineBox && agentBox && mineBox.x > agentBox.x).toBe(true)

    await panel.getByRole('radio', { name: 'Terminal' }).click()
    await expect(panel.getByRole('log', { name: 'Session terminal' })).toBeVisible()
    await expect(panel.getByRole('textbox', { name: 'Message this session' })).toHaveCount(0)
    await expect(panel.getByRole('button', { name: 'Stop', exact: true })).toBeVisible() // a live session can be stopped from its header
    for (const name of ['Steer', 'Interrupt', 'Resume', 'Queue merge']) {
      await expect(panel.getByRole('button', { name, exact: true })).toHaveCount(0)
    }

    await panel.getByRole('button', { name: 'Close', exact: true }).click()
    await expect(page.locator('.side-panel')).toHaveCount(0)
    await expect(row).toBeVisible()
    const listed = await call('GET', '/api/claude-code/sessions') as { id: string; title: string; live: boolean }[]
    const session = listed.find((s) => s.title === 'Add greeting')
    expect(session?.live).toBe(true)

    await row.click()
    await expect(panel.getByRole('log', { name: 'Session terminal' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator('.side-panel')).toHaveCount(0)
    await expect(row).toBeVisible()
    const again = await call('GET', `/api/claude-code/sessions/${session!.id}`) as { live?: boolean }
    expect(again.live).toBe(true)
  } finally { restore() }
})

test('settings: no Coding session view row (Terminal is always the default)', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('switch', { name: 'Dev mode' }).click()
  await expect(page.getByRole('combobox', { name: 'Coding session view' })).toHaveCount(0)
})
