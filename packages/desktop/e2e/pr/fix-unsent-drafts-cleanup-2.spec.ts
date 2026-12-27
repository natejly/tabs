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
const newSession = async (env: Env, prompt = 'hi there') => {
  const repo = join(mkdtempSync(join(tmpdir(), 'dr-')), 'dr-repo'); mkdirSync(repo)
  for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', a, { cwd: repo })
  const { repoId } = await call(env, 'POST', '/api/claude-code/repos', { path: repo })
  return (await call(env, 'POST', '/api/claude-code/sessions', { repoId, engine: 'claude-code', botId: env.throwaway, workspace: 'current', prompt })).id as string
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

const seed = async (page: Page, entries: Record<string, [string, number]>) => {
  await page.addInitScript((all) => {
    if (sessionStorage.getItem('seeded')) return // a reload must not put them back
    sessionStorage.setItem('seeded', '1')
    localStorage.setItem('boathouse.drafts', JSON.stringify(Object.fromEntries(Object.entries(all).map(([k, v]) => [k, v[0]]))))
    localStorage.setItem('boathouse.drafts.at', JSON.stringify(Object.fromEntries(Object.entries(all).map(([k, v]) => [k, Date.now() - v[1] * 86_400_000]))))
  }, entries)
  await page.reload()
  await page.locator('.rail').waitFor()
}
const stash = (page: Page) => page.evaluate(() => localStorage.getItem('boathouse.stash') ?? '')

test('week-old drafts are deleted, not stashed, with an Undo; Clear all empties the list', async ({ page, env }) => {
  test.setTimeout(150_000)
  const old = await newSession(env, 'old job'), fresh = await newSession(env, 'fresh job')
  await seed(page, { 'b-gone': ['orphan words', 30], [`code:${old}`]: ['forgotten words from last month', 30], [env.throwaway]: ['ask about the release notes', 2], [`code:${fresh}`]: ['also check the flaky test', 1] })
  await openBotChat(page, 'Throwaway')
  await openSessions(page)
  const list = page.getByTestId('sessions-drafts')
  const undo = page.locator('[data-sileo-button]', { hasText: 'Undo' })
  await expect(list).toContainText('also check the flaky test')
  await expect(undo).toBeVisible()
  await expect(list).not.toContainText('forgotten words')
  expect(await drafts(page)).not.toContain('forgotten words')
  expect(await drafts(page)).not.toContain('orphan words')
  expect(await stash(page)).toBe('')
  await page.screenshot({ path: test.info().outputPath('expired.png') })
  await undo.click()
  await expect(list).toContainText('forgotten words from last month')

  await expect(shownChat(page).box).toHaveValue('ask about the release notes')
  await list.getByTestId('drafts-clear').click()
  await expect(list).toHaveCount(0)
  await expect(shownChat(page).box).toHaveValue('') // the open box lets go of them too
  expect(JSON.parse(await drafts(page))).toEqual({ 'b-gone': 'orphan words' }) // never listed, so not cleared (Undo had brought it back)
  await page.locator('[data-sileo-button]', { hasText: 'Undo' }).last().click()
  await expect(shownChat(page).box).toHaveValue('ask about the release notes')
  await expect(list).toContainText('forgotten words from last month')
  await expect(list).toContainText('also check the flaky test')
  await page.screenshot({ path: test.info().outputPath('restored.png') })
})

test('an old draft in an open message box stays when the list shows', async ({ page, env }) => {
  await seed(page, { 'b-gone': ['orphan words', 30], [env.throwaway]: ['still writing this', 30] })
  await openBotChat(page, 'Throwaway')
  await expect(shownChat(page).box).toHaveValue('still writing this')
  await openSessions(page)
  await expect.poll(() => drafts(page)).not.toContain('orphan words') // the list did expire what was stale
  await expect(page.getByTestId('sessions-drafts')).toContainText('still writing this')
  await expect(shownChat(page).box).toHaveValue('still writing this')
})

test('deleting a session or a Bot deletes its draft', async ({ page, env }) => {
  test.setTimeout(150_000)
  const id = await newSession(env, 'doomed job')
  await call(env, 'POST', `/api/claude-code/sessions/${id}/stop`, {})
  const bot = (await call(env, 'POST', '/api/agents', { name: 'Doomed' })).id as string
  await seed(page, { [`code:${id}`]: ['words for a doomed session', 1], [bot]: ['words for a doomed Bot', 1] })
  await openBotChat(page, 'Throwaway')
  await openSessions(page)
  const list = page.getByTestId('sessions-drafts')
  await expect(list).toContainText('words for a doomed session')
  await expect(list).toContainText('words for a doomed Bot')
  // Dispatched: in a small window the chat column lies over the list.
  await page.locator(`.ss-row[data-session="${id}"]`).dispatchEvent('contextmenu')
  await page.getByRole('menuitem', { name: 'Delete', exact: true }).click()
  await page.getByTestId('ss-delete-confirm').click()
  await expect.poll(() => drafts(page)).not.toContain('doomed session')

  await page.locator('.rail').getByRole('button', { name: /Doomed/ }).first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Delete…' }).click()
  await page.getByRole('button', { name: 'Delete Bot' }).click()
  await expect.poll(() => drafts(page)).not.toContain('doomed Bot')
  expect(await stash(page)).toBe('')
})
