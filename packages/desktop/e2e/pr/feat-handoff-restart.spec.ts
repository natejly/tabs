import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { shotPath } from '../shot'
import { openSessions } from '../stage'

// A coding session a restart cut off says so in its transcript and offers Resume there; its row offers to continue it on another computer, and says how when none is linked.

async function stub(page: Page, agentId: string) {
  await page.addInitScript(({ agentId }) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const w = window as unknown as { __resumed: number }
    w.__resumed = 0
    const ev = (seq: number, e: Record<string, unknown>) => ({ seq, at: now - 100_000 + seq * 1000, ...e })
    const all = [
      ev(1, { kind: 'note', text: 'Owner: add the export button', from: 'owner', first: true }),
      ev(2, { kind: 'text', text: 'I will add it to the toolbar and run the tests.' }),
      ev(3, { kind: 'tool_use', id: 't1', name: 'Bash', input: { command: 'pnpm test' } }),
      ev(4, { kind: 'tool_result', toolUseId: 't1', tail: 'Cut off by a restart', isError: true }),
      ev(5, { kind: 'status', state: 'idle' }),
      ev(6, { kind: 'note', text: 'Interrupted by a restart: Resume continues it', from: 'system' }),
    ]
    const session = () => ({ id: 'h1', agentId, repoId: 'r1', cwd: '/repo/wt', title: 'Export button', prompt: 'p', source: 'user', engine: 'claude-code', model: 'claude-sonnet-4-5', branch: 'export', state: 'idle', live: false, phase: 'ready', files: [], costUsd: 0, turns: 1, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 200_000, startedAt: now - 60_000 })
    window.fetch = async (input, init) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      const p = u.pathname
      if (p === '/api/claude-code/sessions') return json([session()])
      if (p === '/api/claude-code/sessions/h1') return json(session())
      if (p === '/api/claude-code/sessions/h1/resume') { w.__resumed++; return json({ ok: true }) }
      if (p === '/api/claude-code/sessions/h1/events/stream') return new Response(new ReadableStream<Uint8Array>({ start() { /* stays open */ } }), { headers: { 'content-type': 'text/event-stream' } })
      if (p === '/api/claude-code/sessions/h1/events') return json(all.filter((e) => e.seq > Number(u.searchParams.get('after') ?? 0)))
      if (p === '/api/claude-code/machines') return json({ machines: [{ id: 'server', label: 'This computer', platform: 'linux', online: true, server: true, canRun: true }], defaultId: 'server' })
      if (p === '/api/claude-code/engines' || p === '/api/claude-code/handoff/engines') return json({ engines: [{ id: 'claude-code', label: 'Claude Code', models: [], enforcesAsk: true }] })
      return orig(input, init)
    }
  }, { agentId })
}

test.beforeEach(async ({ page, env }, info) => { info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }); await stub(page, env.throwaway); await page.reload() })

test('a cut-off session offers Resume in its transcript, and its row can continue it on another computer', async ({ page, env }, info) => {
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await openSessions(page)
  const row = page.getByTestId('sessions-panel').locator('[data-session="h1"]')
  await row.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Continue on another computer…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Continue on…' })
  await expect(dialog.getByTestId('ct-move-none')).toHaveText(/No other computer is linked yet/)
  await expect(dialog.getByRole('button', { name: 'Continue', exact: true })).toBeDisabled()
  await expect(dialog.getByTestId('ct-move-link')).toBeVisible()
  await page.screenshot({ path: shotPath('feat-handoff-restart', `${info.project.name}-continue.png`) })
  await dialog.getByRole('button', { name: 'Cancel' }).click()

  await row.click()
  const tab = page.getByTestId('code-session').last()
  const cut = tab.getByTestId('ct-divider').filter({ hasText: 'Interrupted by a restart' })
  await expect(cut).toBeVisible()
  await page.screenshot({ path: shotPath('feat-handoff-restart', `${info.project.name}-cut.png`) })
  await cut.getByTestId('ct-divider-continue').click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { __resumed: number }).__resumed)).toBe(1)
})
