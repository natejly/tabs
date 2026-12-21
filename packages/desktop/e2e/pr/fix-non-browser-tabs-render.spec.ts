import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, openBotChat, test, SHOWN_CHAT } from '../fixtures'
import { openNewTab, showChat } from '../stage'

// Cmd/Ctrl+T then pick a non-browser target: a Library doc, a canvas, a coding session, the Bot's screen, a terminal.
// Each must render real content (not a blank pane or a "Loading…" spinner) within a few seconds, and keep it after switching away and back.
test.beforeEach(({}, info) => { info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }) })
const TSX = `import { Section } from 'boathouse/canvas'
export default function Canvas() { return <Section id="s" title="Tabcanvas">canvas body text</Section> }
`
const mkRepo = (name: string) => { const d = join(mkdtempSync(join(tmpdir(), 'tab-render-')), name); mkdirSync(d); for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', a, { cwd: d }); return d }

test('every non-browser kind picked from Cmd+T renders real content, and keeps it when switching away and back', async ({ page, env }) => {
  test.setTimeout(240_000)
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
    return r.json() as Promise<any>
  }
  const bot = (await call('GET', '/api/agents')).find((a: { id: string }) => a.id === env.throwaway)
  await call('PATCH', `/api/agents/${bot.id}`, { autonomy: 'careful', skipPermissions: false, autoMode: false })
  await call('POST', '/api/files', { agentId: bot.id, name: 'tabdoc.md', text: '# Tabdoc heading\n\nBody text for the doc.' })
  const repoId = (await call('POST', '/api/claude-code/repos', { path: mkRepo('tab-repo') })).repoId
  writeFileSync(env.fakeScript, JSON.stringify({
    ...JSON.parse(readFileSync(env.fakeScript, 'utf8')),
    'tr-code': { match: 'zz-tr-code', steps: [{ tool: 'tool_search', input: { query: 'code' } }, { tool: 'code', input: { action: 'start', repo: 'tab-repo', prompt: 'Add a farewell file', title: 'Render session', worktree: 'none' } }] },
    'tr-canvas': { match: 'zz-tr-canvas', tool: 'canvas_create', input: { title: 'Tabcanvas', tsx: TSX } },
  }))
  await openBotChat(page, 'Throwaway'); await showChat(page)
  const box = page.locator('.composer textarea[placeholder="Message Throwaway"]')
  const idle = () => expect.poll(async () => (await call('GET', '/api/agents')).find((b: { id: string }) => b.id === bot.id).status, { timeout: 30_000 }).toBe('idle')
  await box.fill('zz-tr-canvas'); await box.press('Enter')
  await expect.poll(async () => (await call('GET', `/api/canvases?agentId=${bot.id}`)).length, { timeout: 30_000 }).toBe(1)
  await idle()
  await box.fill('zz-tr-code'); await box.press('Enter'); const approve = async () => { const b = page.locator(`${SHOWN_CHAT} .approval.pending`).getByRole('button', { name: /^Approve/ }).first(); if (await b.isVisible().catch(() => false)) await b.click({ timeout: 5000 }) }
  await expect.poll(async () => { await approve(); return (await call('GET', '/api/claude-code/sessions')).length }, { timeout: 30_000 }).toBeGreaterThan(0)
  // The chat opens the session tab by itself; close every tab so each pick starts from the New tab alone.
  const closeAll = async () => { for (let i = 0; i < 8 && (await page.locator('.top-rail .bs-tab').count()) > 0; i++) { await page.locator('.top-rail .bs-tab').first().click(); await page.keyboard.press('ControlOrMeta+w') } }
  await closeAll()

  // The owner has visited many Bots: each stays mounted (hidden) for instant switching. They used to hold one EventSource each, which with the window's own stream filled Chromium's 6 connections per origin and starved every other request.
  for (let i = 1; i <= 9; i++) { await page.locator('.rail .rail-bot').nth(i).click(); await page.waitForTimeout(300) }
  await page.locator(`.rail-bot[data-id="${bot.id}"]`).click()
  const apiMs = () => page.evaluate(async ([u, t]) => { const c = new AbortController(); const t0 = performance.now(); setTimeout(() => c.abort(), 6000); try { await fetch(u + '/api/agents', { headers: { authorization: 'Bearer ' + t }, signal: c.signal }); return Math.round(performance.now() - t0) } catch { return 99_999 } }, [env.url, env.token] as const)
  expect(await apiMs(), 'a plain request is answered (no connection slot is held by hidden chats)').toBeLessThan(2000)
  const stuck = (p: Page, kind: string) => p.locator(`.stage-item[data-kind="${kind}"]:not(.kept)`)
  // Every pick: ⌘T, type, click the row; then wait for its real content. `loading` is what must NOT linger.
  const kinds: { name: string; kind: string; query: string; row: string | RegExp; ready: (p: Page) => Promise<void> }[] = [
    { name: 'doc', kind: 'file', query: 'tabdoc', row: 'tabdoc.md', ready: (p) => expect(stuck(p, 'file')).toContainText('Body text for the doc.') },
    { name: 'canvas', kind: 'canvas', query: 'Tabcanvas', row: 'Tabcanvas', ready: (p) => expect(stuck(p, 'canvas').locator('iframe, .canvas-root, .cv-frame').first()).toBeVisible() },
    { name: 'coding session', kind: 'code', query: 'Render session', row: 'Render session', ready: (p) => expect(p.getByTestId('code-session').locator('.ct-title')).toHaveText('Render session') },
    { name: 'screen', kind: 'computer', query: '/comp', row: /Throwaway's computer/, ready: (p) => expect(stuck(p, 'computer')).toBeVisible() },
    { name: 'terminal', kind: 'terminal', query: '', row: 'New terminal', ready: (p) => expect(p.getByTestId('terminal-tab').locator('.xterm')).toBeVisible() },
  ]
  for (const k of kinds) {
    await openNewTab(page)
    const nt = page.getByTestId('newtab')
    if (k.query) await nt.getByRole('combobox').fill(k.query)
    await nt.getByText(k.row, { exact: typeof k.row === 'string' }).first().click({ timeout: 8000 })
    await k.ready(page)
    await expect(stuck(page, k.kind), `${k.name} is not left on a spinner`).not.toContainText(/Loading…|Loading\.\.\./, { timeout: 2000 })
  }
  // Switch away (the Bot's chat) and back through the strip: each is still rendered.
  for (const k of kinds) {
    await page.locator(`.top-rail .bs-tab[data-kind="${k.kind}"]`).first().click()
    await k.ready(page)
  }
  expect(await apiMs()).toBeLessThan(2000)
})
