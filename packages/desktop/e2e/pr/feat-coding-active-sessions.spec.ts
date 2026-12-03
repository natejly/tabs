import { mkdirSync } from 'node:fs'
import { expect, test } from '../fixtures'
import { openSessions } from '../stage'

// The coding home's Active section: STUBBED sessions and routes (no real Claude Code), so the list is deterministic. A stop POST flips the stubbed record to stopped, as the server would.
const SHOTS = '/tmp/claude-1001/active-sessions'
type W = { __stops: string[]; __sess: Record<string, unknown>[] }

test('active sessions: top 5 and Show all, sort, close by Delete key, button and Details', async ({ page, env }, info) => {
  test.setTimeout(120_000)
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
  mkdirSync(SHOTS, { recursive: true })
  await page.addInitScript(({ agentId }) => {
    const w = window as unknown as W
    w.__stops = []
    const now = Date.now(), m = 60_000, h = 3_600_000
    const base = { agentId, repoId: 'r1', cwd: '/home/nate/boathouse', prompt: 'p', source: 'user', origin: 'user', engine: 'claude-code', model: 'claude-sonnet-4-5', files: [], costUsd: 0, turns: 1, tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, machineLabel: 'Studio' }
    const idle = { state: 'idle', live: true, phase: 'running' }
    w.__sess = [
      { ...base, id: 's-work', title: 'Alpha working', ...{ state: 'running', live: true, phase: 'running', step: 'Editing' }, branch: 'feat/alpha', createdAt: now - h, startedAt: now - m },
      { ...base, id: 's-idle', title: 'Bravo idle', ...idle, branch: 'fix/bravo', createdAt: now - h, endedAt: now - 5 * m },
      { ...base, id: 's-ask', title: 'Charlie needs you', state: 'waiting', live: true, phase: 'needs_you', waiting: { kind: 'approval', title: 'Run npm test' }, branch: 'feat/charlie', createdAt: now - 4 * h, endedAt: now - 3 * h },
      { ...base, id: 's-nap', title: 'Delta sleeping', state: 'idle', live: false, phase: 'running', sleepingAt: now - 30 * h, branch: 'docs/delta', createdAt: now - 40 * h, endedAt: now - 31 * h },
      { ...base, id: 's-e', title: 'Echo idle', ...idle, createdAt: now - h, endedAt: now - 10 * m, model: 'claude-opus-4-5', machineLabel: 'Laptop' },
      { ...base, id: 's-f', title: 'Foxtrot idle', ...idle, createdAt: now - h, endedAt: now - 20 * m },
      { ...base, id: 's-g', title: 'Golf idle', ...idle, createdAt: now - h, endedAt: now - 45 * m },
      { ...base, id: 's-hist', title: 'Hotel history', state: 'stopped', live: false, phase: 'done', createdAt: now - 50 * h, endedAt: now - 49 * h },
    ]
    const orig = window.fetch.bind(window)
    const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } })
    window.fetch = async (input, init) => {
      const p = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href).pathname
      const method = (init?.method ?? 'GET').toUpperCase()
      const one = /^\/api\/claude-code\/sessions\/([^/]+)(\/.*)?$/.exec(p)
      if (p === '/api/claude-code/sessions') return json(w.__sess)
      if (one) {
        const rec = w.__sess.find((x) => x.id === one[1])
        if (method === 'POST' && one[2] === '/stop' && rec) { w.__stops.push(one[1]!); Object.assign(rec, { live: false, state: 'stopped', phase: 'done', endedAt: Date.now() }); return json({ ok: true }) }
        if (!one[2]) return json(rec)
        if (one[2] === '/events/stream') return new Response(new ReadableStream({ start() {} }), { status: 200, headers: { 'content-type': 'text/event-stream' } })
        if (one[2] === '/events') return json([])
        if (one[2] === '/setup') return json({ memory: [], hooks: [], rules: [], agents: [], userLoaded: true })
        return json(null)
      }
      return orig(input, init)
    }
  }, { agentId: env.throwaway })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await openSessions(page)

  const panel = page.getByTestId('sessions-panel')
  const active = page.getByTestId('sessions-active')
  const rows = active.locator('[data-active-row]')
  const stops = () => page.evaluate(() => (window as unknown as W).__stops)

  // 7 live sessions: five rows, then "Show all (7)"; needs-you first, then newest activity first
  await expect(rows).toHaveCount(5, { timeout: 15_000 })
  await expect(active.getByTestId('active-more')).toHaveText('Show all (7)')
  await expect(rows.locator('.item-title')).toHaveText(['Charlie needs you', 'Alpha working', 'Bravo idle', 'Echo idle', 'Foxtrot idle'])
  await expect(rows.nth(0).getByTestId('active-chip')).toHaveText('Needs you')
  await expect(rows.nth(1).getByTestId('active-chip')).toHaveText('Working')
  await expect(rows.nth(2).getByTestId('active-chip')).toHaveText('Idle')
  await expect(rows.nth(1)).toContainText('Studio')
  await expect(rows.nth(1)).toContainText('feat/alpha')
  await expect(rows.nth(1)).toContainText('Sonnet')
  await expect(rows.nth(1)).toContainText('1m ago')
  await expect(rows.nth(3)).toContainText('Laptop')
  await expect(panel.getByTestId('sessions-group').locator('[data-session]')).toHaveText([/Hotel history/]) // only history below
  await page.screenshot({ path: `${SHOTS}/top5-${info.project.name}.png` })

  await active.getByTestId('active-more').click()
  await expect(rows).toHaveCount(7)
  await expect(rows.last().getByTestId('active-chip')).toHaveText('Sleeping')
  await expect(rows.last().getByTestId('active-wake')).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/all-${info.project.name}.png` })
  await active.getByTestId('active-more').click()
  await expect(rows).toHaveCount(5)

  // Delete on an idle row ends it with no question; it moves to history
  await rows.nth(2).locator('.ss-row').focus()
  await page.keyboard.press('Delete')
  await expect.poll(stops).toEqual(['s-idle'])
  await expect(active.locator('[data-active-row="s-idle"]')).toHaveCount(0)
  await expect(panel.getByTestId('sessions-group').locator('[data-session="s-idle"]')).toBeVisible()
  await expect(active.getByTestId('active-more')).toHaveText('Show all (6)')

  // Arrow keys move focus; Ctrl+C is not a close key (it stays a copy)
  await active.locator('[data-session="s-ask"]').focus()
  await page.keyboard.press('ArrowDown')
  await expect(active.locator('[data-session="s-work"]')).toBeFocused()
  await page.keyboard.press('Control+c')
  await expect(page.getByTestId('end-confirm')).toHaveCount(0)
  expect(await stops()).toEqual(['s-idle'])

  // A working row asks first (Delete): Esc cancels, Enter confirms
  await active.locator('[data-session="s-work"]').focus()
  await page.keyboard.press('Delete')
  await expect(page.getByRole('alertdialog')).toContainText("End Alpha working? It's in the middle of a turn")
  await page.screenshot({ path: `${SHOTS}/confirm-${info.project.name}.png` })
  await page.keyboard.press('Escape')
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  expect(await stops()).toEqual(['s-idle'])
  await active.locator('[data-session="s-work"]').focus()
  await page.keyboard.press('Delete')
  await page.keyboard.press('Enter')
  await expect.poll(stops).toEqual(['s-idle', 's-work'])
  await expect(active.locator('[data-active-row="s-work"]')).toHaveCount(0)

  // The hover X, and multi-select with Shift-click then "End selected"
  const e = active.locator('[data-active-row="s-e"]')
  await e.hover()
  await e.getByTestId('active-end').click()
  await expect.poll(stops).toEqual(['s-idle', 's-work', 's-e'])
  await active.locator('[data-session="s-f"]').click({ modifiers: ['Shift'] })
  await active.locator('[data-session="s-g"]').click({ modifiers: ['Shift'] })
  await active.getByTestId('active-end-selected').click()
  await expect.poll(stops).toEqual(['s-idle', 's-work', 's-e', 's-f', 's-g'])
  await expect(rows).toHaveCount(2) // Charlie and the sleeping Delta
  await page.screenshot({ path: `${SHOTS}/two-left-${info.project.name}.png` })

  // Clicking a row opens its tab; Details has an End button
  await active.locator('[data-session="s-ask"]').click()
  const tab = page.getByTestId('code-session')
  await expect(tab).toBeVisible()
  const dp = page.getByTestId('code-details')
  if (!(await dp.isVisible())) await tab.getByTestId('ct-details-toggle').click()
  await expect(dp.getByTestId('dp-end')).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/details-${info.project.name}.png` })
  await dp.getByTestId('dp-end').click()
  await expect.poll(stops).toEqual(['s-idle', 's-work', 's-e', 's-f', 's-g', 's-ask'])
})
