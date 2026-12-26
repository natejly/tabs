import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, openBotChat, shownChat, test } from '../fixtures'
import { openSessions, openSessionTab } from '../stage'

// "Unsent drafts" in the Sessions panel kept words that had been sent, and every draft ever left, with no way to clear them together.
type Env = { url: string; token: string; throwaway: string }
const call = async (env: Env, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
const newSession = async (env: Env) => {
  const repo = join(mkdtempSync(join(tmpdir(), 'dr-')), 'dr-repo'); mkdirSync(repo)
  for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', a, { cwd: repo })
  const { repoId } = await call(env, 'POST', '/api/claude-code/repos', { path: repo })
  return (await call(env, 'POST', '/api/claude-code/sessions', { repoId, engine: 'claude-code', botId: env.throwaway, workspace: 'current', prompt: 'hi there' })).id as string
}
const drafts = (page: Page) => page.evaluate(() => localStorage.getItem('boathouse.drafts') ?? '')

for (const reopen of [false, true]) {
  test(`words sent with a file are no draft, even with the tab ${reopen ? 'closed and reopened' : 'closed'} mid-send`, async ({ page, env }) => {
    test.setTimeout(120_000)
    const id = await newSession(env)
    await openBotChat(page, 'Throwaway')
    await openSessionTab(page, id)
    const tab = page.getByTestId('code-session')
    const msg = tab.getByLabel('Message to the session')
    await expect(msg).toBeEnabled({ timeout: 30_000 })
    await tab.getByTestId('ct-file-input').setInputFiles({ name: 'n.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') })
    await expect(tab.getByTestId('ct-attach')).toHaveCount(1)
    let release = () => {}
    const held = new Promise<void>((r) => { release = r })
    await page.route('**/api/claude-code/sessions/*/send', async (route) => { await held; await route.continue() })
    await msg.fill('words that get sent'); await msg.press('Enter')
    await page.keyboard.press('ControlOrMeta+w')
    await expect(tab).toHaveCount(0)
    if (reopen) { await openSessionTab(page, id); await expect(msg).toHaveValue('words that get sent') } // still on its way
    const done = page.waitForResponse('**/api/claude-code/sessions/*/send')
    release(); await done
    await expect.poll(() => drafts(page)).not.toContain('words that get sent')
    if (reopen) await expect(msg).toHaveValue('')
  })
}

test('old drafts move to the stash, and Clear all empties the list with an Undo', async ({ page, env }) => {
  test.setTimeout(120_000)
  const id = await newSession(env)
  await page.addInitScript(([bot, sid]) => {
    if (sessionStorage.getItem('seeded')) return // a reload must not put them back
    sessionStorage.setItem('seeded', '1')
    const ago = (days: number) => Date.now() - days * 86_400_000
    localStorage.setItem('boathouse.drafts', JSON.stringify({ 'b-old': 'forgotten words from last month', [bot!]: 'ask about the release notes', [`code:${sid}`]: 'also check the flaky test' }))
    localStorage.setItem('boathouse.drafts.at', JSON.stringify({ 'b-old': ago(30), [bot!]: ago(2), [`code:${sid}`]: ago(1) }))
  }, [env.throwaway, id])
  await page.reload()
  await page.locator('.rail').waitFor()
  await openBotChat(page, 'Throwaway')
  await openSessions(page)
  const list = page.getByTestId('sessions-drafts')
  await expect(list).toContainText('ask about the release notes')
  await expect(list).toContainText('also check the flaky test')
  expect(await drafts(page)).not.toContain('forgotten words')
  expect(await page.evaluate(() => localStorage.getItem('boathouse.stash'))).toContain('forgotten words from last month')
  await page.screenshot({ path: test.info().outputPath('list.png') })

  await expect(shownChat(page).box).toHaveValue('ask about the release notes')
  await list.getByTestId('drafts-clear').click()
  await expect(list).toHaveCount(0)
  await expect(shownChat(page).box).toHaveValue('') // the open box lets go of them too
  expect(await drafts(page)).toBe('{}')
  await page.locator('[data-sileo-button]', { hasText: 'Undo' }).click()
  await expect(shownChat(page).box).toHaveValue('ask about the release notes')
  await expect(list).toContainText('ask about the release notes')
  await expect(list).toContainText('also check the flaky test')
  await page.screenshot({ path: test.info().outputPath('restored.png') })
  await list.getByTestId('drafts-clear').click() // again, to look at the cleared state (the toast goes on its own: not raced with Undo)
  await expect(list).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath('cleared.png') })
})
