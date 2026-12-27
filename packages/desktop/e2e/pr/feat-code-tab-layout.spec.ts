import { expect, test } from '../fixtures'
import { openSessions, setLayout } from '../stage'

// The coding tabs' layout: thread list at the left, thread beside it, a start screen that asks what to build. Sessions are STUBBED.
test.beforeEach(({}, info) => {
  test.skip(!info.project.name.startsWith('large'), 'a small window floats the chat over the tabs')
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
})

const THREADS = [
  { id: 's1', title: 'Add greeting helper', state: 'running', live: true, branch: 'cc/add-greeting-helper', engine: 'claude-code', model: 'claude-sonnet-4-5' },
  { id: 's2', title: 'Rework the invoice rounding', state: 'done', branch: 'cc/invoice-rounding', engine: 'codex', model: 'gpt-5-codex' },
  { id: 's3', title: 'Split the settings page into sections that load on their own', state: 'done', branch: 'cc/settings-split', engine: 'claude-code', model: 'claude-opus-4-5' },
  { id: 's4', title: 'Fix flaky upload test', state: 'done', engine: 'claude-code', model: 'claude-sonnet-4-5' },
]
const ANSWER = ['The test failed on a double space, so `greet` now trims its result.', '', '## What changed', '', '| File | Change |', '| --- | --- |', '| `src/greeting.ts` | Trims the name |', '| `src/greeting.test.ts` | Covers it |', '', '```ts', 'return hello.trim()', '```'].join('\n')

async function boot(page: any, env: any) {
  await page.addInitScript(({ agentId, THREADS, ANSWER }: any) => {
    localStorage.setItem('boathouse.code.threads', '1') // the list is hidden until the owner shows it
    const orig = window.fetch.bind(window)
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    const now = Date.now(), t = (k: number) => now - k * 1000
    const repo = { id: 'r1', label: 'server', path: '/repo', base: 'main' }
    const thread = (x: any, i: number) => ({ agentId, repoId: 'r1', cwd: '/repo', prompt: 'p', source: 'agent', files: [], costUsd: 0, turns: 1, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, live: false, createdAt: t(300 + i * 4000), startedAt: t(300 + i * 4000), ...(x.live ? {} : { endedAt: t(200 + i * 4000) }), control: { holder: 'owner', since: now }, ...x })
    const events = (id: string) => [
      { kind: 'note', text: id === 's1' ? 'Owner: trim the greeting' : `Owner: work on ${id}`, from: 'owner' },
      { kind: 'text', text: 'Reading the helper first.' },
      { kind: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'pnpm test --filter greeting' } },
      { kind: 'tool_result', toolUseId: 'b1', tail: 'Tests: 1 passed, 1 total', isError: false },
      { kind: 'text', text: id === 's1' ? ANSWER : `Finished ${id}.` },
      { kind: 'result', costUsd: 0.42, turns: 1, durationMs: 90000, subtype: 'success' },
      ...(id === 's1' ? [{ kind: 'note', text: 'Owner: also export a farewell helper', from: 'owner' }, { kind: 'text', text: 'Adding `farewell` next to `greet`.' }] : []),
    ].map((e: any, i: number) => ({ seq: i + 1, at: t(200 - i), ...e }))
    window.fetch = async (input: any, init?: any) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      const p = u.pathname, all = THREADS.map(thread)
      if (p === '/api/claude-code/sessions') return json(all)
      const m = /^\/api\/claude-code\/sessions\/(s\d)(?:\/(\w+))?/.exec(p)
      if (m) {
        if (!m[2]) return json(all.find((x: any) => x.id === m[1]))
        if (m[2] === 'events') return json(events(m[1]!).filter((e) => e.seq > Number(u.searchParams.get('after') ?? 0)))
        if (m[2] === 'diff') return json({ base: 'origin/main', files: [] })
      }
      const r = await orig(input, init)
      if (p === '/api/claude-code/config' && r.ok) { const c = await r.json(); return json({ ...c, repos: [repo] }) }
      return r
    }
  }, { agentId: env.throwaway, THREADS, ANSWER })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await openSessions(page)
  return page.getByTestId('sessions-panel')
}
const shot = (page: any, info: any, name: string) => page.screenshot({ path: info.outputPath(`${name}.png`) })

test('wide: the thread list stays beside the thread, and a row swaps the thread in the same tab', async ({ page, env }, info) => {
  const panel = await boot(page, env)
  await setLayout(page, 'full')
  await expect(panel).toHaveAttribute('data-rail', 'page')
  await expect(panel.getByTestId('ncs-headline')).toHaveText(/^What should we build/)
  await expect(panel.locator('[data-session]')).toHaveCount(THREADS.length)
  await expect(panel.locator('[data-session="s2"]')).toContainText('server') // the project by its name
  const list = await panel.locator('.ss-list').boundingBox(), hero = await panel.locator('.ss-hero').boundingBox()
  expect(list!.x + list!.width).toBeLessThanOrEqual(hero!.x + 1) // side by side, not stacked
  await shot(page, info, 'start')

  const tabs = await page.locator('.top-rail [role="tab"]').count()
  await panel.locator('[data-session="s1"]').click()
  const tab = page.getByTestId('code-session').filter({ visible: true }), rail = page.getByTestId('sessions-rail').filter({ visible: true })
  await expect(tab.locator('.ct-title')).toHaveText('Add greeting helper')
  await expect(tab.locator('.ct-crumb-proj')).toHaveText('server')
  await expect(rail.locator('[data-current] .ss-row')).toHaveAttribute('data-session', 's1')
  await expect(tab.locator('.ct-crumb .ss-mark')).toHaveText('S') // no icon on the server: a letter, not a broken picture
  await expect(tab.locator('.ct-crumb .ss-mark img')).toHaveCount(0)
  const side = await rail.boundingBox(), thread = await tab.boundingBox()
  expect(side!.x + side!.width).toBeLessThanOrEqual(thread!.x + 1)
  await expect(tab.locator('.ct-scroll')).toContainText('Adding farewell', { timeout: 15_000 })
  await shot(page, info, 'thread')

  await rail.locator('[data-session="s2"]').click()
  await expect(tab.locator('.ct-title')).toHaveText('Rework the invoice rounding')
  await expect(rail.locator('[data-current] .ss-row')).toHaveAttribute('data-session', 's2')
  expect(await page.locator('.top-rail [role="tab"]').count()).toBe(tabs) // in place: no tab per thread looked at

  await tab.getByTestId('ct-rail-toggle').click() // hidden, and it stays hidden for the next thread
  await expect(rail).toHaveCount(0)
  await tab.getByTestId('ct-rail-toggle').click()
  await rail.getByTestId('sessions-rail-new').click()
  await expect(page.getByTestId('sessions-panel').filter({ visible: true }).getByTestId('ncs-headline')).toBeVisible()
  expect(await page.locator('.top-rail [role="tab"]').count()).toBe(tabs)
})

test('beside the chat there is no room: the list is its own page and the thread keeps its switcher', async ({ page, env }, info) => {
  const panel = await boot(page, env)
  await setLayout(page, 'split')
  await expect(panel).not.toHaveAttribute('data-rail', /.+/)
  await expect(panel.locator('[data-session="s2"]')).toContainText('server') // the project by its name here too
  await shot(page, info, 'list-split')
  await panel.locator('[data-session="s1"]').click()
  const tab = page.getByTestId('code-session').filter({ visible: true })
  await expect(tab.locator('.ct-title')).toHaveText('Add greeting helper')
  await expect(page.getByTestId('sessions-rail')).toHaveCount(0)
  await expect(tab.getByTestId('ct-rail-toggle')).toHaveCount(0)
  await shot(page, info, 'thread-split')
})

test('the Onyx code colours follow light and dark, and a finished reply keeps its actions on screen', async ({ page, env }, info) => {
  const theme = (codeTheme: string) => fetch(`${env.url}/api/settings`, { method: 'PUT', headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ codeTheme }) })
  await theme('pair:onyx') // the owner's pick; the app's own theme otherwise
  try {
  const panel = await boot(page, env)
  const dark = info.project.name.includes('dark')
  await expect(panel).toHaveAttribute('data-theme-id', dark ? 'onyx-dark' : 'onyx')
  await panel.locator('[data-session="s1"]').click()
  const tab = page.getByTestId('code-session').filter({ visible: true })
  await expect(tab.locator('.ct-scroll')).toContainText('Adding farewell', { timeout: 15_000 })
  await expect(page.locator('.ct-frame')).toHaveAttribute('data-theme-id', dark ? 'onyx-dark' : 'onyx')
  const bars = tab.getByRole('toolbar', { name: 'Message actions' })
  await expect(bars.locator('xpath=self::*[@data-end]')).toHaveCount(1) // the finished turn's last reply; the one still being written waits
  await page.mouse.move(0, 0)
  expect(await tab.locator('.ct-msg-actions[data-end]').evaluate((e) => getComputedStyle(e).opacity)).toBe('1')
  } finally { await theme('') }
})

test('an opened "Worked for" section does not show through the tab in front of it', async ({ page, env }) => {
  const panel = await boot(page, env)
  await panel.locator('[data-session="s1"]').click()
  const tab = page.getByTestId('code-session')
  await tab.getByRole('button', { name: /^Worked for/ }).click()
  await expect(tab.getByText('Reading the helper first.')).toBeVisible()
  await openSessions(page)
  await expect(page.getByText('Reading the helper first.')).toBeHidden()
})
