import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openSessions, setLayout } from '../stage'

// The Bot chat has no tick rail (the coding session keeps its turn rail), and a rounded corner never touches another: where the chat and the Stage meet their facing corners are square.
test.beforeEach(({}, info) => { info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }) })

async function boot(page: Page, env: { throwaway: string }) {
  await page.addInitScript(({ agentId }) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } })
    const now = Date.now(), t = (k: number) => now - k * 1000
    const repo = { id: 'r1', label: 'server', path: '/repo', base: 'main' }
    const s1 = { id: 's1', title: 'Add greeting helper', state: 'done', engine: 'claude-code', model: 'claude-sonnet-4-5', agentId, repoId: 'r1', cwd: '/repo', prompt: 'p', source: 'agent', files: [], costUsd: 0, turns: 3, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, live: false, createdAt: t(300), startedAt: t(300), endedAt: t(200), control: { holder: 'owner', since: now } }
    const events = [1, 2, 3, 4].flatMap((n) => [{ kind: 'note', text: `Owner: step ${n}`, from: 'owner' }, { kind: 'text', text: `Did step ${n}.` }, { kind: 'result', costUsd: 0.1, turns: 1, durationMs: 1000, subtype: 'success' }]).map((e: any, i: number) => ({ seq: i + 1, at: t(200 - i), ...e }))
    window.fetch = async (input: any, init?: any) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      const p = u.pathname
      if (p === '/api/claude-code/sessions') return json([s1])
      const m = /^\/api\/claude-code\/sessions\/s1(?:\/(\w+))?/.exec(p)
      if (m) {
        if (!m[1]) return json(s1)
        if (m[1] === 'events') return json(events.filter((e) => e.seq > Number(u.searchParams.get('after') ?? 0)))
        if (m[1] === 'diff') return json({ base: 'origin/main', files: [] })
      }
      const r = await orig(input, init)
      if (p === '/api/claude-code/config' && r.ok) { const c = await r.json(); return json({ ...c, repos: [repo] }) }
      return r
    }
  }, { agentId: env.throwaway })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await openSessions(page)
}
const radii = (page: Page, sel: string) => page.locator(sel).first().evaluate((e) => { const s = getComputedStyle(e); return { tl: s.borderTopLeftRadius, tr: s.borderTopRightRadius, bl: s.borderBottomLeftRadius, br: s.borderBottomRightRadius } })

test('no tick rail in the Bot chat; the coding session has one; facing corners are square', async ({ page, env }, info) => {
  await boot(page, env)
  await expect(page.locator('.qrail')).toHaveCount(0)

  await setLayout(page, 'split')
  const panel = page.getByTestId('sessions-panel')
  if (!info.project.name.startsWith('large')) await page.keyboard.press('Escape') // the drawer chat covers the Stage in a small window
  await panel.locator('[data-session="s1"]').click()
  const tab = page.getByTestId('code-session').filter({ visible: true })
  await expect(tab.locator('.ct-scroll')).toContainText('Did step 4', { timeout: 15_000 })
  await expect(tab.getByTestId('ct-rail')).toBeVisible()
  await expect(tab.getByTestId('ct-rail-mark')).toHaveCount(4)
  await expect(tab.locator('.ct-rail-mark.on')).toHaveCount(1)
  await tab.getByTestId('ct-rail-mark').nth(1).click()
  await expect(tab.locator('.ct-rail-mark').nth(1)).toHaveClass(/\bon\b/)
  await page.mouse.move(5, 5)
  await expect(page.locator('.qrail')).toHaveCount(0)
  await page.screenshot({ path: info.outputPath('coding.png') })

  if (info.project.name.startsWith('large')) { // a small window floats the chat over the Stage: no two panes meet
    const side = await page.locator('.chat-stage').getAttribute('data-side')
    const chat = await radii(page, '.cs-chat:not(.strip)'), stage = await radii(page, '.chat-stage .stage')
    const [cFace, sFace] = side === 'left' ? [[chat.tl, chat.bl], [stage.tr, stage.br]] : [[chat.tr, chat.br], [stage.tl, stage.bl]]
    expect([...cFace, ...sFace]).toEqual(['0px', '0px', '0px', '0px'])
    const [cOuter, sOuter] = side === 'left' ? [[chat.tr, chat.br], [stage.tl, stage.bl]] : [[chat.tl, chat.bl], [stage.tr, stage.br]]
    for (const r of [...cOuter, ...sOuter]) expect(parseFloat(r)).toBeGreaterThan(0)
  }
})
