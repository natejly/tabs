import { mkdirSync } from 'node:fs'
import { expect, test } from '../fixtures'
import { openSessions } from '../stage'

// Ending sessions from the list: STUBBED sessions and routes (no real Claude Code), so the list is deterministic. A stop POST flips the stubbed record to stopped, as the server would.
const SHOTS = 'test-results/screenshots/end-sessions'
type W = { __stops: string[]; __sess: Record<string, unknown>[] }

test('ending sessions: the Delete key, the row menu, a selection and Details', async ({ page, env }, info) => {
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
  const row = (id: string) => panel.locator(`.ss-row[data-session="${id}"]`)
  const stops = () => page.evaluate(() => (window as unknown as W).__stops)
  await expect(row('s-idle')).toBeVisible({ timeout: 15_000 })

  // Delete on an idle row ends it with no question
  await row('s-idle').focus()
  await page.keyboard.press('Delete')
  await expect.poll(stops).toEqual(['s-idle'])

  // A working row asks first: Esc cancels, Enter confirms
  await row('s-work').focus()
  await page.keyboard.press('Delete')
  await expect(page.getByRole('alertdialog')).toContainText("End Alpha working? It's in the middle of a turn")
  await page.screenshot({ path: `${SHOTS}/confirm-${info.project.name}.png` })
  await page.keyboard.press('Escape')
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  expect(await stops()).toEqual(['s-idle'])
  await row('s-work').focus()
  await page.keyboard.press('Delete')
  await page.keyboard.press('Enter')
  await expect.poll(stops).toEqual(['s-idle', 's-work'])

  // The row menu ends one, and a Ctrl/Cmd-click selection ends together
  await row('s-e').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'End session' }).click()
  await expect.poll(stops).toEqual(['s-idle', 's-work', 's-e'])
  await row('s-f').click({ modifiers: ['ControlOrMeta'] })
  await row('s-g').click({ modifiers: ['ControlOrMeta'] })
  await row('s-g').click({ button: 'right' })
  await page.getByRole('menuitem', { name: /^End sessions/ }).click()
  await expect.poll(stops).toEqual(['s-idle', 's-work', 's-e', 's-f', 's-g'])

  // Clicking a row opens its tab; Details has an End button
  await row('s-ask').click()
  const tab = page.getByTestId('code-session')
  await expect(tab).toBeVisible()
  const dp = page.getByTestId('code-details')
  if (!(await dp.isVisible())) await tab.getByTestId('ct-details-toggle').click()
  await expect(dp.getByTestId('dp-end')).toBeVisible()
  await dp.getByTestId('dp-end').click()
  await expect.poll(stops).toEqual(['s-idle', 's-work', 's-e', 's-f', 's-g', 's-ask'])
})
