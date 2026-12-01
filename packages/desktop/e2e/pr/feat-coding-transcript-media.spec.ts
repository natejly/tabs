import { mkdirSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openSessions } from '../stage'

// Coding transcript: a Read of an image shows a thumbnail that opens a lightbox (Esc closes, arrows move between pictures), and a folded tool group is one summary line.
// The session, its events and the pictures are stubbed at fetch. Shots go to /tmp/feat-coding-transcript-media/.
const OUT = '/tmp/feat-coding-transcript-media'
mkdirSync(OUT, { recursive: true })

test.beforeEach(({}, info) => { info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }) })

async function stub(page: Page, agentId: string, sessionId: string) {
  await page.addInitScript(({ agentId, sessionId }) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    const svg = (c: string) => new Response(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><rect width="1200" height="800" fill="${c}"/><circle cx="600" cy="400" r="200" fill="white"/></svg>`, { headers: { 'content-type': 'image/svg+xml' } })
    const now = Date.now()
    const s = { id: 's1', agentId, repoId: 'r1', cwd: '/repo', title: 'Look at screenshots', prompt: 'p', source: 'agent', engine: 'claude-code', model: 'claude-sonnet-4-5', branch: 'b', costUsd: 0.1, turns: 1, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 200_000, files: [], state: 'idle', live: false, phase: 'ready', result: { at: now, base: 'origin/main', branch: 'b', commitsAhead: 0, filesChanged: 0, insertions: 0, deletions: 0, dirty: false } }
    const img = (id: string, name: string) => ({ id, name, kind: 'image', mime: 'image/png', size: 100 })
    const e = [
      { kind: 'note', text: 'Owner: look', from: 'owner', first: true },
      { kind: 'tool_use', id: 'r1', name: 'Read', input: { file_path: '/repo/shots/after-composer-900-dark.png' } },
      { kind: 'tool_result', toolUseId: 'r1', tail: '', isError: false, images: [img('aaaa.png', 'after-composer-900-dark.png')] },
      { kind: 'tool_use', id: 'r2', name: 'Read', input: { file_path: '/repo/src/greeting.ts', offset: 10, limit: 40 } },
      { kind: 'tool_result', toolUseId: 'r2', tail: 'export const greet = 1', isError: false },
      { kind: 'tool_use', id: 'r3', name: 'Read', input: { file_path: '/repo/shots/before.png' } },
      { kind: 'tool_result', toolUseId: 'r3', tail: '', isError: false, images: [img('bbbb.png', 'before.png')] },
      { kind: 'tool_use', id: 'c1', name: 'Bash', input: { command: 'pnpm test --filter greeting\nsecond line', description: 'Run the greeting tests' } },
      { kind: 'tool_result', toolUseId: 'c1', tail: 'ok', isError: false },
      { kind: 'text', text: 'Both screenshots look right.' },
      { kind: 'result', costUsd: 0.1, turns: 1, durationMs: 9000, subtype: 'success' },
    ].map((x, i) => ({ seq: i + 1, at: now - 100_000 + i * 2000, ...x }))
    window.fetch = async (input, init) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      const p = u.pathname
      if (p === `/api/agents/${agentId}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 'm-1', agentId, sessionId, createdAt: now, body: { kind: 'notice', text: 'Stubbed' } }], hasMore: false })
      if (p === '/api/claude-code/sessions') return json([s])
      const t = /\/tool-images\/(aaaa|bbbb)\.png$/.exec(p)
      if (t) return svg(t[1] === 'aaaa' ? '#2a5ac8' : '#c85a28')
      const m = /^\/api\/claude-code\/sessions\/s1(\/.*)?$/.exec(p)
      if (m) {
        const rest = m[1] ?? ''
        if (rest === '') return json(s)
        if (rest === '/events') return json(e.filter((x) => x.seq > Number(u.searchParams.get('after') ?? 0)))
        if (rest === '/rewind-points') return json({ points: [] })
        if (rest === '/details') return json({ machine: 'Mac', cwd: '/repo', editors: [], live: false })
        if (rest === '/diff') return json({ base: 'origin/main', files: [] })
        if (rest === '/git') return json({ branch: 'b', base: 'main', forge: { kind: 'github', label: 'GitHub', noun: 'pull request' }, changed: [], can: {} })
        if (/^\/(ports|shells|scripts|lineage|branches)$/.test(rest)) return json(rest === '/ports' ? { ports: [] } : rest === '/lineage' ? { items: [] } : rest === '/scripts' ? { pm: 'npm', scripts: [], baseKnown: true, changed: [] } : rest === '/branches' ? { current: 'b', branches: ['main'] } : [])
      }
      return orig(input, init)
    }
  }, { agentId, sessionId })
}

test('a Read of a picture opens a lightbox; Esc closes; arrows move; a folded group is one summary line', async ({ page, env }) => {
  test.setTimeout(90_000)
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  await stub(page, env.throwaway, agents.find((a) => a.id === env.throwaway)!.currentSessionId)
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s1"]').click()
  const tab = page.getByTestId('code-session').last()
  await expect(tab).toBeVisible()
  // the turn's work is folded under "Worked for": open it
  await expect(tab.locator('.tl-foldbtn, .tl-group').first()).toBeVisible()
  const fold = tab.locator('.tl-foldbtn')
  if (await fold.count()) await fold.first().click()
  const group = tab.locator('.tl-group').first()
  await expect(group.locator('.tl-row').first()).toContainText(/Read 3 files and ran 1 command/)
  const thumbs = tab.locator('img[data-testid="tl-thumb"]')
  await expect(thumbs).toHaveCount(2) // pictures stay visible while the group is folded
  const box = await thumbs.first().boundingBox()
  expect(box!.height).toBeGreaterThanOrEqual(70) // a compact strip, not full size
  expect(box!.height).toBeLessThanOrEqual(96)
  await expect(thumbs.first()).toHaveAttribute('alt', 'after-composer-900-dark.png')
  await page.screenshot({ path: `${OUT}/1-folded-group-thumbs.png` })

  await tab.locator('.tl-imgbtn').first().focus()
  await page.keyboard.press('Enter') // keyboard opens it
  const lb = page.getByTestId('cc-lightbox')
  await expect(lb).toBeVisible()
  const full = page.getByTestId('cc-lightbox-img')
  await expect(full).toBeVisible()
  const fb = await full.boundingBox()
  expect(fb!.width).toBeGreaterThan(box!.width)
  await page.waitForTimeout(300)
  await page.screenshot({ path: `${OUT}/2-lightbox-first.png` })
  await page.keyboard.press('ArrowRight')
  await expect(lb).toContainText('before.png (2 of 2)')
  await page.waitForTimeout(300)
  await page.screenshot({ path: `${OUT}/3-lightbox-second.png` })
  await page.keyboard.press('ArrowLeft')
  await expect(lb).toContainText('after-composer-900-dark.png (1 of 2)')
  await page.keyboard.press('Escape')
  await expect(lb).toHaveCount(0)
  await tab.locator('.tl-imgbtn').nth(1).click() // a click opens at that picture
  await expect(lb).toContainText('before.png')
  await page.mouse.click(5, 300) // outside the picture
  await expect(lb).toHaveCount(0)

  await group.locator('.tl-row').first().click() // expanded: one-line rows, verb + target
  const rows = group.locator('.tl-list .tl-row')
  await expect(rows.first()).toContainText('Read after-composer-900-dark.png')
  await expect(rows.nth(1)).toContainText('lines 10')
  await expect(rows.nth(3)).toContainText('Run the greeting tests')
  await expect(rows.nth(3)).not.toContainText('Ran Run')
  expect((await group.locator('.tl-list img[data-testid="tl-thumb"]').first().boundingBox())!.height).toBeLessThanOrEqual(201)
  await rows.nth(1).click()
  await expect(group.locator('.tl-body .tl-base')).toContainText('greeting.ts')
  await page.screenshot({ path: `${OUT}/4-expanded-rows.png` })
})
