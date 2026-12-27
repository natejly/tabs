import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { deleteBotsItCreates, expect, openBotChat, test } from '../fixtures'
import { shotPath } from '../shot'

const Database = createRequire(join(import.meta.dirname, '../../../server/package.json'))('better-sqlite3')

// Routines that start on a calendar event or on GitHub activity, made in the Add routine dialog. `gh` is a script of our own, ahead of any real one, and the Google account is a row with no usable token: nothing leaves this computer.
const BIN = mkdtempSync(join(tmpdir(), 'evt-gh-'))
const LOG = join(BIN, 'gh.log'), SIGNED_OUT = join(BIN, 'signed-out')
writeFileSync(join(BIN, 'gh'), `#!/bin/sh
echo "$*" >> "${LOG}"
if [ -f "${SIGNED_OUT}" ]; then echo "To get started with GitHub CLI, please run:  gh auth login" >&2; exit 4; fi
case "$1 $2" in
  "api user/repos"*) printf 'me/app\\nme/site\\n' ;;
  *) echo '[]' ;;
esac
`)
chmodSync(join(BIN, 'gh'), 0o755)
process.env.PATH = `${BIN}${delimiter}${process.env.PATH}`
process.env.GOOGLE_CLIENT_ID = 'e2e'
process.env.GOOGLE_CLIENT_SECRET = 'e2e'
// A size no other spec asks for: the server is this file's own, so the PATH above is the one it runs with.
test.use({ size: { width: 1180, height: 820 }, keys: false })
deleteBotsItCreates()
test.afterAll(() => rmSync(BIN, { recursive: true, force: true }))

const api = (env: { url: string; token: string }) => async (method: string, path: string, body?: unknown): Promise<any> => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  expect(r.ok, `${method} ${path} ${r.status}`).toBe(true)
  return r.json()
}
const pick = async (page: Page, field: Locator, option: string | RegExp) => { await field.click(); await page.getByRole('option', { name: option, exact: typeof option === 'string' }).click() }
/** A Bot with these apps on, its chat open, and the Add routine dialog filled in up to "When". */
async function start(page: Page, env: { url: string; token: string }, name: string, plugins: string[]) {
  const call = api(env)
  const bot = await call('POST', '/api/agents', { name })
  await call('PATCH', `/api/agents/${bot.id}`, { plugins: ['core', ...plugins] })
  await page.reload(); await page.locator('.rail').waitFor()
  await openBotChat(page, name)
  const pane = page.getByRole('region', { name: 'Details' })
  if (!(await pane.isVisible())) await page.keyboard.press('ControlOrMeta+Shift+i')
  await pane.getByRole('button', { name: 'Add routine' }).click()
  const dlg = page.getByRole('dialog', { name: 'Add routine' })
  await dlg.getByLabel('Name', { exact: true }).fill('Event routine')
  await dlg.getByLabel('What should the Bot do?').fill('Look into it and tell me what matters.')
  return { call, bot, dlg, pane, routine: async () => (await call('GET', `/api/routines?agentId=${bot.id}`))[0] }
}

test('GitHub: pick a repository and a branch, Save says what is missing, and the server starts reading it', async ({ page, env }) => {
  test.setTimeout(150_000)
  const { dlg, pane, routine } = await start(page, env, 'Evt GitHub', ['watches'])
  await pick(page, dlg.getByLabel('When', { exact: true }), 'GitHub CI run (Watches)')
  await expect(dlg.getByLabel('When it')).toContainText('Fails')
  await dlg.getByLabel('When it').click()
  await expect(page.getByRole('option')).toHaveText(['Fails', 'Fails, or passes again after failing']) // it always needs one: no "Anything"
  await page.keyboard.press('Escape')
  await expect(dlg.getByText('Pick a repository to save.')).toBeVisible()
  await expect(dlg.getByRole('button', { name: 'Save' })).toBeDisabled()

  const repo = dlg.getByRole('combobox', { name: 'Repository' })
  await repo.click(); await repo.fill('site')
  await expect(page.getByRole('option')).toHaveText(['me/site'])
  await page.keyboard.press('Enter')
  await expect(repo).toHaveValue('me/site')
  await dlg.getByLabel('Branch (all if empty)').fill('main')
  await page.screenshot({ path: shotPath('routine-event-triggers', 'github.png') })
  await dlg.getByRole('button', { name: 'Save' }).click()
  await expect(dlg).toHaveCount(0)
  expect((await routine()).trigger).toEqual({ kind: 'plugin', pluginId: 'watches', event: 'github.ci', key: 'failed@me/site:main' })
  await expect(pane.getByText('CI fails in me/site (main)')).toBeVisible()
  await page.screenshot({ path: shotPath('routine-event-triggers', 'github-saved.png') })
  await expect.poll(() => (existsSync(LOG) ? readFileSync(LOG, 'utf8') : ''), { timeout: 90_000, message: 'the job reads the repository' }).toMatch(/api repos\/me\/site\/actions\/runs\?\S*&branch=main /)
  expect((await routine()).needs).toBeUndefined()
})

test('GitHub: a repository that is not in the list is typed; signed out says so and still lets you', async ({ page, env }) => {
  const { dlg, routine } = await start(page, env, 'Evt Other', ['watches'])
  const when = dlg.getByLabel('When', { exact: true })
  await pick(page, when, 'New GitHub issue (Watches)')
  await pick(page, dlg.getByRole('combobox', { name: 'Repository' }), 'Another repository…')
  await dlg.getByLabel('Owner and name').fill('someone')
  await expect(dlg.getByText('Pick a repository to save.')).toBeVisible()
  await dlg.getByLabel('Owner and name').fill('someone/project')
  await dlg.getByRole('button', { name: 'Save' }).click()
  await expect(dlg).toHaveCount(0)
  expect((await routine()).trigger.key).toBe('@someone/project')

  writeFileSync(SIGNED_OUT, '')
  try {
    const again = await start(page, env, 'Evt Signed out', []) // and Watches is off for this Bot
    await pick(page, again.dlg.getByLabel('When', { exact: true }), 'GitHub pull request (Watches)')
    await expect(again.dlg.getByText('Watches is off for this Bot, so this will not run until you turn it on.')).toBeVisible()
    await expect(again.dlg.getByText(/GitHub is not signed in on this computer/)).toBeVisible({ timeout: 15_000 })
    await page.screenshot({ path: shotPath('routine-event-triggers', 'github-signed-out.png') })
    await again.dlg.getByRole('button', { name: 'Turn on' }).click()
    await expect(again.dlg.getByText(/Watches is off for this Bot/)).toHaveCount(0)
    await again.dlg.getByLabel('Repository').fill('me/app') // no list to pick from: it is typed, and the routine waits for the sign-in
    await again.dlg.getByRole('button', { name: 'Save' }).click()
    await expect(again.dlg).toHaveCount(0)
    expect(await again.routine()).toMatchObject({ trigger: { key: 'opened@me/app' }, triggerText: 'Pull request opened in me/app' })
  } finally { rmSync(SIGNED_OUT) }
})

test('calendar: not connected is said; with an account, minutes and account are picked', async ({ page, env }) => {
  const { dlg } = await start(page, env, 'Evt Calendar', ['google'])
  await pick(page, dlg.getByLabel('When', { exact: true }), 'Calendar event starting (Google Workspace)')
  await expect(dlg.getByText('Google Workspace is not connected, so this will not run yet. Connect it on the Apps page.')).toBeVisible()
  await expect(dlg.getByLabel('How long before')).toContainText('15 minutes before')
  await page.screenshot({ path: shotPath('routine-event-triggers', 'calendar-not-connected.png') })
  await dlg.getByRole('button', { name: 'Cancel' }).click()

  const db = new Database(join(env.root, 'data', 'server.db'))
  db.prepare('INSERT OR REPLACE INTO google_account(id, agent_id, data) VALUES(?, NULL, ?)').run('acct1', JSON.stringify({ id: 'acct1', email: 'sam@example.com', color: 'blue', refresh: 'x', connectedAt: Date.now(), perms: { gmail: 'read', calendar: 'read', tasks: 'read', drive: 'read' } }))
  db.close()
  const two = await start(page, env, 'Evt Calendar 2', ['google'])
  await pick(page, two.dlg.getByLabel('When', { exact: true }), 'Calendar event starting (Google Workspace)')
  await expect(two.dlg.getByText(/is not connected/)).toHaveCount(0)
  await pick(page, two.dlg.getByLabel('How long before'), '30 minutes before')
  await two.dlg.getByLabel('Account').selectOption({ label: 'sam@example.com' })
  await page.screenshot({ path: shotPath('routine-event-triggers', 'calendar.png') })
  await two.dlg.getByRole('button', { name: 'Save' }).click()
  await expect(two.dlg).toHaveCount(0)
  expect((await two.routine()).trigger).toEqual({ kind: 'plugin', pluginId: 'google', event: 'calendar.starts_soon', key: '30@acct1' })
  await expect(two.pane.getByText('30 minutes before a calendar event (sam@example.com)')).toBeVisible()
})
