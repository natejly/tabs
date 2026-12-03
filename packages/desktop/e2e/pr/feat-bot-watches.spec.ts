import { expect, test } from '../fixtures'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openStagePanel } from '../stage'

// A watch on a local fixture repo wakes the Bot with no waiting: a commit with a failing test lands, the Bot clones it into its own computer, fixes it on
// a branch, commits, tries to push to main (queued, not done) and writes a note. The owner then sees the watch, the waiting request and the digest.
const SHOTS = '/tmp/claude-1001/bot-computer'
let before = ''
test.beforeEach(async ({ env }) => { before = readFileSync(env.fakeScript, 'utf8') })
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })
const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-C', cwd, '-c', 'user.name=Owner', '-c', 'user.email=owner@example.com', ...a], { stdio: 'pipe' }).toString().trim()

test('watch on a fixture repo: failing test is fixed on a branch, push to main is queued, digest posts', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(240_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = (name: string) => page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? 'large' : 'small'}-${name}-${theme}.png` })
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const call = async (m: string, p: string, body?: unknown) => { const r = await fetch(env.url + p, { method: m, headers: auth, body: body === undefined ? undefined : JSON.stringify(body) }); if (!r.ok) throw new Error(`${m} ${p} ${r.status} ${await r.text()}`); return r.json() as Promise<any> }
  const repo = mkdtempSync(join(tmpdir(), 'bw-fixture-'))
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  writeFileSync(join(repo, 'value'), 'ok\n'); writeFileSync(join(repo, 'test.sh'), '[ "$(cat value)" = ok ] || { echo "FAIL: value is $(cat value)"; exit 1; }\necho PASS\n')
  git(repo, 'add', '.'); git(repo, 'commit', '-qm', 'Add value and test')

  const bot = (await call('GET', '/api/agents')).find((b: { name: string }) => b.name === 'Bot 07')
  await call('PATCH', `/api/agents/${bot.id}`, { model: 'openai:gpt-5.4-mini', plugins: [...new Set([...(bot.plugins ?? []), 'botcomputer', 'watches'])] })
  await call('PUT', `/api/botcomputer/${bot.id}/settings`, { autonomy: 'workspace' })
  const steps = [
    { tool: 'ws_clone', input: { source: repo, name: 'app' } },
    { tool: 'ws_run', input: { command: 'git switch -c bot/fix-value', cwd: 'repos/app' } },
    { tool: 'ws_run', input: { command: 'sh test.sh', cwd: 'repos/app' } },
    { tool: 'ws_run', input: { command: 'sed -i s/bad/ok/ value', cwd: 'repos/app' } },
    { tool: 'ws_run', input: { command: 'sh test.sh', cwd: 'repos/app' } },
    { tool: 'ws_run', input: { command: 'git commit -qam "Fix the failing value"', cwd: 'repos/app' } },
    { tool: 'ws_run', input: { command: 'git push origin main', cwd: 'repos/app' } },
    { tool: 'computer_note', input: { text: 'The new commit broke test.sh (value was bad). Fixed it on bot/fix-value and committed; the push to main waits for you.' } },
  ]
  writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(readFileSync(env.fakeScript, 'utf8')), 'bw-fix': { match: 'Watch: Fixture repo', steps, final: 'Done.' } }))

  await page.locator(`.rail-bot[data-id="${bot.id}"]`).click()
  const details = await openStagePanel(page, 'Details')
  const form = details.getByTestId('bot-watches')
  await form.getByRole('button', { name: 'Add a watch' }).click()
  await form.getByLabel('Name').fill('Fixture repo')
  await form.getByLabel('Repository folder or https URL').fill(repo)
  await form.getByLabel('Branch (all if empty)').fill('main')
  await form.getByRole('button', { name: 'Add watch' }).click()
  const row = form.locator('[data-testid^="watch-"]').filter({ hasText: 'Fixture repo' })
  await expect(row).toBeVisible()
  const id = (await call('GET', `/api/watches?agentId=${bot.id}`)).watches[0].id
  await call('POST', `/api/watches/${id}/check`) // baseline
  const tip = git(repo, 'rev-parse', 'HEAD')

  // the failing commit lands
  writeFileSync(join(repo, 'value'), 'bad\n'); git(repo, 'commit', '-qam', 'Change value')
  const mainTip = git(repo, 'rev-parse', 'HEAD')
  expect(mainTip).not.toBe(tip)
  await call('POST', `/api/watches/${id}/check`)

  await expect.poll(async () => (await call('GET', `/api/botcomputer/${bot.id}`)).actions.length, { timeout: 90_000, message: 'the Bot woke on its own and queued the push' }).toBe(1)
  const info = await call('GET', `/api/botcomputer/${bot.id}`)
  expect(info.actions[0].status).toBe('pending')
  expect(info.actions[0].command).toBe('git push origin main')
  expect(info.log.some((r: { kind: string }) => r.kind === 'note')).toBe(true)
  expect(git(repo, 'rev-parse', 'HEAD'), 'main in the fixture is untouched').toBe(mainTip)
  const clone = join(info.status.home, 'repos', 'app')
  expect(git(clone, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('bot/fix-value')
  expect(git(clone, 'log', '-1', '--format=%s')).toBe('Fix the failing value')
  expect(git(clone, 'log', '-1', '--format=%ae')).toContain('@bots.invalid')
  expect(execFileSync('sh', ['test.sh'], { cwd: clone }).toString()).toContain('PASS')

  // no desktop app was needed for any of that (the server did it); the app now shows the result
  await expect(row).toContainText('changed', { timeout: 20_000 })
  await details.getByTestId('bot-computer').getByTestId('bot-waiting').scrollIntoViewIfNeeded()
  await expect(details.getByTestId('bot-waiting').getByText('Run: git push origin main')).toBeVisible()
  await shot('watches')
  const post = await call('POST', `/api/botcomputer/${bot.id}/digest`)
  expect(post.posted).toBe(true)
  if (vp.width > 1000) { // the chat sits behind the Details pane on a small window
    await expect(page.getByText('While you were away', { exact: true }).first()).toBeVisible()
    await expect(page.getByText(/Needs you/).first()).toBeVisible()
    await shot('digest')
  }

  // a watch must not be faster than its floor
  const bad = await fetch(`${env.url}/api/watches/${id}`, { method: 'PATCH', headers: auth, body: JSON.stringify({ everyMinutes: 0.2 }) })
  expect(bad.status).toBe(400)
  await call('DELETE', `/api/watches/${id}`)
  rmSync(repo, { recursive: true, force: true })
})
