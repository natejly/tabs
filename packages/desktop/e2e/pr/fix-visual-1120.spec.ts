import { mkdirSync, mkdtempSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { gotoUrl, openSessions, toggleFull } from '../stage'

// fix/visual-1120: a downloaded file opened "in browser" has its own chip in the strip; a very long Bot name truncates (pill and toolbar chip); the chat window's expand button never covers
// the first bubble; /help in a session runs and clears the box; the start page's attach strip does not move the composer.
const OUT = process.env.SHOT_DIR ?? '/Users/natejly/Desktop/personal-agent/qa-overnight/visual-1120/after'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
test.use({ keys: false })
test.beforeAll(() => mkdirSync(OUT, { recursive: true }))

let srv: Server, port = 0
const PDF = Buffer.from('%PDF-1.1\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n4 0 obj<</Length 44>>stream\nBT /F1 24 Tf 40 100 Td (Hello PDF) Tj ET\nendstream\nendobj\n5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R/Size 6>>\n%%EOF')
test.beforeAll(async () => {
  srv = createServer((req, res) => {
    const p = (req.url ?? '/').split('?')[0]!
    if (p === '/doc.pdf') { res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="sample.pdf"' }); return void res.end(PDF) }
    if (p === '/note.txt') { res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="note.txt"' }); return void res.end('Some downloaded text\nline two\n') }
    res.setHeader('content-type', 'text/html')
    res.end('<!doctype html><title>QA Page</title><body style="margin:0;font:20px sans-serif;background:#eef"><h1 style="margin:12px">QA Page</h1><a id="pdf" href="/doc.pdf">pdf</a> <a id="txt" href="/note.txt">txt</a><br><button id="b" style="margin:12px;padding:12px 24px;font-size:20px">Sign in</button>')
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })

const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.status === 204 ? null : r.json() as Promise<any>
}
const ENGINES = [{ id: 'claude-code', label: 'Claude Code', ready: true, decides: false, models: [{ id: 'default', label: 'Default', isDefault: true }] }]
const shotter = (page: Page, vp: { width: number }, theme: string) => (n: string) => page.screenshot({ path: `${OUT}/${vp.width > 1000 ? 'large' : 'small'}-${theme}-${n}.png` })
const box = (page: Page, sel: string) => page.locator(sel).first().evaluate((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, r: r.right, b: r.bottom } })

async function codeSession(page: Page, env: any) {
  const agents = await call(env, 'GET', '/api/agents') as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  await page.addInitScript(({ agentId, sessionId }: any) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } })
    const now = Date.now(), t = (k: number) => now - k * 1000
    const ev: any[] = [
      { kind: 'text', text: 'I will add a greeting helper with a default name, then cover it with a test.' },
      { kind: 'tool_use', id: 'r1', name: 'Read', input: { file_path: 'src/greeting.ts' } }, { kind: 'tool_result', toolUseId: 'r1', tail: '', isError: false },
      { kind: 'tool_use', id: 'e1', name: 'Edit', input: { file_path: 'src/greeting.ts' } }, { kind: 'tool_result', toolUseId: 'e1', tail: '', isError: false },
      { kind: 'text', text: 'Done. The helper is **trim**med:\n\n```ts\nreturn hello.trim()\n```\n\nAnd a list:\n- one\n- two' },
      { kind: 'result', costUsd: 0.42, turns: 1, durationMs: 90000, subtype: 'success' },
      { kind: 'note', text: 'Owner: also export a farewell helper', from: 'owner' },
    ].map((e, i) => ({ seq: i + 1, at: t(200 - i), ...e }))
    const session = { id: 's1', agentId, repoId: 'r1', cwd: '/repo', title: 'Add greeting helper', prompt: 'p', source: 'agent', engine: 'claude-code', model: 'claude-sonnet-4-5', branch: 'cc/add-greeting-helper', state: 'running', live: true, step: 'Running tests', files: ['src/greeting.ts', 'src/greeting.test.ts'], costUsd: 0.42, turns: 2, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: t(200), startedAt: t(200), result: { at: now, base: 'origin/main' }, control: { holder: 'owner', since: now } }
    const data = { sessionId: 's1', title: 'Add greeting helper', repo: 'repo', branch: 'cc/add-greeting-helper', state: 'running', live: true, phase: 'running', step: 'Running tests', files: [], filesCount: 2, costUsd: 0.42, turns: 2, startedAt: t(200) }
    window.fetch = async (input: any, init?: any) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href); const p = u.pathname
      if (p === `/api/agents/${agentId}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 'qa-1', agentId, sessionId, createdAt: now, body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', state: 'active', fallback: 'Coding "Add greeting helper"', data } }] })
      if (p === '/api/claude-code/sessions') return json([session])
      if (p === '/api/claude-code/sessions/s1') return json(session)
      if (p === '/api/claude-code/sessions/s1/events') return json(ev.filter((e) => e.seq > Number(u.searchParams.get('after') ?? 0)))
      if (p.startsWith('/api/claude-code/sessions/s1/git')) return json({ branch: 'cc/add-greeting-helper', base: 'main', forge: { kind: 'github', label: 'GitHub', noun: 'pull request' }, dirty: false, changed: [], changedCount: 0, working: false, hooks: false, upstream: false, ahead: 0, behind: 0, pushed: false, can: { commit: 'Nothing to commit.' }, next: null })
      if (p === '/api/claude-code/sessions/s1/diff') return json({ base: 'origin/main', files: [{ path: 'src/greeting.ts', status: 'M', patch: '@@ -1,2 +1,3 @@\n-a\n+b\n+c\n' }] })
      if (/\/api\/coding\/terminals/.test(p)) return json(p === '/api/coding/terminals' ? [] : { ok: true })
      return orig(input, init)
    }
  }, { agentId: env.throwaway, sessionId })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s1"]').click()
  return page.getByTestId('code-session')
}

test('downloaded file viewers get chips; a very long Bot name truncates', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(240_000); const shot = shotter(page, vp, theme)
  const dir = mkdtempSync(join(tmpdir(), 'fix-visual-dl-'))
  await env.app.evaluate(({ app }, d: string) => { app.setPath('downloads', d) }, dir)
  const long = 'Quarterly Financial Reconciliation and Audit Assistant for the North-West Regional Office'
  await call(env, 'PATCH', `/api/agents/${env.throwaway}`, { name: long })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await page.locator('.cs-chat').waitFor()
  await page.keyboard.press(`${MOD}+i`); await page.keyboard.press(`${MOD}+t`)
  await gotoUrl(page, `http://127.0.0.1:${port}/?k=qa`)
  const guest = await env.app.evaluate(async ({ webContents }) => { for (let i = 0; i < 80; i++) { const w = webContents.getAllWebContents().find((x) => x.getType() === 'webview' && !x.isDestroyed() && x.getURL().includes('k=qa')); if (w) return w.id; await new Promise((r) => setTimeout(r, 250)) } return 0 })
  const ev = (code: string) => env.app.evaluate(({ webContents }, a: { id: number; code: string }) => webContents.fromId(a.id)!.executeJavaScript(a.code, true), { id: guest, code })
  const toolbar = page.locator('.stage-item[data-kind="web"]:not(.kept)').getByRole('toolbar', { name: 'Browser' })
  await page.waitForTimeout(600)
  // 2: the long name is cut in the top row's pill and in the toolbar's chip, and nothing is covered
  const pill = await box(page, '.top-rail [data-testid="chat-identity"]') // in .tr-chat in Split, the right-end .tr-bot chip in Full and narrow windows
  expect(pill.w, 'the Bot pill is capped').toBeLessThanOrEqual(vp.width > 1000 ? 262 : 150)
  const tabs = await box(page, '.top-rail .bs-scroll')
  if (vp.width < 1000) expect(tabs.w, 'a narrow window still has room for a tab').toBeGreaterThan(80)
  if (vp.width > 1000) expect(tabs.w, 'the tab strip keeps its room for the open tab at full width').toBeGreaterThanOrEqual(160) // the strip holds the chips only since #1183 (+ moved beside it): one page tab is 160px
  if (vp.width > 1000) { // the toolbar's Bot chip is hidden in Full and narrow windows (the rail's chip is the entry there)
    const chip = await box(page, '.wtb .wtb-agent'), dl = await box(page, '.wtb .wtb-dl'), tb = await box(page, '.wtb')
    expect(chip.x, 'the Bot chip starts after the Downloads button').toBeGreaterThanOrEqual(dl.r - 1)
    expect(chip.r, 'the Bot chip stays inside the toolbar').toBeLessThanOrEqual(tb.r + 1)
    expect(await page.locator('.wtb .wtb-agent-t').first().evaluate((e) => e.scrollWidth > e.clientWidth), 'the chip name is ellipsized').toBe(true)
  }
  await shot('long-name-toolbar')
  // 1: the pdf and the text file, opened in the browser, are tabs in the strip
  await ev(`document.getElementById('pdf').click()`); await page.waitForTimeout(1500)
  await ev(`document.getElementById('txt').click()`); await page.waitForTimeout(1500)
  const panel = page.getByRole('dialog', { name: 'Downloads' })
  await toolbar.getByRole('button', { name: /^Downloads/ }).click()
  await panel.locator('.dl-row', { hasText: 'sample.pdf' }).getByRole('button', { name: /in browser$/ }).click()
  const dlTabs = page.locator('.top-rail .bs-tab[data-kind="dlview"]')
  await expect(dlTabs).toHaveCount(1)
  await expect(dlTabs.first().getByRole('tab')).toHaveAttribute('aria-selected', 'true')
  await expect(dlTabs.first()).toContainText('sample.pdf')
  await page.waitForTimeout(1500); await shot('pdf-viewer-chip')
  // the text viewer: back to the page for the Downloads button, then the txt
  await page.locator('.top-rail .bs-tab[data-kind="web"]').first().getByRole('tab').click()
  await toolbar.getByRole('button', { name: /^Downloads/ }).click()
  await panel.locator('.dl-row', { hasText: 'note.txt' }).getByRole('button', { name: /in browser$/ }).click()
  await expect(dlTabs).toHaveCount(2)
  await expect(dlTabs.nth(1)).toContainText('note.txt')
  await expect(dlTabs.nth(1).getByRole('tab')).toHaveAttribute('aria-selected', 'true')
  await page.waitForTimeout(1200); await shot('text-viewer-chip')
  // switch between them and close one from its chip
  await dlTabs.first().getByRole('tab').click()
  await expect(dlTabs.first().getByRole('tab')).toHaveAttribute('aria-selected', 'true')
  await dlTabs.first().hover(); await dlTabs.first().getByRole('button', { name: /^Close tab/ }).click()
  await expect(dlTabs).toHaveCount(1)
})

test('the chat window in full view starts below its expand button', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(240_000); if (vp.width < 1000) { test.skip(true, 'a narrow window has no full-view dock'); return }
  const shot = shotter(page, vp, theme)
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await call(env, 'POST', '/api/sendPrompt', { agentId: env.throwaway, messageId: crypto.randomUUID(), text: 'fp hold please' })
  await page.keyboard.press(`${MOD}+t`); await gotoUrl(page, `http://127.0.0.1:${port}/`)
  await toggleFull(page)
  const pill = page.locator('.top-rail [data-testid="chat-identity"]'); await expect(pill).toBeVisible()
  await pill.click() // the chat opens on a click (hovering the pill no longer opens it)
  const win = page.locator('.cs-chat.strip.drawer .cs-chat-in')
  await expect(win.locator('.row-user, .bub-user, [data-role="user"]').first()).toBeVisible({ timeout: 15_000 })
  await page.waitForTimeout(800)
  const clear = () => page.evaluate(() => {
    const x = document.querySelector('.cs-chat.strip [data-testid="chat-expand"]')!.getBoundingClientRect()
    const bub = Array.from(document.querySelectorAll('.cs-chat.strip .transcript *')).filter((e) => e.children.length === 0 && /fp hold/.test(e.textContent ?? ''))[0]!.getBoundingClientRect()
    return bub.top >= x.bottom - 1 || bub.right <= x.left + 1
  })
  expect(await clear(), 'click-open window: the first bubble clears the expand button').toBe(true)
  await shot('hover-open')
  await win.getByTestId('chat-expand').click(); await page.waitForTimeout(800)
  expect(await clear(), 'expanded: the first bubble clears the collapse button').toBe(true)
  await shot('expanded')
  await page.locator('.cs-chat.strip').getByTestId('chat-expand').click()
})

test('/help in a session runs and clears the box', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(240_000); const shot = shotter(page, vp, theme)
  page.on('pageerror', () => {})
  test.info().annotations.push({ type: 'allow-console-error', description: '.' })
  const tab = await codeSession(page, env)
  await expect(tab.locator('.ct-scroll')).toContainText('Done', { timeout: 15_000 })
  await page.waitForTimeout(700); await shot('coding-session')
  // the last bubble is not under the running-status row
  const last = await page.evaluate(() => { const s = document.querySelector('[data-testid="code-session"] .ct-scroll')!.getBoundingClientRect(); const bs = document.querySelectorAll('[data-testid="code-session"] .ct-bubble'); return bs.length ? bs[bs.length - 1]!.getBoundingClientRect().bottom <= s.bottom + 1 : true })
  expect(last, 'the last owner bubble is fully in view').toBe(true)
  const ta = tab.getByLabel('Message to the session')
  await ta.click(); await ta.fill('/help'); await ta.press('Enter')
  await expect(ta).toHaveValue('')
  await expect(page.getByTestId('ct-slash')).toHaveCount(0)
  await expect(page.getByTestId('ct-git-line')).toContainText('/plan')
  await shot('help-ran')
})

test('the start page attach strip does not move the composer', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(240_000); const shot = shotter(page, vp, theme)
  await page.addInitScript((list) => {
    const orig = window.fetch.bind(window)
    window.fetch = async (input: any, init?: any) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      if (u.pathname === '/api/claude-code/start-engines') return new Response(JSON.stringify({ engines: list }), { status: 200, headers: { 'content-type': 'application/json' } })
      return orig(input, init)
    }
  }, ENGINES)
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').nth(1).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  const card = page.locator('[data-testid="ncs"] .ncs-card')
  await expect(card).toBeVisible(); await page.waitForTimeout(700)
  const before = await box(page, '[data-testid="ncs"] .ncs-card'), mid = await page.evaluate(() => { const p = document.querySelector('[data-testid="sessions-panel"]')!.closest('.stage-panel')!.getBoundingClientRect(); const c = document.querySelector('[data-testid="ncs"] .ncs-card')!.getBoundingClientRect(); return (c.top + c.height / 2 - p.top) / p.height })
  expect(mid, `composer middle at ${(mid * 100).toFixed(0)}%`).toBeGreaterThan(0.1); expect(mid).toBeLessThan(0.6) // the start page anchors the card high, recent sessions below it (77d634eed, 851e7e1e4): near the top, not pinned to it
  await shot('start-before-attach')
  await page.locator('[data-testid="ncs"] input[type=file]').setInputFiles(join(process.cwd(), 'package.json'))
  await expect(page.getByTestId('ct-attach-strip')).toBeVisible(); await page.waitForTimeout(500)
  const after = await box(page, '[data-testid="ncs"] .ncs-card')
  expect(Math.abs(after.y - before.y), 'the card top stays put').toBeLessThanOrEqual(1)
  expect(after.h).toBeGreaterThan(before.h)
  await shot('start-attach-strip')
})
