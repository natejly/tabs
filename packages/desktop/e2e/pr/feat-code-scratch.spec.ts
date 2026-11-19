import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '../fixtures'
import { showChat } from '../stage'

// Real server, fake engine (BOATHOUSE_FAKE_PROVIDER): start a scratch session from the route, see its tab with no Push or Open PR, turn it into a project at a temp folder.
// The only stub is the native folder picker (the main process dialog answers a temp folder). Run with BOATHOUSE_NO_FOCUS=1.
const SHOTS = '/Users/natejly/Desktop/personal-agent/app/.claude/worktrees/qa-shots/feat-code-scratch'
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  return { status: r.status, j: (await r.json().catch(() => ({}))) as any }
}
/** Scratch folders go to a temp root, never the owner's ~/boathouse-scratch (the setting is owner-only and refused inside the data root). */
const useTempRoot = async (env: { url: string; token: string }): Promise<string> => {
  const root = join(realpathSync(mkdtempSync(join(tmpdir(), 'cc-scratch-root-'))), 'scratch')
  const cfg = (await call(env, 'GET', '/api/claude-code/config')).j
  const r = await call(env, 'PUT', '/api/claude-code/config', { ...cfg, scratchRoot: root })
  expect(r.status, JSON.stringify(r.j)).toBe(200)
  return root
}
const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim()

test.beforeEach(({}, info) => { test.skip(!['large-dark', 'small-light'].includes(info.project.name), 'large-dark and small-light only') })

test('scratch session: started from the route, no Push or Open PR in its tab, Turn into project moves it to a temp folder and approves it', async ({ page, env }, info) => {
  test.setTimeout(150_000)
  const shot = (n: string) => page.screenshot({ path: `${SHOTS}/${n}-${info.project.name}.png` })
  const parent = realpathSync(mkdtempSync(join(tmpdir(), 'cc-scratch-e2e-')))
  const sroot = await useTempRoot(env)
  const started = await call(env, 'POST', '/api/claude-code/scratch', { prompt: 'Sketch a sort function in a scratch folder', title: 'Sort sketch' })
  expect(started.status, JSON.stringify(started.j)).toBe(200)
  const id = started.j.id as string
  const s0 = (await call(env, 'GET', `/api/claude-code/sessions/${id}`)).j
  expect(s0.scratch).toBe(true)
  expect(existsSync(join(s0.cwd, '.git'))).toBe(true)
  expect(realpathSync(s0.cwd).startsWith(realpathSync(sroot))).toBe(true)
  expect(realpathSync(s0.cwd).startsWith(realpathSync(join(env.root, 'data')))).toBe(false) // outside the data root
  expect(git(s0.cwd, 'remote')).toBe('')

  // The session's card is in the host Bot's chat: open the tab from it.
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${started.j.agentId}"]`).click()
  const tab = page.getByTestId('code-session')
  const open = page.locator('.wg').filter({ hasText: 'Sort sketch' }).getByRole('button', { name: 'Open', exact: true })
  await tab.or(open).first().waitFor({ timeout: 20_000 }) // the tab may already be open (small window)
  if (!(await tab.isVisible())) await open.click()
  await expect(tab.locator('.ct-title')).toHaveText('Sort sketch', { timeout: 20_000 })
  await expect(tab.locator('.ct-meta')).toContainText('Scratch folder, no project')

  // No Push, no Open PR anywhere: Turn into project instead. The fake session is still running until it ends: wait for it to settle.
  const gitBar = tab.getByTestId('git-actions')
  await expect(gitBar).toBeVisible({ timeout: 20_000 })
  await expect(gitBar.getByRole('button', { name: 'Turn into project' })).toBeVisible()
  await expect(gitBar.getByRole('button', { name: /^Push/ })).toHaveCount(0)
  await expect(gitBar.getByRole('button', { name: /Open (PR|MR)/ })).toHaveCount(0)
  await gitBar.getByRole('button', { name: 'More git actions' }).click()
  await expect(page.getByRole('menuitem', { name: /^Push/ })).toHaveCount(0)
  await expect(page.getByRole('menuitem', { name: /^Open (PR|MR)/ })).toHaveCount(0)
  await expect(page.getByRole('menuitem', { name: 'Turn into project…' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Delete scratch folder…' })).toBeVisible()
  await shot('1-no-push')
  await page.keyboard.press('Escape')
  // The server agrees, whatever the tab shows
  const view = (await call(env, 'GET', `/api/claude-code/sessions/${id}/git`)).j
  expect(view.scratch).toBe(true)
  expect(view.can.push).toMatch(/scratch folder/)
  expect((await call(env, 'POST', `/api/claude-code/sessions/${id}/git/push`, {})).status).toBe(409)

  // Turn into project: the folder picker is the native one (answered by the main process here), the name is typed.
  await call(env, 'POST', `/api/claude-code/sessions/${id}/stop`) // the fake session streams until it is closed
  await expect.poll(async () => (await call(env, 'GET', `/api/claude-code/sessions/${id}`)).j.live, { timeout: 30_000 }).toBe(false)
  await env.app.evaluate(({ dialog }, dir) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [dir] })) as never }, parent)
  await gitBar.getByRole('button', { name: 'Turn into project' }).click()
  const dlg = page.getByRole('dialog')
  await expect(dlg).toContainText('Turn into project')
  await expect(dlg.getByRole('button', { name: 'Move to project' })).toBeDisabled() // no folder yet
  await dlg.getByRole('button', { name: 'Choose folder…' }).click()
  await expect(dlg).toContainText(parent)
  await dlg.getByLabel('Project folder name').fill('sort-sketch')
  await expect(dlg).toContainText(join(parent, 'sort-sketch'))
  await shot('2-turn-into-project')
  // A bad name is refused in the dialog (a slash would walk out of the chosen folder)
  await dlg.getByLabel('Project folder name').fill('a/b')
  await expect(dlg.getByRole('button', { name: 'Move to project' })).toBeDisabled()
  await dlg.getByLabel('Project folder name').fill('sort-sketch')
  await dlg.getByRole('button', { name: 'Move to project' }).click()
  await expect(dlg).toHaveCount(0, { timeout: 15_000 })
  await expect(page.getByText(/added as the project sort-sketch/)).toBeVisible()

  const dest = join(parent, 'sort-sketch')
  expect(existsSync(s0.cwd)).toBe(false) // moved, not copied
  expect(git(dest, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('scratch')
  expect(git(dest, 'rev-parse', 'main')).toBe(git(dest, 'rev-parse', 'scratch'))
  const cfg = (await call(env, 'GET', '/api/claude-code/config')).j
  expect(cfg.repos.some((r: { path: string; base: string }) => r.path === dest && r.base === 'main')).toBe(true)
  const s1 = (await call(env, 'GET', `/api/claude-code/sessions/${id}`)).j
  expect([s1.scratch, s1.cwd, s1.repoId === 'scratch']).toEqual([undefined, dest, false])
  // The tab now reads as a project session: the scratch-only button is gone
  await expect(gitBar.getByRole('button', { name: 'Turn into project' })).toHaveCount(0, { timeout: 15_000 })
  await expect(tab.locator('.ct-meta')).not.toContainText('Scratch folder')
  await page.waitForTimeout(300)
  await shot('3-project')
  expect(readdirSync(sroot).includes(id)).toBe(false)
  expect(existsSync(join(env.root, 'data', 'code-scratch-git', `${id}.git`))).toBe(false)
  expect(readFileSync(join(dest, '.git', 'HEAD'), 'utf8')).toContain('scratch')
})

test('scratch refusals on the real server: a non-empty or secret destination is refused, delete needs a confirm', async ({ env }) => {
  await useTempRoot(env)
  const started = await call(env, 'POST', '/api/claude-code/scratch', { prompt: 'Throwaway sketch' })
  expect(started.status).toBe(200)
  const id = started.j.id as string
  await call(env, 'POST', `/api/claude-code/sessions/${id}/stop`)
  await expect.poll(async () => (await call(env, 'GET', `/api/claude-code/sessions/${id}`)).j.live, { timeout: 30_000 }).toBe(false)
  const full = realpathSync(mkdtempSync(join(tmpdir(), 'cc-scratch-full-')))
  execFileSync('git', ['init', '-q'], { cwd: full })
  const bad = await call(env, 'POST', `/api/claude-code/sessions/${id}/scratch/project`, { path: full })
  expect(bad.status).toBe(409)
  expect(bad.j.error).toMatch(/not empty/)
  const secret = await call(env, 'POST', `/api/claude-code/sessions/${id}/scratch/project`, { path: join(env.root, 'data', 'proj') })
  expect(secret.status).toBe(400)
  const inData = await call(env, 'PUT', '/api/claude-code/config', { ...(await call(env, 'GET', '/api/claude-code/config')).j, scratchRoot: join(env.root, 'data', 'scratch') })
  expect(inData.status).toBe(400) // the scratch root cannot be moved into the data root
  const ask = await call(env, 'POST', `/api/claude-code/sessions/${id}/scratch/delete`, {})
  expect([ask.status, ask.j.needsConfirm]).toEqual([409, true])
  expect((await call(env, 'GET', `/api/claude-code/sessions/${id}`)).status).toBe(200)
  expect((await call(env, 'POST', `/api/claude-code/sessions/${id}/scratch/delete`, { confirm: true })).status).toBe(200)
  expect((await call(env, 'GET', `/api/claude-code/sessions/${id}`)).status).toBe(404)
})
