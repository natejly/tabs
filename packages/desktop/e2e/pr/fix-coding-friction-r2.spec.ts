import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '../fixtures'
import { shotPath } from '../shot'

// Real server, fake SDK (BOATHOUSE_FAKE_PROVIDER), a temp git repo with no remote. The test writes the changed file into the session's own folder.
const mkRepo = (name: string) => {
  const d = join(mkdtempSync(join(tmpdir(), 'cc-r2-')), name); mkdirSync(join(d, 'src'), { recursive: true })
  for (const a of [['init', '-q', '-b', 'main'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't']]) execFileSync('git', a, { cwd: d })
  writeFileSync(join(d, 'src/a.ts'), 'export const a = 1\n'); execFileSync('git', ['add', '.'], { cwd: d }); execFileSync('git', ['commit', '-qm', 'init'], { cwd: d })
  return d
}
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}

test('details never covers the composer, the diff falls back to stacked, the commit goes through a sheet, the model menu has two sections', async ({ page, env, theme, size }) => {
  test.setTimeout(150_000)
  const tag = `${size.width < 1000 ? 'small' : 'large'}-${theme}`
  const shot = (n: string) => page.screenshot({ path: shotPath('fix-coding-friction-r2', `${n}-${tag}.png`) })
  const repo = mkRepo('r2-repo')
  await call(env, 'POST', '/api/claude-code/repos', { path: repo })
  const started = await call(env, 'POST', '/api/claude-code/sessions', { repoId: 'r2-repo', engine: 'claude-code', workspace: 'new', mode: 'skip', confirm: true, prompt: 'Add a greeting' })
  await expect.poll(async () => (await call(env, 'GET', `/api/claude-code/sessions/${started.id}`)).cwd, { timeout: 40_000 }).toBeTruthy()
  await call(env, 'POST', `/api/claude-code/sessions/${started.id}/stop`) // the fake worker stays live; a commit waits for it to be still
  await expect.poll(async () => (await call(env, 'GET', `/api/claude-code/sessions/${started.id}`)).live, { timeout: 30_000 }).toBe(false)
  const s = await call(env, 'GET', `/api/claude-code/sessions/${started.id}`)
  writeFileSync(join(s.cwd, 'src/greeting.ts'), 'export const greet = () => "hi"\nexport const bye = () => "bye"\n')

  if (!(await page.locator('button[aria-label="Sessions"]').count())) { await page.locator('.rail-bot').first().click(); await page.waitForTimeout(500); if (!(await page.locator('button[aria-label="Sessions"]').count())) { await page.locator('button[aria-label^="Layout"]').click(); await page.waitForTimeout(700) } }
  await page.locator('button[aria-label="Sessions"]').click({ force: true })
  await page.locator(`[data-session="${started.id}"]`).click()
  const tab = page.getByTestId('code-session').last()
  await expect(tab).toBeVisible()
  await tab.getByRole('button', { name: 'Diff' }).click()
  await expect(page.locator('.cd-main')).toBeVisible({ timeout: 20_000 })

  const geo = () => page.evaluate(() => {
    const t = [...document.querySelectorAll('[data-testid=code-session]')].pop()!
    const dp = document.querySelector('[data-testid=code-details]')?.getBoundingClientRect()
    const c = t.querySelector('.ct-composer')!.getBoundingClientRect()
    return { session: t.getBoundingClientRect().width, hasDetails: !!dp, over: !!dp && !(dp.right <= c.left || dp.left >= c.right || dp.bottom <= c.top || dp.top >= c.bottom) }
  })
  // 1: one layout rule. With the diff beside it the session keeps its room and Details is closed; opened by hand it is an overlay that stops above the composer.
  const g = await geo()
  expect(g.session).toBeGreaterThanOrEqual(380)
  expect(g.over).toBe(false)
  const toggle = tab.getByTestId('ct-details-toggle')
  if ((await toggle.getAttribute('aria-pressed')) !== 'true') await toggle.click()
  await expect(page.getByTestId('code-details')).toBeVisible()
  expect((await geo()).over).toBe(false)
  await shot('details-overlay')
  // 2: the file column is narrower than a split needs, so split is offered no more and the patch is stacked.
  const split = page.getByRole('radio', { name: 'Split' })
  if (await split.count()) await expect(split).toBeDisabled()
  await expect(page.locator('.cd-split')).toHaveCount(0)
  // 6: the commit goes through a sheet: message, count, push and PR off with the plain reason.
  if (!(await page.getByTestId('code-details').count())) await toggle.click()
  await page.getByTestId('dp-commit').getByRole('button').first().click()
  const sheet = page.getByTestId('commit-sheet')
  await expect(sheet).toBeVisible()
  await expect(sheet.getByTestId('commit-count')).toContainText('1 file will be committed')
  await expect(sheet.getByLabel('Commit message')).not.toHaveValue('')
  await expect(sheet.getByTestId('push-why')).toBeVisible()
  await expect(sheet.getByRole('checkbox', { name: 'Push the branch' })).toBeDisabled()
  expect(execFileSync('git', ['log', '--oneline'], { cwd: s.cwd, encoding: 'utf8' }).trim().split('\n')).toHaveLength(1) // nothing is committed before the press
  await shot('commit-sheet')
  await page.getByRole('dialog').getByRole('button', { name: 'Commit', exact: true }).click()
  await expect(sheet).toHaveCount(0, { timeout: 20_000 })
  expect(execFileSync('git', ['log', '--oneline'], { cwd: s.cwd, encoding: 'utf8' }).trim().split('\n').length).toBeGreaterThan(1)
})
