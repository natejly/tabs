import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { Locator, Page } from '@playwright/test'
import { expect, openBotChat, test, SHOWN_CHAT } from '../fixtures'
import { devOn } from '../devMode'
import { openNewTab, openSessions } from '../stage'

// Owner report: "everything turns grey even if a single message is queued". One queued message must mute exactly that one bubble:
// every earlier owner bubble, every assistant row, the composer and the page around them stay at full opacity, live and after a reload.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/queued-all-grey'
const TAG = process.env.QA_SHOT_TAG ?? 'build'

/** Every element under `root` (the timeline's own dim timings aside) whose own opacity is below 1, plus any ancestor of `root` up to <html> that fades it (a muted container would grey everything under it). */
async function faded(root: Locator): Promise<string[]> {
  return root.evaluate((el) => {
    const out: string[] = []
    const name = (e: Element) => `${e.tagName.toLowerCase()}${e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).join('.') : ''}`
    for (let a: Element | null = el; a; a = a.parentElement) if (parseFloat(getComputedStyle(a).opacity) < 1) out.push(`ancestor ${name(a)}`)
    for (const e of el.querySelectorAll('*')) if (parseFloat(getComputedStyle(e).opacity) < 0.99 && !e.closest('.queued, .presence, .tl-row, [class*="tl-"]') && !e.closest('[aria-hidden="true"], svg, .sr-only') && (e as HTMLElement).offsetParent !== null && (e.textContent ?? '').trim()) out.push(`${name(e)} "${(e.textContent ?? '').trim().slice(0, 30)}"`)
    return out
  })
}

async function stub(page: Page, agentId: string, state: 'running' | 'queued') {
  await page.addInitScript(({ agentId, state }) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const w = window as unknown as { __push: (e: object) => void }
    const ev = (seq: number, e: Record<string, unknown>) => ({ seq, at: now - 100_000 + seq * 1000, ...e })
    // A real mid-turn log: a first task, replies and tools, an owner steer already taken up, and a tool still running.
    const all: Record<string, unknown>[] = [
      ev(1, { kind: 'status', state }), ev(2, { kind: 'note', text: 'Owner: first task', from: 'owner', first: true }),
      ev(3, { kind: 'text', text: 'Reading the repo first.' }), ev(4, { kind: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/repo/a.ts' } }), ev(5, { kind: 'tool_result', toolUseId: 't1', tail: 'ok', isError: false }),
      ev(6, { kind: 'note', text: 'Owner: also use tabs', from: 'owner' }), ev(7, { kind: 'text', text: 'Using tabs from here on.' }),
      ev(8, { kind: 'tool_use', id: 't2', name: 'Bash', input: { command: 'pnpm build' } }),
    ]
    for (const e of JSON.parse(sessionStorage.getItem('g1all') ?? '[]')) all.push(e) // the "server" log survives a page reload
    let ctl: ReadableStreamDefaultController<Uint8Array> | null = null
    const enc = new TextEncoder()
    w.__push = (e) => { all.push(e as Record<string, unknown>); sessionStorage.setItem('g1all', JSON.stringify(all.filter((x) => (x.seq as number) > 8))); ctl?.enqueue(enc.encode(`event: ev\ndata: ${JSON.stringify(e)}\n\n`)) }
    const session = () => ({ id: 'g1', agentId, repoId: 'r1', cwd: '/repo', title: 'Grey run', prompt: 'p', source: 'agent', engine: 'claude-code', model: 'claude-sonnet-4-5', branch: 'b', state, live: state === 'running', phase: 'running', step: 'Working', files: [], costUsd: 0, turns: 1, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 200_000, startedAt: now - 60_000, queued: all.some((e) => /\(queued\)/.test(String(e.text))) && !all.some((e) => e.kind === 'queue') ? 1 : 0 })
    window.fetch = async (input, init) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      const p = u.pathname
      if (p === '/api/claude-code/sessions') return json([session()])
      if (p === '/api/claude-code/sessions/g1') return json(session())
      if (p === '/api/claude-code/sessions/g1/events/stream') return new Response(new ReadableStream<Uint8Array>({ start(c) { ctl = c } }), { headers: { 'content-type': 'text/event-stream' } })
      if (p === '/api/claude-code/sessions/g1/events') return json(all.filter((e) => (e.seq as number) > Number(u.searchParams.get('after') ?? 0)))
      return orig(input, init)
    }
  }, { agentId, state })
}

async function openRun(page: Page, env: { throwaway: string }): Promise<Locator> {
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="g1"]').click()
  const tab = page.getByTestId('code-session').last()
  await expect(tab).toBeVisible()
  await expect(tab.getByText('Using tabs from here on.')).toBeVisible()
  return tab
}

for (const state of ['running', 'queued'] as const) {
  test.describe(`Claude Code tab, session ${state}`, () => {
    test.beforeEach(async ({ page, env }, info) => { info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }); mkdirSync(SHOTS, { recursive: true }); await stub(page, env.throwaway, state); await page.reload() })

    test('one queued message mutes only its own bubble, live and after a reload', async ({ page, env, theme }) => {
      const tab = await openRun(page, env)
      const queued = tab.locator('.ct-bubble.queued')
      await expect(queued).toHaveCount(0)
      await page.evaluate(() => (window as unknown as { __push(e: object): void }).__push({ seq: 9, at: Date.now(), kind: 'note', text: 'Owner (queued): one more thing', from: 'owner' }))
      await expect(tab.locator('.ct-bubble', { hasText: 'one more thing' })).toHaveClass(/queued/)
      const check = async () => {
        await expect(queued).toHaveCount(1) // exactly one muted bubble
        for (const t of ['first task', 'also use tabs']) await expect(tab.locator('.ct-bubble', { hasText: t })).not.toHaveClass(/queued/) // earlier owner bubbles stay normal
        expect(await faded(tab), 'no other element or container is faded').toEqual([])
        expect(await tab.locator('.ct-bubble').evaluateAll((els) => els.map((e) => getComputedStyle(e).opacity))).toEqual(['1', '1', '0.55'])
      }
      await check()
      await page.screenshot({ path: `${SHOTS}/code-${state}-${TAG}-${theme}.png` })
      // Switching away and back keeps the log the tab had read (viewKeep): still exactly the one muted bubble.
      await openNewTab(page)
      await expect(page.getByTestId('code-session')).toHaveCount(0)
      await page.locator('.bs-tab[data-kind="code"] .bs-body').first().click()
      await expect(tab).toBeVisible()
      await check()
      // The server delivers it while the tab is away: coming back catches up and shows it normal.
      await openNewTab(page)
      await expect(page.getByTestId('code-session')).toHaveCount(0)
      await page.evaluate(() => (window as unknown as { __push(e: object): void }).__push({ seq: 10, at: Date.now(), kind: 'queue', count: 1, state: 'sent' }))
      await page.locator('.bs-tab[data-kind="code"] .bs-body').first().click()
      await expect(tab).toBeVisible()
      await expect(tab.locator('.ct-bubble.queued')).toHaveCount(0, { timeout: 10_000 })
      await page.evaluate(() => (window as unknown as { __push(e: object): void }).__push({ seq: 11, at: Date.now(), kind: 'note', text: 'Owner (queued): and a last one', from: 'owner' }))
      await expect(tab.locator('.ct-bubble.queued')).toHaveCount(1)
      await page.reload() // the server's log is the truth: the same single bubble comes back muted
      const again = await openRun(page, env)
      await expect(again.locator('.ct-bubble.queued')).toHaveCount(1)
      expect(await faded(again)).toEqual([])
      await expect(again.locator('.ct-bubble', { hasText: 'a last one' })).toHaveClass(/queued/)
      await page.evaluate(() => (window as unknown as { __push(e: object): void }).__push({ seq: 12, at: Date.now(), kind: 'queue', count: 1, state: 'sent' }))
      await expect(again.locator('.ct-bubble.queued')).toHaveCount(0) // taken up: normal again
    })
  })
}

test.describe('Bot chat', () => {
  let before = ''
  test.beforeEach(async ({ env }) => { before = readFileSync(env.fakeScript, 'utf8'); writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), 'qag-slow': { match: 'qag slow calendar', tool: 'calendar_list', input: {}, reply: 'qag slow reply finished', holdMs: 12_000 } }, null, 2)); mkdirSync(SHOTS, { recursive: true }) })
  test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

  test('one queued message mutes only itself, also after a reload; earlier bubbles and every reply stay normal', async ({ page, theme }) => {
    test.setTimeout(120_000)
    await devOn(page) // Alt+Enter queues; Enter steers
    await openBotChat(page, 'Bot 11')
    const box = page.getByRole('textbox', { name: 'Message' })
    const user = (t: string) => page.locator(`${SHOWN_CHAT} .bubble.user`, { hasText: t }).last()
    for (const t of ['qag plain one', 'qag plain two']) { await box.fill(t); await box.press('Enter'); await expect(page.getByText(t)).toHaveCount(2) } // two answered exchanges above
    await box.fill('qag slow calendar'); await box.press('Enter')
    await box.fill('qag the queued one'); await box.press('Alt+Enter')
    await expect(user('qag the queued one')).toHaveClass(/queued/)
    const check = async () => {
      await expect(page.locator(`${SHOWN_CHAT} .bubble.user.queued`)).toHaveCount(1)
      for (const t of ['qag plain one', 'qag plain two', 'qag slow calendar']) await expect(user(t)).not.toHaveClass(/queued/)
      await expect.poll(() => page.locator(`${SHOWN_CHAT} .bubble`).evaluateAll((els) => els.filter((e) => !e.classList.contains('queued') && getComputedStyle(e).opacity !== '1').map((e) => getComputedStyle(e).opacity + ' ' + e.className + ' ' + (e.textContent ?? '').slice(0, 30)))).toEqual([])
      expect(await faded(page.locator('.chat-stage').first()), 'no reply, container or composer is faded').toEqual([])
    }
    await check()
    await page.screenshot({ path: `${SHOTS}/chat-${TAG}-${theme}.png` })
    await page.reload()
    await expect(user('qag the queued one')).toBeVisible()
    await page.waitForTimeout(500)
    await page.screenshot({ path: `${SHOTS}/chat-reloaded-${TAG}-${theme}.png` })
    await check() // the mute is the server's flag on that entry, not client memory
    await expect(page.getByText('qag slow reply finished')).toBeVisible({ timeout: 60_000 })
    await expect(page.locator(`${SHOWN_CHAT} .bubble.user.queued`)).toHaveCount(0, { timeout: 60_000 })
  })
})
