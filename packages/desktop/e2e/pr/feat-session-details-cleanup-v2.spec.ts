import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { expect, setMainSize, test } from '../fixtures'
import { shotPath } from '../shot'
import { openSessionTab, setLayout, showChat } from '../stage'

// The Session details panel: never clipped at any width (beside the transcript, over it, or not at all), and a calm, ordered content.
const MIN = 240 // the narrowest the panel is ever drawn
const DIR = `session-details-cleanup${process.env.SD_TAG ?? ''}`
type Env = { url: string; token: string }
const mkRepo = () => { const d = join(mkdtempSync(join(tmpdir(), 'cc-sd-')), 'sd'); mkdirSync(d); for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', a, { cwd: d }); return d }
const call = async (env: Env, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}

/** A live session; `rich` adds a goal, a linked issue and usage numbers. */
const open = async (page: Page, env: Env, rich: boolean) => {
  const sid = (await call(env, 'POST', '/api/claude-code/sessions', { path: mkRepo(), engine: 'claude-code', prompt: 'Details', title: 'Details', workspace: 'current' })).id as string
  if (rich) {
    await call(env, 'POST', `/api/claude-code/sessions/${sid}/issues`, { url: 'https://github.com/acme/widgets/issues/12', tracker: 'github', scope: 'acme/widgets', key: '12', displayKey: 'acme/widgets#12', title: 'Sidebar crushes the transcript', state: 'open' })
    await call(env, 'PUT', `/api/claude-code/sessions/${sid}/goal`, { text: 'The details panel is never clipped, at any width' })
    await page.route(new RegExp(`/api/claude-code/sessions/${sid}(\\?.*)?$`), async (route) => {
      if (route.request().method() !== 'GET') return route.fallback()
      const res = await route.fetch()
      await route.fulfill({ response: res, json: { ...(await res.json()), costUsd: 11.74, linkedPrs: [{ url: 'https://github.com/acme/widgets/pull/1234', number: 1234, state: 'open', checks: 'failed' }], context: { pct: 19, tokens: 191125, max: 1000000, breakdown: [{ label: 'Messages', tokens: 150000 }, { label: 'System prompt', tokens: 8000 }, { label: 'System tools', tokens: 12000 }] } } })
    })
    await page.reload()
    await page.locator('.rail').waitFor()
  }
  await showChat(page)
  await openSessionTab(page, sid)
  const pane = page.locator(`.stage-item[data-tab="code:${sid}"]:not(.kept)`)
  await expect(pane.getByLabel('Message to the session')).toBeEnabled({ timeout: 30_000 })
  return { sid, pane, dp: pane.getByTestId('code-details') }
}
const show = async (pane: Locator) => { const dp = pane.getByTestId('code-details'); if (!(await dp.count())) await pane.getByTestId('ct-details-toggle').click(); return dp }

/** Everything in the panel that overflows sideways and isn't an intentional ellipsis, and the panel itself leaving its pane. */
const clipped = (panel: Locator) => panel.evaluate((root) => {
  const bad: string[] = []
  const p = root.getBoundingClientRect(), frame = root.parentElement!.getBoundingClientRect()
  if (p.left < frame.left - 1 || p.right > frame.right + 1) bad.push('panel leaves its pane')
  for (const el of [root, ...Array.from(root.querySelectorAll<HTMLElement>('*'))] as HTMLElement[]) {
    const cs = getComputedStyle(el)
    if (cs.display === 'none' || el.clientWidth === 0) continue
    if (el.scrollWidth > el.clientWidth + 1 && cs.textOverflow !== 'ellipsis' && !el.classList.contains('truncate') && cs.overflowX !== 'visible') bad.push(`${el.tagName}.${el.className}: ${el.scrollWidth}>${el.clientWidth}`)
    const r = el.getBoundingClientRect()
    if (r.width > 0 && (r.right > p.right + 1 || r.left < p.left - 1)) bad.push(`${el.tagName}.${el.className} outside the panel`)
  }
  return bad
})
const check = async (dp: Locator, msg: string) => {
  if (!(await dp.isVisible())) return
  const w = (await dp.boundingBox())!.width
  expect.soft(Math.round(w), `${msg}: panel width`).toBeGreaterThanOrEqual(MIN)
  expect.soft(await clipped(dp), msg).toEqual([])
}

for (const rich of [true, false]) {
  test(`details panel is never clipped, in either layout at any window width (${rich ? 'goal, issue, usage' : 'new session'})`, async ({ page, env }, info) => {
    test.setTimeout(180_000)
    const { pane } = await open(page, env, rich)
    const tag = `${rich ? 'rich' : 'new'}-${info.project.name.split('-')[1]}`
    for (const layout of ['split', 'full'] as const) { // split: the chat beside the session; full: chat closed
      for (const w of [1700, 1100, 760]) {
        await setMainSize(env.app, page, w, 900)
        await expect.poll(() => page.evaluate(() => innerWidth)).toBe(w)
        await setLayout(page, layout)
        await page.waitForTimeout(400) // a pane that just turned narrow closes the panel first
        const dp = await show(pane)
        await expect(dp).toBeVisible()
        await expect(dp.getByTestId('dp-goal')).toBeVisible()
        await expect(dp.getByTestId('dp-shared')).toBeAttached()
        await expect(dp.getByTestId('dp-end')).toBeAttached()
        await check(dp, `${tag} ${layout} ${w}`)
        if (rich) await expect(dp.getByTestId('dp-usage')).toBeAttached()
        await page.screenshot({ path: shotPath(DIR, `${tag}-${layout}-${w}.png`) })
      }
    }
  })
}

// A pane can be any width: the stage divider, a split grid or a side view can leave a sliver (the owner saw a 50px panel).
test('a pane too narrow for the panel never shows it crushed', async ({ page, env }, info) => {
  test.setTimeout(120_000)
  const { sid, pane } = await open(page, env, true)
  await setMainSize(env.app, page, 1400, 900)
  await setLayout(page, 'full')
  await show(pane)
  const style = await page.addStyleTag({ content: '/* pane width */' })
  for (const w of [800, 712, 711, 520, 300, 260, 240, 239, 180, 55]) {
    await style.evaluate((e, css) => { e.textContent = css }, `.stage-item[data-tab="code:${sid}"] { width: ${w}px !important }`)
    await expect.poll(() => pane.evaluate((e) => e.clientWidth)).toBe(w)
    await page.waitForTimeout(200) // the tab's ResizeObserver closes the panel as the pane turns narrow
    const dp = pane.getByTestId('code-details')
    if (!(await dp.count())) await pane.getByTestId('ct-details-toggle').evaluate((b: HTMLElement) => b.click()) // the button itself is off the pane at a sliver
    await expect(dp).toBeAttached()
    await check(dp, `pane ${w}`)
    expect.soft(await dp.isVisible(), `pane ${w}: shown`).toBe(w >= MIN)
    if (w === 300 || w === 55) await page.screenshot({ path: shotPath(DIR, `pane-${w}-${info.project.name.split('-')[1]}.png`) })
  }
})

test('More holds the rarely used rows, and linking an issue still works', async ({ page, env }, info) => {
  info.annotations.push({ type: 'allow-console-error', description: 'status of 503' }) // /caps: no real Claude Code behind the fake engine
  test.setTimeout(120_000)
  const { pane } = await open(page, env, false)
  await setMainSize(env.app, page, 1700, 1000)
  await setLayout(page, 'full')
  const dp = await show(pane)
  await expect(dp.getByTestId('dp-goal-set')).toBeVisible()
  await expect(dp.getByTestId('dp-fork')).toBeVisible()
  await expect(dp.getByTestId('dp-folder')).toContainText('sd')
  // The full path is a Tip on the folder name, reachable by keyboard, never a native title.
  await expect(dp.getByTestId('dp-folder').locator('[title]')).toHaveCount(0)
  const name = dp.getByTestId('dp-folder').locator('.dp-label')
  await name.focus()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Shift+Tab')
  await expect(name).toBeFocused()
  await expect(page.getByRole('tooltip')).toContainText('cc-sd-')
  await page.screenshot({ path: shotPath(DIR, `folder-tip-${info.project.name.split('-')[1]}.png`) })
  await name.blur()
  await expect(dp.getByTestId('dp-side')).toHaveCount(0)
  await dp.getByTestId('dp-more').click()
  for (const id of ['dp-side', 'dp-new-here', 'dp-move', 'dp-cc-mode']) await expect(dp.getByTestId(id)).toBeVisible()
  await check(dp, 'More open')
  await page.screenshot({ path: shotPath(DIR, `more-${info.project.name.split('-')[1]}.png`) })
  await dp.getByTestId('dp-issue-add').click()
  await expect(dp.getByLabel('Issue address')).toBeFocused()
  await check(dp, 'link field open')
  await page.keyboard.press('Escape')
  await expect(dp.getByLabel('Issue address')).toHaveCount(0)
  await dp.getByTestId('dp-goal-set').click()
  await check(dp, 'goal editor')
  await dp.getByLabel('Goal text').fill('Ship it')
  await dp.getByRole('button', { name: /Set|Save/ }).first().click()
  await expect(dp.getByTestId('dp-goal-text')).toContainText('Ship it')
})

test('Hand to adds a Bot, its chip removes it; a linked PR row keeps Unlink and Watch', async ({ page, env }) => {
  test.setTimeout(120_000)
  const { pane } = await open(page, env, true)
  await setMainSize(env.app, page, 1700, 1000)
  await setLayout(page, 'full')
  const dp = await show(pane)
  await dp.getByTestId('dp-hand').getByRole('combobox').click()
  await page.getByRole('option').filter({ hasText: 'Throwaway' }).click()
  await expect(dp.getByTestId('dp-bot')).toContainText('Throwaway')
  await check(dp, 'shared chip')
  await dp.getByRole('button', { name: 'Remove Throwaway' }).click()
  await expect(dp.getByTestId('dp-bot')).toHaveCount(0)
  const pr = dp.getByTestId('dp-pr')
  await expect(pr.getByRole('button', { name: /Unlink|Dismiss/ })).toBeVisible()
  await expect(pr.getByRole('switch', { name: 'Watch' })).toBeVisible()
  await dp.getByTestId('dp-pr-add').click()
  const [row, field] = [await pr.boundingBox(), await dp.getByLabel('Pull request address').boundingBox()]
  expect(row!.y + row!.height).toBeLessThanOrEqual(field!.y + 1)
})

test('a computer in trouble gets its own section, and says nothing while fine', async ({ page, env }, info) => {
  info.annotations.push({ type: 'allow-console-error', description: 'status of 503' }) // /caps: no real Claude Code behind the fake engine
  test.setTimeout(120_000)
  let issues: unknown[] = []
  await page.route(/\/api\/health\/pressure/, (route) => route.fulfill({ json: { machines: [{ machineId: 'local', label: 'This computer', local: true, memFreePct: 4, diskFreeGb: 90, cpuLoad: 0.5, issues, heaviest: [] }], roomy: [] } }))
  await page.reload() // what the sidebar already read is this computer's real load
  await page.locator('.rail').waitFor()
  const { pane } = await open(page, env, false)
  await setMainSize(env.app, page, 1700, 1000)
  await setLayout(page, 'full')
  const dp = await show(pane)
  await expect(dp.getByTestId('dp-fork')).toBeVisible()
  await dp.getByTestId('dp-more').click()
  await expect(dp.getByTestId('dp-side')).toBeVisible()
  await expect(dp.getByTestId('dp-machine-load')).toHaveCount(0)
  issues = [{ kind: 'memory', level: 'warn', label: 'Low on memory' }]
  const load = dp.getByTestId('dp-machine-load')
  await expect(load).toContainText('Low on memory', { timeout: 30_000 })
  await expect(load).toHaveCount(1)
  await expect(load).toHaveClass(/\bdp-sec\b/) // ruled off from its neighbours like every other section
  await check(dp, 'machine in trouble')
})
