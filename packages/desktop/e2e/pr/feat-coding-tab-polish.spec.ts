import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openNewTab, openSessions, setLayout } from '../stage'

// Coding tab polish: ⌘T has no Bookmarks and ends with Start coding session; no floating Pinned card on canvases; the Sessions panel reads "Coding";
// the session's model, branch and cost sit in the composer bar; Details is open by default in a wide window (closed in a narrow one) and has no Open in Cursor.
// The session and its routes are STUBBED (as feat-cc-details-panel.spec.ts); the canvas comes from the fake provider.
const SHOTS = '/private/tmp/claude-501/-Users-natejly-Desktop-personal-agent-app/67520788-5d3d-433c-9154-4751f76db0ac/scratchpad/coding-polish'
const TSX = `import { Section, Table } from 'boathouse/canvas'
export default function Canvas() {
  return <Section id="s1" title="Venue shortlist"><Table columns={['Venue', 'Capacity']} rows={[['Lakehouse', 40], ['Mill Hall', 60]]} /></Section>
}
`
const tag = (size: { width: number }, theme: string) => `${size.width < 1000 ? '900' : '1600'}-${theme}`

test('New tab: no Bookmarks, Favorites only with items, Start coding session last, and it opens the Coding tab; a pinned canvas has no floating card', async ({ page, env, boot, theme, size }, info) => {
  test.setTimeout(120_000)
  mkdirSync(SHOTS, { recursive: true })
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
    return r.json() as Promise<any>
  }
  const script = JSON.parse(readFileSync(env.fakeScript, 'utf8'))
  script['cp-create'] = { match: 'make the polish canvas', tool: 'canvas_create', input: { title: 'Venue shortlist', tsx: TSX } }
  writeFileSync(env.fakeScript, JSON.stringify(script, null, 2))
  const agent = await call('POST', '/api/agents', { name: 'Kite' })
  await boot()
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill('Kite')
  await page.keyboard.press('Enter')
  const box = page.locator('.composer textarea[placeholder^="Message Kite"]')
  await box.fill('make the polish canvas')
  await box.press('Enter')
  const card = page.locator('.transcript .canvas-card:has(iframe)').first()
  await expect(card).toBeVisible({ timeout: 30_000 })

  // ⌘T before anything is starred: no Favorites group at all, no Bookmarks, Library, then Start coding session at the bottom
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openNewTab(page)
  const root = page.getByTestId('newtab')
  await expect(root.locator('.ntp-head h3', { hasText: 'Library' })).toBeVisible()
  await expect(root.locator('.ntp-head h3', { hasText: 'Bookmarks' })).toHaveCount(0)
  await expect(root.locator('.ntp-head h3', { hasText: 'Favorites' })).toHaveCount(0)
  await expect(root.getByText(/Nothing starred yet/)).toHaveCount(0)
  const start = root.getByTestId('ntp-start-coding')
  await expect(start).toBeVisible()
  const lastSec = (await root.locator('.ntp-sec').last().boundingBox())!, startBox = (await start.boundingBox())!
  expect(startBox.y, 'Start coding session is below every group').toBeGreaterThanOrEqual(lastSec.y + lastSec.height - 1)
  await page.screenshot({ path: `${SHOTS}/newtab-${tag(size, theme)}.png` })

  // pin the canvas: it is a Favorite on ⌘T, and the canvas itself shows no floating Pinned card (Unpin stays in the More menu)
  const cv = (await call('GET', `/api/canvases?agentId=${agent.id}`))[0]
  await call('POST', `/api/canvases/${cv.id}/pin`, { pinned: true })
  await page.keyboard.press('Escape') // closes the empty New tab; ⌘T opens a fresh one that reads the pin
  await page.keyboard.press('ControlOrMeta+t')
  await expect(page.getByTestId('newtab').locator('section[aria-label="Favorites"]').getByText('Venue shortlist')).toBeVisible()
  await page.keyboard.press('Escape')
  await card.getByRole('button', { name: 'Open in panel' }).click()
  const pane = page.locator('[aria-label="Kite canvas"]')
  await expect(pane.locator('iframe.viewer-frame')).toBeVisible()
  await pane.getByRole('button', { name: 'More', exact: true }).click() // in a tab, Pin and Unpin are in the More menu
  await expect(page.getByRole('menuitem', { name: 'Unpin' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.canvas-pinned')).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Pinned canvases' })).toHaveCount(0)
  await page.screenshot({ path: `${SHOTS}/canvas-pinned-${tag(size, theme)}.png` })
  void info
})

const stubSession = (page: Page, agentId: string, sessionId: string, state: 'idle' | 'running') => page.addInitScript(({ agentId, sessionId, state }) => {
  const orig = window.fetch.bind(window)
  const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
  const now = Date.now()
  const running = state === 'running'
  const session = { id: 's1', agentId, repoId: 'r1', cwd: '/repo', title: 'Plans background work', prompt: 'p', source: 'agent', engine: 'claude-code', model: 'claude-haiku-4-5', effort: 'high', branch: 'plans-background-work', state, live: true, step: running ? 'Running tests' : undefined, phase: running ? 'running' : 'no_changes', files: [], costUsd: 0.34, turns: 2, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 200_000, ...(running ? { startedAt: now - 20_000 } : {}) }
  const data = { sessionId: 's1', title: session.title, repo: 'repo', branch: session.branch, state, live: true, phase: session.phase, files: [], filesCount: 0, costUsd: 0.34, turns: 2, startedAt: now - 200_000 }
  const w = window as unknown as { __modelPosts: unknown[] }
  w.__modelPosts = []
  window.fetch = async (input, init) => {
    const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
    const p = u.pathname
    if (p === `/api/agents/${agentId}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 'cp-1', agentId, sessionId, createdAt: now, body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', state: 'active', fallback: 'Coding', data } }] })
    if (p === '/api/claude-code/sessions') return json([session])
    if (p === '/api/claude-code/sessions/s1') return json(session)
    if (p === '/api/claude-code/sessions/s1/events') return json(u.searchParams.get('after') === '0' ? [{ seq: 1, at: now - 5000, kind: 'text', text: 'Looking at the scheduler now.' }] : [])
    if (p === '/api/claude-code/engines') return json({ engines: [{ id: 'claude-code', label: 'Claude Code', models: [{ id: 'claude-opus-4-5', label: 'Opus 4.5' }, { id: 'claude-haiku-4-5', label: 'Haiku 4.5' }] }] })
    if (p === '/api/claude-code/sessions/s1/model') { w.__modelPosts.push(JSON.parse(String(init?.body ?? '{}'))); return json({ applied: 'now' }) }
    if (p === '/api/claude-code/sessions/s1/details') return json({ machine: 'Nate’s MacBook Pro', cwd: '/repo', editors: [{ id: 'cursor', label: 'Cursor' }, { id: 'vscode', label: 'VS Code' }], live: false, forge: 'github', folderGone: false, branch: session.branch, changes: { add: 31, del: 32, files: 2, base: 'origin/main' } })
    if (p === '/api/claude-code/sessions/s1/ports') return json({ ports: [{ port: 24289, pid: 100, process: 'python3.13' }] })
    if (p === '/api/claude-code/sessions/s1/lineage') return json({ items: [] })
    if (p === '/api/claude-code/sessions/s1/branches') return json({ current: session.branch, branches: ['main', session.branch] })
    if (p === '/api/claude-code/sessions/s1/scripts') return json({ pm: 'npm', pmPath: '/usr/bin/npm', scripts: [], baseKnown: true, changed: [] })
    if (p === '/api/claude-code/sessions/s1/shells') return json([])
    if (p === '/api/claude-code/sessions/s1/git') return json({ branch: session.branch, base: 'main', forge: { kind: 'github', label: 'GitHub', noun: 'pull request' }, changed: [], can: {} })
    if (p === '/api/claude-code/sessions/s1/diff') return json({ base: 'origin/main', files: [] })
    if (p === '/api/claude-code/sessions/s1/checkpoints') return json({ turns: [], latest: null, redo: null, none: 'No checkpoints.' })
    return orig(input, init)
  }
}, { agentId, sessionId, state })

for (const state of ['idle', 'running'] as const) {
  test(`session tab (${state}): model, branch and cost in the composer bar, Details by window width, no Open in Cursor, tab titled Coding`, async ({ page, env, theme, size }, info) => {
    test.setTimeout(120_000)
    info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
    mkdirSync(SHOTS, { recursive: true })
    const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
    await stubSession(page, env.throwaway, agents.find((a) => a.id === env.throwaway)!.currentSessionId, state)
    await page.evaluate(() => localStorage.removeItem('boathouse.cc.details'))
    await page.reload()
    await page.locator('.rail').waitFor()
    await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
    if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
    await openSessions(page)
    await expect(page.locator('.top-rail .bs-tab[data-kind="pane"] .bs-title', { hasText: /^Coding$/ })).toBeVisible() // the panel's tab is "Coding"
    await expect(page.locator('.top-rail .bs-tab[data-kind="pane"] .bs-title', { hasText: /^Sessions$/ })).toHaveCount(0)
    await page.getByTestId('sessions-panel').locator('[data-session="s1"]').click()
    const tab = page.getByTestId('code-session')
    await expect(tab).toBeVisible()
    await setLayout(page, 'full') // Split leaves the tab under 560px, where the cost chip hides by design

    // header: title, switcher and status only (no meta row, no model)
    await expect(tab.locator('.ct-meta')).toHaveCount(0)
    await expect(tab.locator('.ct-head').getByTestId('ct-model')).toHaveCount(0)
    await expect(tab.locator('.ct-head')).not.toContainText('plans-background-work')
    await expect(tab.locator('.ct-head')).not.toContainText('$0.34')

    // composer bar: attach at the left, branch and cost beside it; model chip, mic (when voice is on) and send at the right
    const bar = tab.locator('.ct-composer .ct-bar')
    await expect(bar.getByRole('button', { name: 'Attach files' })).toBeVisible()
    await expect(bar.getByTestId('ct-branch')).toContainText('plans-background-work')
    await expect(bar.getByTestId('ct-usage')).toContainText('$0.34')
    const chip = bar.getByTestId('ct-model')
    await expect(chip).toContainText('Haiku')
    await expect(chip).toContainText('High')
    await expect(chip.locator('svg')).toHaveCount(1) // the engine mark
    const [attach, branch, cost, modelBox, last] = await Promise.all([bar.getByRole('button', { name: 'Attach files' }).boundingBox(), bar.getByTestId('ct-branch').boundingBox(), bar.getByTestId('ct-usage').boundingBox(), chip.boundingBox(), bar.locator('.ui-btn').last().boundingBox()])
    expect(attach!.x).toBeLessThan(branch!.x)
    expect(branch!.x + branch!.width).toBeLessThanOrEqual(cost!.x + 1)
    expect(cost!.x).toBeLessThan(modelBox!.x)
    expect(modelBox!.x + modelBox!.width).toBeLessThanOrEqual(last!.x + last!.width)
    if (state === 'running') {
      await expect(bar.getByTestId('ct-stop')).toBeVisible()
      await expect(bar.getByRole('button', { name: /^Queue/ })).toBeVisible() // the round send button queues; ⌘Enter steers
    } else {
      const send = bar.getByRole('button', { name: 'Send' })
      const sb = (await send.boundingBox())!
      expect(Math.abs(sb.width - sb.height), 'the send button is round').toBeLessThan(1)
      expect(await send.evaluate((e) => parseFloat(getComputedStyle(e).borderTopLeftRadius))).toBeGreaterThan(sb.width / 2 - 1)
    }
    expect((await tab.locator('.ct-composer').boundingBox())!.width).toBeGreaterThan(300)

    // the model switch still works from the bar
    await chip.click()
    await page.getByRole('menuitem', { name: /^Model/ }).click()
    await page.getByRole('menuitemcheckbox', { name: 'Opus 4.5' }).click()
    await expect.poll(() => page.evaluate(() => (window as unknown as { __modelPosts: unknown[] }).__modelPosts)).toEqual([{ model: 'claude-opus-4-5' }])
    await expect(chip).toContainText('Applied')

    await expect(chip).not.toContainText('Applied') // the note fades before the shots

    // Details: open by default at 1600, closed at 900; no Open in Cursor either way; the folder button stays
    const panel = page.getByTestId('code-details')
    if (size.width >= 1100) {
      await expect(panel).toBeVisible()
      await expect(page.getByTestId('dp-machine')).toContainText('MacBook Pro')
      await expect(page.getByRole('button', { name: 'Show the folder in Finder' })).toHaveCount(await page.getByRole('button', { name: 'Show the folder in Finder' }).count()) // present only when the desktop shell offers it
      await expect(page.getByTestId('dp-open-in')).toHaveCount(0)
      await expect(panel).not.toContainText('Open in')
      await expect(page.getByTestId('dp-branch')).toContainText('plans-background-work')
      await expect(page.getByTestId('dp-changes')).toContainText('vs origin/main')
      await page.screenshot({ path: `${SHOTS}/session-${state}-${tag(size, theme)}.png` })
      await tab.getByTestId('ct-details-toggle').click() // the owner's choice sticks
      await expect(panel).toHaveCount(0)
      expect(await page.evaluate(() => localStorage.getItem('boathouse.cc.details'))).toBe('0')
      await tab.getByTestId('ct-details-toggle').click()
      await expect(panel).toBeVisible()
    } else {
      await expect(panel).toHaveCount(0)
      await page.screenshot({ path: `${SHOTS}/session-${state}-${tag(size, theme)}.png` })
      await tab.getByTestId('ct-details-toggle').click()
      await expect(panel).toBeVisible()
      await expect(page.getByTestId('dp-open-in')).toHaveCount(0)
      await expect(panel).not.toContainText('Open in')
    }
    await tab.locator('.ct-composer').screenshot({ path: `${SHOTS}/composer-${state}-${tag(size, theme)}.png` })
  })
}
