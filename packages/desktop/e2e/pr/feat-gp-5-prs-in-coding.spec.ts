import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '../fixtures'
import { openSessions, openSessionTab } from '../stage'

// GP-5: the PR and Issues pages open from the Coding pane and the session "+", the per-session Pull request view needs no Dev mode, and the pages count as coding (Go > Coding Actions).
const mkRepo = (name: string) => {
  const d = join(mkdtempSync(join(tmpdir(), 'gp5-')), name); mkdirSync(join(d, 'src'), { recursive: true })
  for (const a of [['init', '-q', '-b', 'main'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't']]) execFileSync('git', a, { cwd: d })
  writeFileSync(join(d, 'src/a.ts'), 'export const a = 1\n'); execFileSync('git', ['add', '.'], { cwd: d }); execFileSync('git', ['commit', '-qm', 'init'], { cwd: d })
  return d
}
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}

test('PR and Issues pages open from the Coding pane; the PR view opens without Dev mode', async ({ page, env }) => {
  const small = test.info().project.name.startsWith('small')
  const stageUp = async () => { if (small) await page.keyboard.press('ControlOrMeta+o') } // a 900px window: the chat and the Stage take turns, so Full gives the Stage the window
  test.setTimeout(180_000)
  const wsmode = () => env.app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('chord.wsmode')?.enabled)

  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await expect.poll(wsmode).toBe(false) // a Bot chat is not a coding place

  await stageUp()
  const sessions = await openSessions(page)
  await stageUp()
  await expect(sessions.getByTestId('sessions-open-pulls')).toBeVisible()
  // GP5_SHOTS=<dir> saves after screenshots (normal window, then 900x600) for the PR body
  const shots = process.env.GP5_SHOTS
  const shot = async (name: string) => { if (shots) { mkdirSync(shots, { recursive: true }); await page.screenshot({ path: join(shots, `${name}.png`) }) } }
  const size = test.info().project.name.split('-')[0]
  await shot(`after-coding-pane-${size}`)
  await sessions.getByTestId('sessions-open-pulls').click()
  await expect(page.locator('.stage-item[data-kind="pulls"]').first()).toBeVisible({ timeout: 15_000 })
  await expect.poll(wsmode, { timeout: 10_000 }).toBe(true)

  await sessions.getByTestId('sessions-open-issues').click()
  await expect(page.locator('.stage-item[data-kind="issues"]').first()).toBeVisible({ timeout: 15_000 })
  await expect.poll(wsmode, { timeout: 10_000 }).toBe(true)

  await page.keyboard.press('ControlOrMeta+t') // a new tab takes the front: not a coding page
  await expect.poll(wsmode, { timeout: 10_000 }).toBe(false)

  const repo = mkRepo('gp5-repo')
  await call(env, 'POST', '/api/claude-code/repos', { path: repo })
  const started = await call(env, 'POST', '/api/claude-code/sessions', { repoId: 'gp5-repo', engine: 'claude-code', workspace: 'new', mode: 'skip', confirm: true, prompt: 'Add a greeting' })
  await expect.poll(async () => (await call(env, 'GET', `/api/claude-code/sessions/${started.id}`)).cwd, { timeout: 40_000 }).toBeTruthy()
  // The widest header: the fake gh has no PR for this repo, so the session JSON gets a linked PR, 12 pages and a long title (a probe of the header layout, not a real PR).
  await page.route(new RegExp(`/api/claude-code/sessions/${started.id}(\\?|$)`), async (route) => {
    const r = await route.fetch(); const j = await r.json()
    j.linkedPrs = [{ url: 'https://github.com/x/y/pull/1234', number: 1234, state: 'open', checks: 'failed' }]
    j.pages = Array.from({ length: 12 }, (_, i) => ({ id: `p${i}`, title: `Preview ${i}`, url: `http://127.0.0.1:1/${i}` }))
    j.machineLabel = `Nates-MacBook-Pro-645-${'with-a-very-long-machine-label-'.repeat(8)}.local`
    j.title = 'Make the greeting friendlier and add a long unit test for the Pull request view'
    await route.fulfill({ response: r, json: j })
  })
  await openSessionTab(page, started.id)
  await stageUp()
  const tab = page.getByTestId('code-session').last()
  await expect(tab).toBeVisible({ timeout: 30_000 })
  await expect(tab.getByTestId('ct-view-pr')).toBeVisible() // header button, Dev mode off
  await expect(tab.getByTestId('dp-pr-state')).toBeVisible() // the pull request is named once, in its own section
  await shot(`after-session-header-${size}`)
  // the header must not stagger or overlap: the view buttons sit on one line, nothing overlaps another, the title is not cut
  const geo = await tab.locator('.ct-head > .ct-row:first-child').evaluate((row) => {
    const box = (e: Element) => e.getBoundingClientRect()
    const btns = [...row.querySelectorAll('.ct-actions > *')].map(box)
    const others = [...row.children].filter((c) => !c.classList.contains('ct-actions') && !c.classList.contains('grow')).map(box).filter((r) => r.width > 0)
    const title = row.querySelector('.ct-title') as HTMLElement | null
    const hit = (a: DOMRect, b: DOMRect) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1
    return {
      oneLine: new Set(btns.map((r) => Math.round(r.top))).size === 1,
      overlap: btns.some((a) => others.some((b) => hit(a, b))) || others.some((a, i) => others.some((b, j) => i < j && hit(a, b))),
      titleCut: title ? title.scrollWidth > title.clientWidth && getComputedStyle(title).textOverflow !== 'ellipsis' : false, // a long title may be cut, but only with an ellipsis
      inside: btns.every((r) => r.right <= box(row).right + 1),
      // the machine label shrinks with an ellipsis and stays inside the row
      envCut: (() => {
        const env = row.querySelector('.env-picker') as HTMLElement | null, name = row.querySelector('.env-picker .env-name') as HTMLElement | null
        if (!env || !name) return 'missing'
        return box(env).right > box(row).right + 1 || (name.scrollWidth > name.clientWidth && getComputedStyle(name).textOverflow !== 'ellipsis')
      })(),
    }
  })
  expect(geo).toEqual({ oneLine: true, overlap: false, titleCut: false, inside: true, envCut: false })
  // the Details panel's Pull requests row grows with a linked PR instead of overlapping the Link field below it
  if (!(await page.getByTestId('code-details').isVisible())) await tab.getByTestId('ct-details-toggle').click()
  const prs = page.getByTestId('dp-prs')
  await expect(prs.getByTestId('dp-pr')).toBeVisible({ timeout: 15_000 })
  await prs.getByTestId('dp-pr-add').click()
  const dp = await prs.evaluate((el) => {
    const r = (e: Element) => e.getBoundingClientRect()
    const row = el.querySelector('[data-testid="dp-pr"]')!, link = el.querySelector('input.gx-field')!
    return { overlap: r(row).bottom > r(link).top + 1, rowFitsKids: [...row.children].every((c) => r(c).bottom <= r(row).bottom + 1) }
  })
  expect(dp).toEqual({ overlap: false, rowFitsKids: true })
  await tab.getByTestId('ct-view-pr').click()
  await expect(page.locator('.stage-panel').last()).toBeVisible()
})
