import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test, shownChat, SHOWN_CHAT } from '../fixtures'
import { gotoUrl, openNewTab, openSessionTab } from '../stage'

// Tab strip: a coding session tab shows its provider's logo (Claude, OpenAI) and a short name (title, else repo and branch) with the full title in the tooltip;
// a canvas tab has its own icon; the wake-from-sleep note is not in the transcript. The sessions and their routes are STUBBED; the canvas comes from the fake provider.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/tab-names'
const TSX = `import { Section, Table } from 'boathouse/canvas'
export default function Canvas() {
  return <Section id="s1" title="Venue shortlist"><Table columns={['Venue', 'Capacity']} rows={[['Lakehouse', 40], ['Mill Hall', 60]]} /></Section>
}
`
let srv: Server, port = 0
test.beforeAll(async () => {
  srv = createServer((_, res) => { res.setHeader('content-type', 'text/html'); res.end('<!doctype html><title>Fixture page</title><body>x') })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r)); port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })

const SLEEP = 'The computer was asleep for about 12 min; activity clocks were restarted so it is not counted as silence'

test('coding tabs wear the provider logo and a short name; a canvas tab has its own icon; no sleep note', async ({ page, env, boot, theme, size }, info) => {
  test.setTimeout(150_000)
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
  mkdirSync(SHOTS, { recursive: true })
  const script = JSON.parse(readFileSync(env.fakeScript, 'utf8'))
  script['ti-create'] = { match: 'make the tab canvas', tool: 'canvas_create', input: { title: 'Venue shortlist', tsx: TSX } }
  writeFileSync(env.fakeScript, JSON.stringify(script, null, 2))
  await boot()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  const box = shownChat(page).box.first()
  await box.fill('make the tab canvas')
  await box.press('Enter')
  const card = page.locator(`${SHOWN_CHAT} .transcript .canvas-card:has(iframe)`).first()
  await expect(card).toBeVisible({ timeout: 30_000 })
  await card.getByRole('button', { name: 'Open in new tab' }).click()

  await page.evaluate(({ agentId, sleep }) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const base = { agentId, repoId: 'r1', prompt: 'p', source: 'agent', state: 'idle', live: true, files: [], costUsd: 0, turns: 1, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 9e5, startedAt: now - 9e5 }
    const sessions = [
      { ...base, id: 's1', title: 'survey-map-app-with-a-lon...', cwd: '/Users/me/survey', branch: 'main', engine: 'claude-code', model: 'claude-haiku-4-5' },
      { ...base, id: 's2', title: 'Plans background work', cwd: '/Users/me/app', branch: 'plans-background-work', engine: 'codex', model: 'gpt-5.1-codex' },
      { ...base, id: 's3', title: 'Coding session', cwd: '/Users/me/app/.claude/worktrees/fix-queued-3f9a', branch: 'fix/queued', engine: 'claude-code' },
    ]
    window.fetch = async (input, init) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      const p = u.pathname
      if (p === '/api/claude-code/sessions') return json(sessions)
      const m = /^\/api\/claude-code\/sessions\/(s\d)(\/.*)?$/.exec(p)
      const s = m && sessions.find((x) => x.id === m[1])
      if (s && !m![2]) return json(s)
      if (s && m![2] === '/events') return json(u.searchParams.get('after') === '0' ? [{ seq: 1, at: now - 5000, kind: 'text', text: 'Looking at it now.' }, { seq: 2, at: now - 4000, kind: 'note', text: sleep }] : [])
      if (s && m![2] === '/checkpoints') return json({ turns: [], latest: null, redo: null, none: 'No checkpoints.' })
      return orig(input, init)
    }
  }, { agentId: env.throwaway, sleep: SLEEP })

  for (const id of ['s1', 's2', 's3']) await openSessionTab(page, id)
  await openNewTab(page)
  await gotoUrl(page, `http://127.0.0.1:${port}/`)

  const strip = page.locator('.top-rail')
  const code = strip.locator('.bs-tab[data-kind="code"]')
  await expect(code).toHaveCount(3)
  const s1 = code.nth(0), s2 = code.nth(1), s3 = code.nth(2)
  await expect(s1.locator('.bs-ico [data-testid="provider-logo-claude"]')).toBeVisible()
  await expect(s2.locator('.bs-ico [data-testid="provider-logo-openai"]')).toBeVisible()
  await expect(s3.locator('.bs-ico [data-testid="provider-logo-claude"]')).toBeVisible() // no model: the engine's maker
  await expect(s1.locator('.bs-title')).toHaveText('Survey map app')
  await expect(s2.locator('.bs-title')).toHaveText('Plans background work')
  await expect(s3.locator('.bs-title')).toHaveText('app · fix/queued') // a placeholder title, a worktree folder: the repo and branch
  await expect(s1.locator('.bs-body')).toHaveAttribute('title', /survey-map-app-with-a-lon\.\.\./)
  for (const t of await strip.locator('.bs-tab[data-kind="code"] .bs-title').allTextContents()) expect(t).not.toMatch(/^Coding( session)?$|[0-9a-f]{8}/)
  await expect(strip.locator('.bs-tab[data-kind="canvas"] svg[data-icon="canvas"]')).toBeVisible()
  await expect(strip.locator('.bs-tab[data-kind="canvas"] svg[data-icon="panel"]')).toHaveCount(0)

  await s1.click()
  const tab = page.getByTestId('code-session')
  await expect(tab).toBeVisible()
  await expect(tab.getByText('Looking at it now.')).toBeVisible()
  await expect(tab.getByText(/activity clocks were restarted/)).toHaveCount(0)
  await expect(tab.getByText(/computer was asleep/)).toHaveCount(0)

  await strip.screenshot({ path: `${SHOTS}/strip-${size.width}-${theme}.png` })
  await page.screenshot({ path: `${SHOTS}/page-${size.width}-${theme}.png` })
})
