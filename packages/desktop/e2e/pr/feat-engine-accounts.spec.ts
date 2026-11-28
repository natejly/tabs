import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { CODEX_HOME_LOG, expect, test } from '../fixtures'
import { openCodingAgents, openSettingsPage } from '../settingsNav'

// Engine accounts against the scripted fakes: fakecodex logs the CODEX_HOME it was given (FAKE_CODEX_HOME_LOG), the fake Claude SDK says the CLAUDE_CONFIG_DIR it was given. No real CLI, login or account is touched.
const OUT = process.env.ACCOUNTS_SHOTS ?? join(import.meta.dirname, '..', '..', 'test-results', 'screenshots', 'engine-accounts')
const CODEX_LOG = CODEX_HOME_LOG // set in fixtures.ts: the worker's server may already be running from an earlier spec
let repo = ''
test.beforeAll(() => {
  mkdirSync(OUT, { recursive: true })
  repo = mkdtempSync(join(tmpdir(), 'accounts-e2e-repo-'))
  for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', ['-C', repo, ...a])
})
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
const shot = async (page: Page, name: string, theme: string) => { await page.screenshot({ path: join(OUT, `${name}-${theme}.png`) }) }

test('Engine accounts: add, sign in, rename and remove in Settings > Models; a Bot starts a Codex and a Claude session under a named account; the CLI got that account folder; resume keeps it', async ({ page, env, theme }, info) => {
  test.skip(!['large-dark', 'small-light'].includes(info.project.name), 'large-dark and small-light only')
  test.setTimeout(240_000)
  const bot = env.throwaway
  const dataRoot = join(env.root, 'data')
  await call(env, 'POST', '/api/claude-code/repos', { path: repo, label: 'acct-repo' })
  await call(env, 'PATCH', `/api/agents/${bot}`, { autoMode: false })

  await openSettingsPage(page, 'models')

  await openCodingAgents(page)
  const card = page.locator('[data-setting="models.engine-accounts"]')
  await card.scrollIntoViewIfNeeded()
  await expect(card.getByRole('group', { name: 'Codex accounts' })).toBeVisible({ timeout: 30_000 })
  await expect(card.getByRole('group', { name: 'Cursor accounts' })).toBeVisible()
  const codex = card.getByRole('group', { name: 'Codex accounts' })
  await expect(codex.getByRole('listitem', { name: 'Codex account Default' }).getByText(/Signed in/)).toBeVisible({ timeout: 30_000 }) // the CLI's own sign-in, untouched
  await expect(codex.getByRole('listitem', { name: 'Codex account Default' }).getByRole('button', { name: /Remove|Rename|Sign in/ })).toHaveCount(0)

  // Add a Codex account: it starts signed out, the owner signs in through the vendor's device code.
  await codex.getByRole('textbox', { name: 'New Codex account name' }).fill('Work')
  await codex.getByRole('button', { name: 'Add account' }).click()
  const work = codex.getByRole('listitem', { name: 'Codex account Work' })
  await expect(work.getByText('Not signed in')).toBeVisible({ timeout: 30_000 })
  await work.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(work.getByText('FAKE-1234')).toBeVisible({ timeout: 45_000 })
  await expect(work.getByRole('link', { name: 'auth.openai.com' })).toBeVisible()
  await shot(page, 'codex-signin', theme)
  await expect(work.getByText(/Signed in/)).toBeVisible({ timeout: 30_000 })
  await shot(page, 'codex-signed-in', theme)

  // Claude accounts: add, rename (the sealed test server has no claude, so it says so), keep one.
  const claude = card.getByRole('group', { name: 'Claude Code accounts' })
  await claude.getByRole('textbox', { name: 'New Claude Code account name' }).fill('Temp')
  await claude.getByRole('button', { name: 'Add account' }).click()
  const temp = claude.getByRole('listitem', { name: 'Claude Code account Temp' })
  await expect(temp).toBeVisible()
  await expect(temp.getByText('Not installed', { exact: true })).toBeVisible({ timeout: 30_000 })
  await temp.getByRole('button', { name: 'Rename' }).click()
  await temp.getByRole('textbox', { name: 'Account name' }).fill('Home')
  await temp.getByRole('button', { name: 'Save' }).click()
  const home = claude.getByRole('listitem', { name: 'Claude Code account Home' })
  await expect(home).toBeVisible()
  // A duplicate and a reserved name are refused in words.
  await claude.getByRole('textbox', { name: 'New Claude Code account name' }).fill('home')
  await claude.getByRole('button', { name: 'Add account' }).click()
  await expect(claude.locator('p.error-text')).toContainText('already a Claude Code account')
  await claude.getByRole('textbox', { name: 'New Claude Code account name' }).fill('Default')
  await claude.getByRole('button', { name: 'Add account' }).click()
  await expect(claude.locator('p.error-text')).toContainText('reserved')
  // Remove asks first and deletes the folder.
  await claude.getByRole('textbox', { name: 'New Claude Code account name' }).fill('Scratch')
  await claude.getByRole('button', { name: 'Add account' }).click()
  const scratch = claude.getByRole('listitem', { name: 'Claude Code account Scratch' })
  await expect(scratch).toBeVisible()
  const profiles = async (): Promise<Record<string, { id: string; name: string }[]>> => call(env, 'GET', '/api/claude-code/profiles')
  const scratchId = (await profiles())['claude-code']!.find((p) => p.name === 'Scratch')!.id
  const scratchDir = join(dataRoot, 'engine-profiles', 'claude-code', scratchId)
  expect(existsSync(scratchDir)).toBe(true)
  await scratch.getByRole('button', { name: 'Remove' }).click()
  const dlg = page.getByRole('alertdialog')
  await expect(dlg).toContainText('deletes its folder')
  await shot(page, 'remove-confirm', theme)
  await dlg.getByRole('button', { name: 'Remove', exact: true }).click()
  await expect(scratch).toHaveCount(0)
  expect(existsSync(scratchDir)).toBe(false)
  await claude.scrollIntoViewIfNeeded()
  await shot(page, 'settings-models-accounts', theme)

  // The Bot starts sessions under accounts named in words.
  const list = await profiles()
  const workId = list.codex!.find((p) => p.name === 'Work')!.id
  const homeId = list['claude-code']!.find((p) => p.name === 'Home')!.id
  const script = JSON.parse(readFileSync(env.fakeScript, 'utf8'))
  const { writeFileSync } = await import('node:fs')
  writeFileSync(env.fakeScript, JSON.stringify({
    ...script,
    cx: { match: 'acct-run-codex', tool: 'code', input: { action: 'start', repo, prompt: 'hello there from the account test', title: 'Acct codex', worktree: 'none', engine: 'codex', profile: 'work' } },
    cc: { match: 'acct-run-claude', tool: 'code', input: { action: 'start', repo, prompt: 'hello there from the account test', title: 'Acct claude', worktree: 'none', engine: 'my home claude' } },
  }))
  await page.locator(`.rail-bot[data-id="${bot}"]`).click()
  const sessions = async (): Promise<any[]> => call(env, 'GET', '/api/claude-code/sessions')
  const send = (text: string) => call(env, 'POST', '/api/sendPrompt', { agentId: bot, text, messageId: crypto.randomUUID() })
  /** If the Bot's mode raises a start card, it names the account (the card's text is unit-tested too); either way the session must then exist. */
  const approveStart = async (title: string, summary: RegExp) => {
    for (let i = 0; i < 90 && !(await sessions()).some((x) => x.title === title); i++) {
      const b = page.getByRole('button', { name: 'Approve', exact: true }).first()
      if (await b.isVisible().catch(() => false)) {
        await expect(page.getByText(summary).first()).toBeVisible()
        await shot(page, `start-card-${title.split(' ')[1]}`, theme)
        await b.click().catch(() => undefined)
      }
      await page.waitForTimeout(500)
    }
    expect((await sessions()).some((x) => x.title === title)).toBe(true)
  }
  // The log is shared by every spec of the worker and other servers (a status probe under the default home, a session an earlier spec left running) append to it too:
  // read only what was written from here on, and look for the account's home among those lines instead of taking the last one.
  const logged = () => (existsSync(CODEX_LOG) ? readFileSync(CODEX_LOG, 'utf8') : '')
  const logFrom = logged().length
  await send('acct-run-codex')
  await approveStart('Acct codex', /on the Work account/)
  const cx = async () => (await sessions()).find((s) => s.title === 'Acct codex')
  await expect.poll(async () => (await cx())?.profile, { timeout: 60_000 }).toEqual({ id: workId, name: 'Work' })
  const expectCodexHome = join(dataRoot, 'engine-profiles', 'codex', workId)
  await expect.poll(() => logged().slice(logFrom), { timeout: 60_000 }).toContain(JSON.stringify(expectCodexHome)) // the session's server ran under the account's CODEX_HOME, not the default
  await call(env, 'POST', `/api/claude-code/sessions/${(await cx()).id}/stop`)

  await send('acct-run-claude')
  await approveStart('Acct claude', /on the Home account/)
  const cc = async () => (await sessions()).find((s) => s.title === 'Acct claude')
  await expect.poll(async () => (await cc())?.profile, { timeout: 60_000 }).toEqual({ id: homeId, name: 'Home' })
  const dir = join(dataRoot, 'engine-profiles', 'claude-code', homeId)
  const said = async (): Promise<number> => (await call(env, 'GET', `/api/claude-code/sessions/${(await cc()).id}/events`)).filter((e: any) => e.kind === 'text' && String(e.text).includes(`Config dir: ${dir}`)).length
  await expect.poll(said, { timeout: 60_000 }).toBe(1)
  await call(env, 'POST', `/api/claude-code/sessions/${(await cc()).id}/stop`)
  await expect.poll(async () => (await cc())?.live, { timeout: 15_000 }).toBe(false)
  await call(env, 'POST', `/api/claude-code/sessions/${(await cc()).id}/resume`, {})
  await expect.poll(said, { timeout: 60_000 }).toBe(2) // resume: the same account folder
  await shot(page, 'session-card', theme)
  await call(env, 'POST', `/api/claude-code/sessions/${(await cc()).id}/stop`).catch(() => undefined)

  // A phone cannot add, remove or sign in; the folders are 0700.
  for (const f of [dir, join(dataRoot, 'engine-profiles'), expectCodexHome]) expect(execFileSync('stat', ['-f', '%Lp', f], { encoding: 'utf8' }).trim()).toBe('700')
  expect(env.errors.filter((e) => /accounts|profile/i.test(e))).toEqual([])
})
