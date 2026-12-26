import { expect, test } from '../fixtures'
import { shotPath } from '../shot'
import { openSessions } from '../stage'

// The thread list's keys and rows: STUBBED sessions (no engine), so the order is known. Newest first: Alpha, Bravo, Charlie.
type W = { __posts: { path: string; body: unknown }[] }

test('session list: plain rows when narrow, arrows, F2, number jumps, list walking and a row menu', async ({ page, env }) => {
  test.setTimeout(180_000)
  await page.addInitScript(({ agentId }) => {
    const w = window as unknown as W
    w.__posts = []
    const now = Date.now(), m = 60_000
    const base = { agentId, repoId: 'r1', cwd: '/repo', prompt: 'p', source: 'user', origin: 'user', engine: 'claude-code', model: 'claude-sonnet-4-5', files: [], costUsd: 0, turns: 1, tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, state: 'stopped', live: false, phase: 'done' }
    const list = ['Alpha', 'Bravo', 'Charlie'].map((t, i) => ({ ...base, id: `s-${t.toLowerCase()}`, title: t, branch: `feat/${t.toLowerCase()}`, createdAt: now - (i + 1) * m, endedAt: now - (i + 1) * m, ...(i === 0 ? { state: 'idle', live: true, phase: 'ready' } : {}) }))
    list.push({ ...base, id: 's-delta', title: 'Delta', branch: 'feat/delta', createdAt: now - 4 * m, endedAt: now - 4 * m, ...{ prompt: 'Why is the login test failing?', sideOf: { sessionId: 's-alpha', title: 'Alpha', at: now } } })
    const brief = 'Relay: Tabs side chat. The owner opened this side conversation from a coding session.\n\n<prior-transcript>old words</prior-transcript>\n\nQuestion (the owner\'s own words): Why is the login test failing?'
    const orig = window.fetch.bind(window)
    const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } })
    window.fetch = async (input, init) => {
      const p = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href).pathname
      if (p === '/api/claude-code/sessions') return json(list)
      const one = /^\/api\/claude-code\/sessions\/([^/]+)(\/.*)?$/.exec(p)
      const rec = one && list.find((x) => x.id === one[1])
      if (one && rec) {
        if (one[2] === '/attachments') return json({ id: 'att-1', name: 'dropped-note.txt', kind: 'file', size: 5 })
        if ((init?.method ?? 'GET') === 'POST') { w.__posts.push({ path: p, body: init?.body ? JSON.parse(String(init.body)) : null }); return json({ ok: true }) }
        if (!one[2]) return json(rec)
        if (one[2] === '/events/stream') return new Response(new ReadableStream({ start() {} }), { status: 200, headers: { 'content-type': 'text/event-stream' } })
        if (one[2] === '/events') return json(rec.id === 's-delta' ? [{ seq: 1, at: now, kind: 'note', text: brief, from: 'system', first: true }, { seq: 2, at: now, kind: 'note', text: 'Side chat from "Alpha" (session s-alpha). It started from that session\'s record.', from: 'system' }] : [])
        if (one[2] === '/ports') return json({ ports: [] })
        if (one[2] === '/lineage') return json({ items: [] })
        if (one[2] === '/checkpoints') return json({ turns: [], latest: null, redo: null, points: [] })
        if (one[2] === '/linked-prs' || one[2] === '/shells') return json([])
        return json({ points: [] })
      }
      return orig(input, init)
    }
  }, { agentId: env.throwaway })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await openSessions(page)

  const panel = page.locator('.stage-item:not(.kept) .ss').first()
  const row = (t: string) => panel.locator(`.ss-row[data-session="s-${t}"]`)
  await expect(row('alpha')).toBeVisible({ timeout: 15_000 })
  // The same rows at any width: no Active card, no sort row, no status dot on a row
  await expect(page.getByTestId('sessions-active')).toHaveCount(0)
  await expect(panel.getByLabel('Sort sessions by')).toHaveCount(0)
  await expect(row('alpha').locator('.cs-dot')).toBeHidden()
  await expect(row('alpha').locator('.ss-rail-top')).toBeVisible()
  await panel.screenshot({ path: shotPath('session-list', 'list.png') })

  // Up / Down / Home / End move without opening
  await row('alpha').focus()
  await page.keyboard.press('ArrowDown')
  await expect(row('bravo')).toBeFocused()
  await page.keyboard.press('End')
  await expect(row('delta')).toBeFocused()
  await page.keyboard.press('Home')
  await expect(row('alpha')).toBeFocused()
  await expect(page.locator('.ct-crumb')).toHaveCount(0)

  // F2 renames the focused row
  await page.keyboard.press('F2')
  const dlg = page.getByRole('dialog', { name: 'Rename session' })
  await expect(dlg.getByRole('textbox')).toHaveValue('Alpha')
  await page.keyboard.press('Escape')
  await expect(dlg).toHaveCount(0)

  // Held Mod numbers the rows; Mod+2 opens the second one
  await row('alpha').focus()
  const mod = process.platform === 'darwin' ? 'Meta' : 'Control'
  await page.keyboard.down(mod)
  await expect(row('bravo')).toHaveAttribute('data-jump', '2')
  await page.screenshot({ path: shotPath('session-list', 'jump.png') })
  await page.keyboard.press('2')
  await page.keyboard.up(mod)
  const crumb = page.locator('.stage-item:not(.kept) .ct-crumb')
  await expect(crumb).toContainText('Bravo')
  await expect(page.locator('.ss-row[data-jump]')).toHaveCount(0)

  // The list walk, from a session tab
  await page.locator('.stage-item:not(.kept) .ct-head').click({ position: { x: 4, y: 4 } })
  await page.keyboard.press(`${mod}+Alt+ArrowDown`)
  await expect(crumb).toContainText('Charlie')
  await page.keyboard.press(`${mod}+Alt+ArrowUp`)
  await expect(crumb).toContainText('Bravo')

  // With the window to itself the tab draws the list beside the thread, and the walk and jumps use its rows
  await page.keyboard.press(`${mod}+o`)
  await page.locator('.stage-item:not(.kept)').getByTestId('ct-rail-toggle').click() // hidden until the owner shows it
  const rail = page.locator('.stage-item:not(.kept) .ct-threads')
  await expect(rail.locator('.ss-row[data-session="s-bravo"]')).toBeVisible()
  await page.locator('.stage-item:not(.kept) .ct-head').click({ position: { x: 400, y: 4 } })
  await page.keyboard.press(`${mod}+Alt+ArrowDown`)
  await expect(crumb).toContainText('Charlie')
  await page.keyboard.down(mod)
  await expect(page.locator('.stage-item:not(.kept) .ss-row[data-jump="1"]')).toBeVisible()
  await page.keyboard.press('1')
  await page.keyboard.up(mod)
  await expect(crumb).toContainText('Alpha')
  await page.screenshot({ path: shotPath('session-list', 'rail.png') })

  // The row's menu: the link, its own window, move, a new session on the worktree
  await openSessions(page)
  await row('charlie').click({ button: 'right' })
  const menu = page.getByRole('menu').first()
  for (const name of ['Copy link', 'Open in its own window', 'Move to project…', 'New session on this worktree']) await expect(menu.getByRole('menuitem', { name })).toBeVisible()
  await page.screenshot({ path: shotPath('session-list', 'menu.png') })
  await page.evaluate(() => { navigator.clipboard.writeText = async (x: string) => { (window as unknown as { __copied: string }).__copied = x } })
  await menu.getByRole('menuitem', { name: 'Copy link' }).click()
  expect(await page.evaluate(() => (window as unknown as { __copied: string }).__copied)).toBe(`boathouse://thread/${env.throwaway}/s-charlie`)

  // A file dropped on a row opens that session with the file on its message box
  await page.evaluate(() => {
    const row = [...document.querySelectorAll<HTMLElement>('.stage-item:not(.kept) .ss-row[data-session="s-alpha"]')][0]!.closest('li')!
    const dt = new DataTransfer()
    dt.items.add(new File(['hello'], 'dropped-note.txt', { type: 'text/plain' }))
    for (const type of ['dragover', 'drop']) row.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }))
  })
  await expect(crumb).toContainText('Alpha')
  await expect(page.locator('.stage-item:not(.kept) [data-testid="ct-composer"]')).toContainText('dropped-note.txt')


  // A side chat opens on the owner's question; the briefing the agent got is one line that opens
  await openSessions(page)
  await row('delta').click()
  const side = page.locator('.stage-item:not(.kept)')
  await expect(side.locator('.ct-bubble')).toHaveText('Why is the login test failing?')
  await expect(side.getByText('prior-transcript')).toHaveCount(0)
  await expect(side.getByText('Side chat from')).toHaveCount(0)
  await side.getByRole('button', { name: 'Started from Alpha' }).click()
  await expect(side.getByTestId('ct-side-brief')).toContainText('<prior-transcript>')
  await page.screenshot({ path: shotPath('session-list', 'side.png') })
})

