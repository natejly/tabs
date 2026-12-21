import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '../fixtures'
import { openSessionTab } from '../stage'

// GP-1: the Go > Coding Actions items follow the front page (enabled only with a coding session tab current). Real server, fake SDK, a temp git repo.
const mkRepo = (name: string) => {
  const d = join(mkdtempSync(join(tmpdir(), 'gp1-')), name); mkdirSync(join(d, 'src'), { recursive: true })
  for (const a of [['init', '-q', '-b', 'main'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't']]) execFileSync('git', a, { cwd: d })
  writeFileSync(join(d, 'src/a.ts'), 'export const a = 1\n'); execFileSync('git', ['add', '.'], { cwd: d }); execFileSync('git', ['commit', '-qm', 'init'], { cwd: d })
  return d
}
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
const IDS = ['openeditor', 'copypr', 'copyprnum', 'wsmode', 'wtthread', 'modelprev', 'modelnext'].map((x) => `chord.${x}`)

test('Coding Actions menu items are grey until a coding session tab is current', async ({ page, env }) => {
  test.setTimeout(150_000)
  const items = () => env.app.evaluate(({ Menu }, ids: string[]) => ids.map((id) => Menu.getApplicationMenu()?.getMenuItemById(id)?.enabled), IDS)
  await page.locator('.rail .rail-bot').first().click()
  await expect.poll(items).toEqual(IDS.map(() => false)) // a Bot chat in front

  const repo = mkRepo('gp1-repo')
  await call(env, 'POST', '/api/claude-code/repos', { path: repo })
  const started = await call(env, 'POST', '/api/claude-code/sessions', { repoId: 'gp1-repo', engine: 'claude-code', workspace: 'new', mode: 'skip', confirm: true, prompt: 'Add a greeting' })
  await expect.poll(async () => (await call(env, 'GET', `/api/claude-code/sessions/${started.id}`)).cwd, { timeout: 40_000 }).toBeTruthy()
  await openSessionTab(page, started.id)
  await expect(page.getByTestId('code-session').last()).toBeVisible()
  await expect.poll(items, { timeout: 10_000 }).toEqual(IDS.map(() => true)) // the session tab is current

  // Another tab in front greys them again.
  await page.keyboard.press('ControlOrMeta+t') // a new tab takes the front
  await expect.poll(items, { timeout: 10_000 }).toEqual(IDS.map(() => false))
})
