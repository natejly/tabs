import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '../fixtures'
import { openSessionTab, showChat } from '../stage'

/** While a turn runs, ⌘/Ctrl+Enter holds the message for later; a second one on the empty box sends it now. */
const sendNow = async (msg: import('@playwright/test').Locator) => {
  await msg.press('ControlOrMeta+Enter')
  if (await msg.page().getByTestId('ct-send-now').first().waitFor({ timeout: 3000 }).then(() => true, () => false)) await msg.press('ControlOrMeta+Enter')
}

// A Claude Code session (real server, fake SDK) calls its own rename_session tool over MCP, as the engine would. The tab title, the header and the session list follow live;
// then the owner renames it by hand and the agent's next rename is refused (the owner's name stands for 24 hours).
const mkRepo = (name: string) => { const d = join(mkdtempSync(join(tmpdir(), 'cc-rn-')), name); mkdirSync(d); for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', a, { cwd: d }); return d }
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}

test('the coding agent renames its own session: tab title follows live; an owner rename is kept', async ({ page, env }) => {
  test.setTimeout(240_000)
  const repo = mkRepo('rn-repo')
  const started = await call(env, 'POST', '/api/claude-code/sessions', { path: repo, engine: 'claude-code', prompt: 'Do a thing', workspace: 'current' })
  const id = started.id as string
  await showChat(page)
  await openSessionTab(page, id)
  const tab = page.getByTestId('code-session')
  await expect(tab).toBeVisible({ timeout: 20_000 })
  await expect(tab.locator('.ct-scroll')).toContainText('Fake session: nothing ran.')
  const msg = tab.getByLabel('Message to the session')
  const events = async (): Promise<string> => JSON.stringify(await call(env, 'GET', `/api/claude-code/sessions/${id}/events`))

  await msg.fill('rename Add greeting helper')
  await sendNow(msg)
  await expect.poll(events, { timeout: 60_000 }).toContain('Renamed this session to')
  await expect(tab.getByTestId('ct-title')).toHaveText('Add greeting helper', { timeout: 8_000 }) // live, not the 10 s poll
  await expect(page.locator('.tr-tabs')).toContainText('Add greeting helper')
  expect((await call(env, 'GET', `/api/claude-code/sessions/${id}`)).title).toBe('Add greeting helper')
  expect((await call(env, 'GET', '/api/claude-code/sessions')).find((s: any) => s.id === id).title).toBe('Add greeting helper')

  // The owner renames it by hand (click the title).
  await tab.getByTestId('ct-title').click()
  const input = tab.getByTestId('ct-rename-input')
  await input.fill('Owner picked this')
  await input.press('Enter')
  await expect(tab.getByTestId('ct-title')).toHaveText('Owner picked this')

  await msg.fill('rename Agent wants this')
  await sendNow(msg)
  await expect.poll(events, { timeout: 60_000 }).toContain('less than 24 hours ago')
  expect((await call(env, 'GET', `/api/claude-code/sessions/${id}`)).title).toBe('Owner picked this')
  await expect(tab.getByTestId('ct-title')).toHaveText('Owner picked this')
})
