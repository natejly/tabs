import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { deleteBotsItCreates, expect, SHOWN_CHAT, shownChat, test } from '../fixtures'
import { openLibraryTab } from '../library'
import { gotoUrl, openSessions, openSessionTab, showChat } from '../stage'

// Motion (docs/motion.md): nothing stays invisible while the app is in the background, nothing replays on a return, a card leaves as one piece, and what the keyboard opened is there in its first frame.
deleteBotsItCreates()
type Env = { url: string; token: string; fakeScript: string; throwaway: string; app: import('@playwright/test').ElectronApplication }
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const api = async <T = any,>(env: Env, p: string, method = 'GET', body?: unknown): Promise<T> =>
  (await (await fetch(`${env.url}${p}`, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })).json()) as T

const PLAN = { todos: [{ id: 'a1', content: 'Read the file', status: 'in_progress' }, { id: 'a2', content: 'Write it back', status: 'pending' }] }
let script = '', saved: any
test.beforeEach(async ({ env }) => {
  // frames keep coming when another window covers this one; it never takes the focus
  await env.app.evaluate(({ BrowserWindow }) => { for (const w of BrowserWindow.getAllWindows()) w.webContents.setBackgroundThrottling(false) })
  script = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({
    ...JSON.parse(script),
    'an tools': { match: 'an tools', steps: [{ tool: 'calendar_list', input: {} }, { tool: 'calendar_list', input: {} }], final: 'an tools done' },
    'an write': { match: 'an write', steps: [{ tool: 'todo_write', input: PLAN }, { tool: 'box_write_file', input: { path: 'notes/plan.md', content: '# Plan\n\none\ntwo\nthree' } }], final: 'an write done' },
  }))
  saved = await api(env, '/api/settings')
  await api(env, '/api/settings', 'PUT', { ...saved, autonomyOverride: true, assistant: { ...saved.assistant, decide: false }, approvalModes: Object.fromEntries(Object.keys(saved.approvalModes).map((k) => [k, 'needs-approval'])) })
})
test.afterEach(async ({ page, env }) => {
  await api(env, '/api/approvals/deny-all', 'POST').catch(() => {})
  writeFileSync(env.fakeScript, script)
  await api(env, '/api/settings', 'PUT', saved)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.evaluate(() => document.documentElement.removeAttribute('style'))
})

const botId = async (env: Env, name: string): Promise<string> => (await api<{ id: string; name: string }[]>(env, '/api/agents')).find((a) => a.name === name)!.id
const pick = (page: Page, id: string) => page.locator(`.rail-bot[data-id="${id}"]`).click()
/** By its rail tile: the ⌘K box can leave a Bot out of its own search (fixtures.ts openBotChat). */
const openChat = async (page: Page, env: Env, name: string) => {
  const id = await botId(env, name)
  await expect(async () => { // a small window can have a tab in front of the chat
    await pick(page, id); await showChat(page)
    await expect(shownChat(page).box).toHaveAttribute('placeholder', new RegExp(`^Message ${name}`), { timeout: 2000 })
  }).toPass({ timeout: 15_000 })
}
const say = async (page: Page, text: string) => { const b = shownChat(page).box; await b.fill(text); await b.press('Enter') }
/** Longer steps, so what is moving can be looked at. */
const slow = (page: Page, vars: Record<string, string>) => page.evaluate((v) => { for (const [k, x] of Object.entries(v)) document.documentElement.style.setProperty(k, x) }, vars)
/** What main tells the page when the OS window gains or loses the keyboard focus. */
const windowKey = (env: Env, on: boolean) => env.app.evaluate(({ BrowserWindow }, k) => { for (const w of BrowserWindow.getAllWindows()) w.webContents.send('desktop:windowKey', k) }, on)

type Start = { opacity: string; name: string; duration: string }
/** Records how elements matching `sel` look the moment they join the page: an entrance reads 0 there, something still reads 1. */
const watchStart = (page: Page, sel: string) => page.evaluate((s) => {
  const w = window as unknown as { __starts?: Record<string, { opacity: string; name: string; duration: string }[]> }
  const out: { opacity: string; name: string; duration: string }[] = (w.__starts ??= {})[s] = []
  const see = (el: Element) => { const c = getComputedStyle(el); out.push({ opacity: c.opacity, name: c.animationName, duration: c.animationDuration }) }
  new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n instanceof Element && n.isConnected) { if (n.matches(s)) see(n); n.querySelectorAll(s).forEach(see) } }).observe(document.body, { childList: true, subtree: true })
}, sel)
const starts = (page: Page, sel: string): Promise<Start[]> => page.evaluate((s) => (window as unknown as { __starts: Record<string, Start[]> }).__starts[s] ?? [], sel)
/** Puts markup on the page and reads its style as it arrives, then again when its entrance is over. */
const probe = (page: Page, html: string, sel: string, wait = 0) => page.evaluate(async ([h, s, ms]) => {
  const host = document.createElement('div'); host.style.cssText = 'position:fixed;left:0;top:0;pointer-events:none'; host.innerHTML = h; document.body.append(host)
  const el = host.querySelector<HTMLElement>(s)!, c = getComputedStyle(el), first = c.opacity
  if (ms) await new Promise((r) => setTimeout(r, ms))
  const out = { first, last: c.opacity, origin: c.transformOrigin, transition: c.transitionDuration, outline: `${c.outlineWidth} ${c.outlineStyle}`, animation: c.animationName }
  host.remove(); return out
}, [html, sel, wait] as const)

test('the dim behind a dialog: there at once by keyboard, 160ms by pointer', async ({ page }) => {
  await watchStart(page, '.ui-scrim')
  await page.keyboard.press(`${MOD}+k`)
  await expect(page.locator('.palette')).toBeVisible()
  const key = await starts(page, '.ui-scrim')
  expect(key.length).toBeGreaterThan(0)
  expect(key.every((s) => s.name === 'view-in' && s.opacity === '1'), JSON.stringify(key)).toBe(true)
  await page.keyboard.press('Escape')
  await expect(page.locator('.palette')).toHaveCount(0)
  await watchStart(page, '.ui-scrim')
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click()
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible()
  const click = await starts(page, '.ui-scrim')
  expect(click.length).toBeGreaterThan(0)
  expect(click.every((s) => s.name === 'view-in' && s.duration === '0.16s' && s.opacity === '0'), JSON.stringify(click)).toBe(true)
})

test('a click into a web page does not pause the app, not even the first one after a start; with another app in front, what arrives still shows', async ({ page, env }) => {
  const paused = () => page.locator('html').evaluate((e) => e.classList.contains('blurred'))
  // Nothing is sent by hand here: main said it as the page loaded (fixtures.ts keeps that answer "in front"), before the app was there to listen.
  // a focused <webview> takes document.hasFocus() away while the window is still the key one
  await page.evaluate(() => { document.hasFocus = () => false; window.dispatchEvent(new Event('blur')) })
  expect(await paused(), 'a page has the focus, the window is still in front').toBe(false)
  await openSessions(page) // the coding tab's styles load with it
  await windowKey(env, false)
  await expect.poll(paused).toBe(true)
  for (const [html, sel] of [
    ['<div class="ct-partial"><div class="md"><p>hello</p></div></div>', 'p'],
    ['<div class="ct-scroll-wrap"><button class="jump-latest">v</button></div>', '.jump-latest'],
    ['<button class="jump-latest">v</button>', '.jump-latest'],
    ['<div class="tl-in">row</div>', '.tl-in'],
    ['<div class="stage-toast">needs you</div>', '.stage-toast'],
    ['<div class="canvas-tools">tools</div>', '.canvas-tools'],
    ['<button class="dock-btn">d</button>', '.dock-btn'],
    ['<div class="selection-quote">quote</div>', '.selection-quote'],
    ['<div class="chat-loading"><span></span></div>', '.chat-loading'],
  ] as const) expect((await probe(page, html, sel, 700)).last, `${sel} is still invisible in a window that is not in front`).toBe('1')
  await windowKey(env, true)
  await expect.poll(paused).toBe(false)
})

test('a toast that comes while another app is in front can be read', async ({ page, env }) => {
  await windowKey(env, false)
  await expect(page.locator('html')).toHaveClass(/blurred/)
  await env.app.evaluate(({ BrowserWindow }) => { for (const w of BrowserWindow.getAllWindows()) w.webContents.send('desktop:codeToast', { target: 's-away', text: 'Survey map finished' }) })
  // the toast library's own styles fade its title in
  const title = page.locator('[data-sileo-toast]', { hasText: 'Survey map finished' }).locator('[data-sileo-header-inner][data-layer="current"]')
  await expect(title).toHaveCSS('opacity', '1', { timeout: 2000 })
  await expect(title).toHaveCSS('filter', 'blur(0px)')
  await windowKey(env, true)
})

test('coming back to a chat replays nothing: replies, an open tool group, a waiting card, the plan, a queued message', async ({ page, env }) => {
  test.setTimeout(120_000)
  const me = await botId(env, 'Bot 12'), other = await botId(env, 'Bot 01')
  await pick(page, me)
  await expect(shownChat(page).box).toHaveAttribute('placeholder', /^Message Bot 12/)
  const chat = shownChat(page)
  await say(page, 'an tools'); await expect(chat.in('.assistant').last()).toContainText('an tools done', { timeout: 30_000 })
  await chat.in('.tool-group-head').last().dispatchEvent('click') // the reply's time can sit over it
  await expect(chat.in('.collapse.open .tool-group-body > *').first()).toBeVisible()
  await say(page, 'an write'); await expect(chat.in('.approval.pending')).toBeVisible({ timeout: 30_000 })
  await expect(chat.in('.sp-dock')).toBeVisible()
  await api(env, '/api/sendPrompt', 'POST', { agentId: me, text: 'later please', queue: true, messageId: crypto.randomUUID() })
  await expect(chat.in('.queued-actions').first()).toBeVisible()
  // what a coding session, a busy Bot and a viewer draw: markup, so no engine has to be running
  await page.evaluate(() => {
    const b = document.createElement('div'); b.id = 'kept-probe'
    b.innerHTML = '<div class="ct-partial"><div class="md"><p>one</p><p>two</p></div></div><div class="stream-dots">...</div><div class="viewer-state">Empty</div><span class="tl-avatar pop"><svg></svg></span><div class="activity-line shimmer status-flip">Reading</div>'
    ;[...document.querySelectorAll('.chat')].find((c) => c.checkVisibility())!.append(b)
  })
  await page.waitForTimeout(500)
  await pick(page, other)
  await expect(chat.box).toHaveAttribute('placeholder', /^Message Bot 01/)
  await slow(page, { '--dur-enter': '4s', '--dur-snap': '4s', '--dur-pop': '4s', '--dur-reveal': '4s', '--dur-window': '4s' }) // while that chat is hidden, so a replay is still running when it is read
  await pick(page, me)
  await expect(chat.in('.approval.pending')).toBeVisible()
  await expect(chat.in('.sp-dock')).toBeVisible()
  const moving = await page.evaluate(() => document.getAnimations().flatMap((a) => {
    const el = (a.effect as KeyframeEffect).target as Element, what = (a as CSSAnimation).animationName ?? (a as CSSTransition).transitionProperty
    return el.closest('.chat') && a.effect!.getTiming().iterations !== Infinity && /^(msg-rise|card-rise|row-in|rise-in|view-in|fade|stream-dots-in|tl-pop|status-flip|opacity|translate)$/.test(what) ? [`${what} on .${el.className}`] : []
  }))
  expect(moving).toEqual([])
  expect(await page.locator('#kept-probe .shimmer').evaluate((e) => e.getAnimations().map((a) => (a as CSSAnimation).animationName)), 'a status that is still current keeps its sweep').toEqual(['shimmer-text'])
  await page.evaluate(() => document.getElementById('kept-probe')!.remove())
  await expect(chat.in('.approval.pending')).toHaveCSS('opacity', '1')
})

test('an answered card folds away as one piece, from its full height', async ({ page, env }) => {
  test.setTimeout(90_000)
  await openChat(page, env, 'Bot 13')
  await say(page, 'an write')
  const card = shownChat(page).in('.approval.pending')
  await expect(card).toBeVisible({ timeout: 30_000 })
  await page.waitForTimeout(600) // its own entrance is over
  await slow(page, { '--dur-enter': '700ms' })
  await card.evaluate((c) => {
    const row = c.closest<HTMLElement>('[id^="entry-"]')!, w = window as any
    w.__card = c; w.__row = row; w.__full = row.offsetHeight; w.__gap = parseFloat(getComputedStyle(row.parentElement!).rowGap); w.__h = []
    const t0 = performance.now()
    const tick = () => { const out = document.querySelector('.entry-leave'); w.__h.push([Math.round(performance.now() - t0), w.__row.isConnected ? w.__row.offsetHeight : 0, !!out, !!out && (out === w.__row || w.__row.contains(out)), w.__card.isConnected, w.__row.isConnected ? w.__row.offsetHeight + parseFloat(getComputedStyle(w.__row).marginBottom) : 0]); if (performance.now() - t0 < 6000) requestAnimationFrame(tick) }
    requestAnimationFrame(tick)
  })
  await card.getByRole('button', { name: /Not now/ }).click()
  await expect(card).toHaveCount(0, { timeout: 10_000 })
  await page.waitForTimeout(300)
  const { full, gap, h } = await page.evaluate(() => ({ full: (window as any).__full as number, gap: (window as any).__gap as number, h: (window as any).__h as [number, number, boolean, boolean, boolean, number][] }))
  const leaving = h.filter((x) => x[2])
  expect(leaving.length, 'it folds').toBeGreaterThan(3)
  expect(leaving.every((x) => x[3] && x[4]), 'the row and the card on screen are the ones that fold, not copies').toBe(true)
  const before = h.slice(0, h.findIndex((x) => x[2]))
  expect(Math.min(...before.map((x) => x[1])), 'nothing collapses before the fold').toBeGreaterThan(full - 3)
  expect(leaving[0]![1], 'the fold starts from the whole card').toBeGreaterThan(full * 0.8)
  expect(leaving.every((x, i) => i === 0 || x[1] <= leaving[i - 1]![1] + 1), 'it only gets smaller').toBe(true)
  expect(gap).toBeGreaterThan(0)
  expect(leaving.at(-1)![5] + gap, 'the gap under it is folded too: nothing below jumps when the card goes').toBeLessThan(gap / 2)
})

type Answered = { same: boolean; grew: number; cards: number; scrolls: number; moved: number; said: string[] }
/** Watches the row of an ask that is about to be answered, from its waiting look (`sel`) on: does it grow, become or gain a card, scroll the chat, or get announced again? */
const watchAnswer = (page: Page, sel: string) => page.evaluate(([chatSel, s]) => {
  const w = window as any, chat = document.querySelector(chatSel)!, sc = chat.querySelector('.transcript')!, live = document.getElementById('a11y-live')!
  const look = [...chat.querySelectorAll<HTMLElement>(s)].at(-1)!, row = look.closest<HTMLElement>('[id^="entry-"]')!
  const high = () => row.offsetHeight + parseFloat(getComputedStyle(row).marginBottom) // the list's gap folds inside the row
  const was = high(), top = sc.scrollTop, had = new Set(chat.querySelectorAll('.approval'))
  const out = { grew: 0, cards: 0, scrolls: 0, said: [] as string[] }
  const look2 = () => { if (row.isConnected) out.grew = Math.max(out.grew, Math.round(high() - was)); for (const c of chat.querySelectorAll('.approval')) if (!had.has(c)) { had.add(c); out.cards++ } }
  const seen = new MutationObserver(look2); seen.observe(chat, { childList: true, subtree: true })
  const heard = new MutationObserver(() => { if (live.textContent) out.said.push(live.textContent) }); heard.observe(live, { childList: true, characterData: true, subtree: true })
  const real = Element.prototype.scrollIntoView
  Element.prototype.scrollIntoView = function (o?: any) { if (chat.contains(this)) out.scrolls++; real.call(this, o) }
  w.__answer = () => { look2(); return { ...out, same: look.isConnected, moved: Math.round(sc.scrollTop - top) } }
  w.__answerEnd = () => { seen.disconnect(); heard.disconnect(); Element.prototype.scrollIntoView = real }
}, [SHOWN_CHAT, sel] as const)
const answer = (page: Page): Promise<Answered> => page.evaluate(() => (window as any).__answer())

for (const late of [false, true]) test(`an ask answered in its session tab, ${late ? 'and the chat beside it hears of that last' : 'and the tab lets go of it while the chat folds the row'}: the quiet line stays that line, with no card, scroll or announcement`, async ({ page, env }, info) => {
  test.skip(await page.evaluate(() => innerWidth < 960), 'a narrow window shows the tab or the chat, not both')
  test.setTimeout(150_000)
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }) // the tab's git header asks for what this repo does not have
  await page.addInitScript(() => { // on a busy computer the chat's own stream can bring the answer later than the tab reads it: `__late` keeps its entries back
    const w = window as any, Real = window.EventSource; w.__kept = []
    window.EventSource = class extends Real {
      addEventListener(type: string, fn: any, o?: any) { super.addEventListener(type, (e: any) => { if (w.__late && type.startsWith('entry') && this.url.includes('agentId=')) w.__kept.push(() => fn(e)); else fn(e) }, o) }
    }
  })
  await page.reload()
  await page.locator('.rail').waitFor()
  await pick(page, (await api<{ id: string; isMain?: boolean }[]>(env, '/api/agents')).find((a) => a.isMain)!.id) // a session the owner starts asks in the main Bot's chat
  await showChat(page)
  const chat = shownChat(page), line = chat.in('[data-testid="approval-elsewhere"]'), tab = page.locator('.stage-item:not(.kept)').getByTestId('code-session')
  const had = await chat.in('.assistant').count()
  for (const n of [1, 2]) { await say(page, `long ${n} ${'one two three four five '.repeat(180)}`); await expect(chat.in('.assistant')).toHaveCount(had + n, { timeout: 30_000 }) }
  const repo = mkdtempSync(join(tmpdir(), 'an-ask-'))
  for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', a, { cwd: repo })
  const s = await api<{ id: string }>(env, '/api/claude-code/sessions', 'POST', { path: repo, engine: 'claude-code', workspace: 'current', mode: 'ask', prompt: 'hello', title: 'Ask' })
  await openSessionTab(page, s.id)
  await expect(tab.locator('.ct-title')).toBeVisible({ timeout: 20_000 })
  await api(env, `/api/claude-code/sessions/${s.id}/send`, 'POST', { text: 'this needs approval', steer: true })
  const approve = tab.locator('.approval.pending').getByRole('button', { name: /^Approve/ }).first()
  await expect(approve).toBeVisible({ timeout: 25_000 })
  await expect(line).toBeVisible()
  const top = () => chat.transcript.evaluate((e) => e.scrollTop)
  const still = () => expect(async () => { const a = await top(); await page.waitForTimeout(200); expect(await top()).toBe(a) }).toPass({ timeout: 10_000 })
  await still() // it scrolled to the ask as it came
  const end = await top()
  await chat.transcript.hover(); await page.mouse.wheel(0, -600)
  await expect.poll(top, 'the reader scrolls up').toBeLessThan(end - 100)
  await still()
  await watchAnswer(page, '[data-testid="approval-elsewhere"]')
  if (late) await page.evaluate(() => { (window as any).__late = true })
  else await slow(page, { '--dur-enter': '20000ms' }) // however slow this computer is, the tab lets go while the row folds
  await approve.click()
  await expect(tab.locator('.ct-ask'), 'the tab lets go of the ask').toHaveCount(0, { timeout: 15_000 })
  await page.waitForTimeout(500) // a card that came back would have scrolled and spoken by now
  await expect(chat.in('.entry-leave')).toHaveCount(late ? 0 : 1)
  expect(await answer(page)).toEqual({ same: true, grew: 0, cards: 0, scrolls: 0, moved: 0, said: [] })
  if (late) { // now it hears
    await page.evaluate(() => { const w = window as any; w.__late = false; for (const f of w.__kept.splice(0)) f() })
    await expect(line).toHaveCount(0)
    expect(await answer(page)).toEqual({ same: false, grew: 0, cards: 0, scrolls: 0, moved: 0, said: [] })
  }
  await page.evaluate(() => (window as any).__answerEnd())
  await api(env, `/api/claude-code/sessions/${s.id}/stop`, 'POST')
})

test('a card answered somewhere else folds away as that card with its buttons off: no scroll, and nothing says it still needs an answer', async ({ page, env }) => {
  test.setTimeout(90_000)
  await openChat(page, env, 'Bot 17')
  const id = await botId(env, 'Bot 17'), chat = shownChat(page), card = chat.in('.approval.pending'), live = page.locator('#a11y-live')
  await say(page, 'an write')
  await expect(card).toBeVisible({ timeout: 30_000 })
  await expect(live).toContainText('Approval needed')
  await page.waitForTimeout(600) // its own entrance is over
  await watchAnswer(page, '.approval.pending')
  await slow(page, { '--dur-enter': '20000ms' })
  await page.evaluate(() => { document.documentElement.dataset.input = 'pointer' }) // the message was sent by keyboard, and what the keyboard does never folds
  const ask = (await api<{ approvalId: string; botId: string; actionHash?: string }[]>(env, '/api/approvals')).find((a) => a.botId === id)!
  await api(env, `/api/approvals/${ask.approvalId}/resolve`, 'POST', { resolution: 'deny', actionHash: ask.actionHash ?? '' })
  await expect(chat.in('.entry-leave .approval.pending')).toHaveCount(1)
  await expect(live).toHaveText('')
  expect(await card.locator('.approval-actions button').evaluateAll((bs) => bs.map((b) => (b as HTMLButtonElement).disabled))).not.toContain(false)
  await chat.box.fill('a\nb\nc\nd\ne\nf\ng\nh') // a taller message box brings a waiting card back into view: not this one
  await page.waitForTimeout(500)
  const { moved: _bottom, ...rest } = await answer(page) // the reader is at the bottom, so the chat follows its end
  expect(rest).toEqual({ same: true, grew: 0, cards: 0, scrolls: 0, said: [] })
  await page.evaluate(() => (window as any).__answerEnd())
  await chat.box.fill('')
})

test('find in a chat puts the match on screen at once', async ({ page, env }) => {
  test.setTimeout(90_000)
  await openChat(page, env, 'Bot 14')
  const replies = shownChat(page).in('.assistant')
  for (const t of [`zebra first ${'one two three four '.repeat(250)}`, `filler ${'five six seven eight '.repeat(250)}`, 'zebra last']) { await say(page, t); await expect(replies.last()).toContainText(t.slice(0, 10), { timeout: 30_000 }); await page.waitForTimeout(800) }
  await page.waitForTimeout(800)
  await page.evaluate(() => {
    const w = window as any, real = Element.prototype.scrollIntoView; w.__seen = []
    Element.prototype.scrollIntoView = function (o?: any) {
      real.call(this, o)
      requestAnimationFrame(() => { const r = this.getBoundingClientRect(), b = this.closest('.transcript')?.getBoundingClientRect(); if (b) w.__seen.push(r.bottom > b.top && r.top < b.bottom) })
    }
  })
  await shownChat(page).box.press(`${MOD}+f`)
  const find = page.getByRole('search').getByRole('textbox').or(page.locator('.find-bar input')).first()
  await find.fill('zebra')
  await expect.poll(() => page.evaluate(() => (window as any).__seen.length)).toBeGreaterThan(0)
  for (let i = 0; i < 4; i++) { await find.press('Enter'); await page.waitForTimeout(250) }
  expect(await page.evaluate(() => (window as any).__seen as boolean[])).not.toContain(false)
})

/** A stubbed coding session with six long finished turns. */
async function openTurns(page: Page, env: Env) {
  const sessionId = (await api<{ id: string; currentSessionId: string }[]>(env, '/api/agents')).find((a) => a.id === env.throwaway)!.currentSessionId
  await page.addInitScript(({ agentId, sessionId }) => {
    const orig = window.fetch.bind(window), now = Date.now()
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    const text = Array.from({ length: 30 }, (_, i) => `Paragraph ${i + 1} of a long answer about the scheduler.`).join('\n\n')
    const events = Array.from({ length: 6 }, (_, t) => [{ kind: 'note', text: `Owner: question ${t + 1}`, from: 'owner', first: t === 0 }, { kind: 'text', text }, { kind: 'result', costUsd: 0.1, turns: 1, durationMs: 1000, subtype: 'success' }]).flat().map((e, i) => ({ seq: i + 1, at: now - 60_000 + i * 1000, ...e }))
    const session = { id: 's1', agentId, repoId: 'r1', cwd: '/repo', title: 'Survey map', prompt: 'p', source: 'agent', engine: 'claude-code', model: 'claude-sonnet-4-5', branch: 'main', state: 'idle', live: false, phase: 'no_changes', files: [], costUsd: 0.1, turns: 6, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, startedAt: now - 60_000, updatedAt: now }
    const data = { sessionId: 's1', title: session.title, repo: 'repo', branch: 'main', state: 'idle', live: false, phase: 'no_changes', files: [], filesCount: 0, costUsd: 0.1, turns: 6, startedAt: now - 60_000 }
    window.fetch = async (input, init) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href), p = u.pathname
      if (p === `/api/agents/${agentId}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 'cp-1', agentId, sessionId, createdAt: now, body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', state: 'active', fallback: 'Coding', data } }] })
      if (p === '/api/claude-code/sessions') return json([session])
      if (p === '/api/claude-code/sessions/s1') return json(session)
      if (p === '/api/claude-code/sessions/s1/events') return json(events.filter((e) => e.seq > Number(u.searchParams.get('after') ?? 0)))
      if (p.startsWith('/api/claude-code/sessions/s1/')) return json({ error: 'not found' }, 404) // the server's answer, given here: its own can come as late as the next test and fail that one with a console error
      return orig(input, init)
    }
  }, { agentId: env.throwaway, sessionId })
  await page.reload()
  await page.locator('.rail').waitFor()
  await pick(page, env.throwaway)
  await openSessions(page)
  if (await page.locator('.cs-chat.over').count()) await page.keyboard.press('Escape') // a small window floats the chat over the tabs
  await expect(page.locator('.cs-chat.over')).toHaveCount(0)
  await page.getByTestId('sessions-panel').locator('[data-session="s1"]').click()
  await expect(page.getByTestId('ct-next-turn')).toBeAttached()
}

test('two quick presses of Next turn move two turns', async ({ page, env }) => {
  test.setTimeout(90_000)
  const asked: string[] = [], onAsk = (r: { url(): string }) => { const p = new URL(r.url()).pathname; if (/\/sessions\/s1(\/|$)/.test(p) && !p.endsWith('/events/stream')) asked.push(p) }
  page.on('request', onAsk)
  await openTurns(page, env)
  const sc = page.locator('.ct-scroll')
  await expect(sc.locator('.ct-owner')).toHaveCount(6)
  await sc.evaluate((b) => { b.scrollTop = 0 })
  await page.waitForTimeout(300)
  const at = await sc.evaluate((b) => {
    const tops = () => [...b.querySelectorAll('.ct-owner')].map((el) => el.getBoundingClientRect().top - b.getBoundingClientRect().top)
    const next = tops().findIndex((y) => y > 4), btn = document.querySelector<HTMLElement>('[data-testid="ct-next-turn"]')!
    btn.click(); btn.click()
    return { next, tops: tops() }
  })
  expect(Math.abs(at.tops[at.next + 1]!), 'the second press goes on from the first one').toBeLessThan(4)
  page.off('request', onAsk)
  expect(asked, 'the made-up session is never asked of the server').toEqual([])
})

test('a web tab: what the keyboard opens is there in its first frame, and a reload does not spin the icon in', async ({ page, env }) => {
  test.setTimeout(90_000)
  const srv = http.createServer((_q, res) => { res.setHeader('content-type', 'text/html'); res.end('<title>Fixture</title><p>hello</p>') })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  try {
    await page.keyboard.press(`${MOD}+t`)
    await gotoUrl(page, `http://127.0.0.1:${(srv.address() as { port: number }).port}/`)
    await expect(page.locator('.bs-tab', { hasText: 'Fixture' }).first()).toBeVisible()
    const web = page.locator('.stage-item[data-kind="web"]:not(.kept)')
    await expect(web.locator('.wtb-reload svg').first()).toHaveCSS('animation-name', 'view-in')
    const field = web.getByTestId('omnibox').getByRole('textbox')
    await watchStart(page, '.ab-drop'); await field.focus(); await field.press('End')
    await field.fill(''); await field.pressSequentially('127')
    await expect(page.locator('.ab-drop')).toBeVisible()
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape')
    const drop = await starts(page, '.ab-drop')
    expect(drop.every((s) => s.opacity === '1'), JSON.stringify(drop)).toBe(true)
    await watchStart(page, '.web-find')
    await web.locator('.wtb-reload').focus(); await page.keyboard.press(`${MOD}+f`)
    await expect(page.locator('.web-find')).toBeVisible()
    expect((await starts(page, '.web-find')).map((s) => s.opacity)).toEqual(['1'])
    await page.keyboard.press('Escape')
    await watchStart(page, '.wtb-zoom')
    // the app menu owns this shortcut, and a test's key press goes past the menu: the key above set the mode, the menu item does the rest
    await env.app.evaluate(({ Menu }) => { const find = (items: Electron.MenuItem[]): Electron.MenuItem | undefined => { for (const i of items) { const hit = i.label === 'Zoom In' ? i : i.submenu && find(i.submenu.items); if (hit) return hit } }; find(Menu.getApplicationMenu()!.items)!.click() })
    await expect(page.locator('.wtb-zoom')).toBeVisible()
    expect((await starts(page, '.wtb-zoom')).map((s) => s.opacity)).toEqual(['1'])
  } finally { srv.close() }
})

test('Full view: typing right after opening the chat window lands in the message box, and a second click turns it round from where it is', async ({ page }) => {
  test.skip(await page.evaluate(() => innerWidth < 960), 'a narrow window has no floating chat')
  await page.locator('.rail .rail-bot').first().click()
  await page.locator('body').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press(`${MOD}+o`)
  await expect(page.locator('.top-rail')).toHaveAttribute('data-layout', 'full')
  await page.waitForTimeout(800)
  const drawer = page.locator('.cs-chat.strip.drawer'), tab = page.getByTestId('chat-edge-tab')
  if (await drawer.count()) { await page.keyboard.press('Escape'); await expect(drawer).toHaveCount(0); await page.waitForTimeout(800) }
  await slow(page, { '--dur-reveal': '3000ms', '--dur-pop': '3000ms' })
  await tab.click()
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  await page.keyboard.press('q')
  await expect(shownChat(page).box).toHaveValue(/q/, { timeout: 1000 })
  await shownChat(page).box.fill('')
  const clip = await page.evaluate(() => {
    const win = document.querySelector<HTMLElement>('.cs-chat.strip .cs-chat-in')!, before = getComputedStyle(win).clipPath
    document.documentElement.dataset.input = 'pointer' // the letter above was typed; this is a click again
    document.querySelector<HTMLElement>('[data-testid="chat-edge-tab"]')!.click()
    return new Promise<{ before: string; after: string }>((r) => requestAnimationFrame(() => r({ before, after: getComputedStyle(win).clipPath })))
  })
  const inset = (s: string) => (s.match(/-?[\d.]+px/g) ?? []).slice(0, 4).map(parseFloat)
  expect(inset(clip.before).some((n) => n > 20), `still opening: ${clip.before}`).toBe(true)
  expect(clip.after, 'it folds with the pointer').toContain('inset')
  // one frame later it is still near the shape it had, not back at the full window
  expect(Math.max(...inset(clip.after).map((n, i) => Math.abs(n - inset(clip.before)[i]!))), JSON.stringify(clip)).toBeLessThan(60)
  await page.keyboard.press(`${MOD}+u`)
})

test('Reduce Motion: a message you jump to still gets a visible mark', async ({ page, env }) => {
  await openChat(page, env, 'Bot 15')
  await say(page, 'mark me'); await expect(shownChat(page).in('.assistant').last()).toBeVisible({ timeout: 30_000 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await shownChat(page).box.press('Alt+ArrowUp')
  const hit = shownChat(page).in('.msg-flash')
  await expect(hit).toHaveCount(1)
  expect(await hit.evaluate((e) => { const c = getComputedStyle(e); return [c.outlineWidth, c.outlineStyle] })).toEqual(['3px', 'solid'])
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.evaluate(() => document.documentElement.setAttribute('data-motion-off', ''))
  for (const c of ['entry-flash', 'msg-flash', 'set-hit']) expect((await probe(page, `<p class="${c}">x</p>`, 'p')).outline, c).toBe('3px solid')
  await page.evaluate(() => document.documentElement.removeAttribute('data-motion-off'))
})

test('a quote and then a step onto the same message leave no mark behind', async ({ page, env }) => {
  test.setTimeout(90_000)
  await openChat(page, env, 'Bot 16')
  const chat = shownChat(page), replies = chat.in('.assistant')
  await say(page, 'mark me twice'); await expect(replies.last()).toBeVisible({ timeout: 30_000 })
  const id = (await chat.in('[data-nav-msg]').first().getAttribute('id'))!, row = page.locator(`[id="${id}"]`), had = await replies.count()
  await api(env, '/api/sendPrompt', 'POST', { agentId: await botId(env, 'Bot 16'), text: 'about that one', messageId: crypto.randomUUID(), replyTo: id.replace(/^entry-/, '') })
  await expect(replies).toHaveCount(had + 1, { timeout: 30_000 })
  await page.waitForTimeout(800)
  for (let i = 0; i < 5; i++) await chat.box.press('Alt+ArrowUp') // up to the first message, where one more step stays
  await expect(row).toHaveClass(/msg-flash/)
  await expect(row).not.toHaveClass(/-flash/, { timeout: 4000 })
  await chat.in('.quote-line').last().dispatchEvent('click')
  await expect(row).toHaveClass(/entry-flash/)
  await chat.box.press('Alt+ArrowUp')
  await expect(row).toHaveClass(/msg-flash/)
  await expect(row).not.toHaveClass(/-flash/, { timeout: 4000 })
})

test('folds and toasts leave faster than they come, and a toast is no slower than 300ms', async ({ page }) => {
  const secs = (s: string) => s.split(',').map((x) => parseFloat(x))
  expect(secs((await probe(page, '<div class="collapse"></div>', '.collapse')).transition).slice(0, 2)).toEqual([0.12, 0.12])
  expect(secs((await probe(page, '<div class="collapse open"></div>', '.collapse')).transition).slice(0, 2)).toEqual([0.16, 0.16])
  const toast = (x: string) => `<div data-sileo-viewport data-position="bottom-right"><div data-sileo-toast data-ready="true"${x}></div></div>`
  expect(Math.max(...secs((await probe(page, toast(''), '[data-sileo-toast]')).transition))).toBeLessThanOrEqual(0.3)
  expect(new Set(secs((await probe(page, toast(' data-exiting="true"'), '[data-sileo-toast]')).transition))).toEqual(new Set([0.12]))
})

test('reached by keyboard, the Library, a dock popup and the Quote bar are there at once; by pointer the popup grows from its corner', async ({ page, env }) => {
  test.setTimeout(90_000)
  await openChat(page, env, 'Bot 01')
  await watchStart(page, '.lib-grid[data-intro] > .lib-card')
  const lib = page.getByRole('button', { name: 'Library', exact: true })
  await lib.focus(); await page.keyboard.press('Enter')
  await expect(page.locator('.lib-card').first()).toBeVisible()
  const tiles = await starts(page, '.lib-grid[data-intro] > .lib-card')
  expect(tiles.every((s) => s.opacity === '1'), JSON.stringify(tiles.slice(0, 2))).toBe(true)
  const pop = '<div class="dock-pop" style="width:320px">Talk</div>'
  expect((await probe(page, pop, '.dock-pop')).first).toBe('1')
  await page.evaluate(() => { document.documentElement.dataset.input = 'pointer' })
  const byPointer = await probe(page, pop, '.dock-pop')
  expect(byPointer.first).toBe('0')
  expect(byPointer.origin).toMatch(/^320px 0px$/)
  // select words of a reply from the keyboard
  await openChat(page, env, 'Bot 15')
  await say(page, 'quote me please'); await expect(shownChat(page).in('.assistant').last()).toBeVisible({ timeout: 30_000 })
  await watchStart(page, '.selection-quote')
  await page.keyboard.press('Shift')
  await shownChat(page).in('.assistant .md').last().evaluate((e) => { const r = document.createRange(); r.selectNodeContents(e); const s = getSelection()!; s.removeAllRanges(); s.addRange(r) })
  await expect(page.locator('.selection-quote')).toBeVisible()
  expect((await starts(page, '.selection-quote')).map((s) => s.opacity)).toEqual(['1'])
})

test('Quick Look closed with the mouse fades like any dialog; Esc is instant', async ({ page }) => {
  test.setTimeout(90_000)
  const pane = await openLibraryTab(page, 'Bot 01')
  const tile = pane.locator('.lib-card').getByRole('button').first(), ql = page.locator('.ql-panel'), ghost = page.locator('[data-ghost]')
  await tile.click(); await expect(ql).toBeVisible()
  await page.waitForTimeout(700) // past the double-click window
  await slow(page, { '--dur-close': '1500ms' })
  await page.mouse.click(4, 300)
  await expect(ghost).toHaveCount(1)
  await expect(ql).toHaveCount(0)
  expect(await ghost.evaluate((g) => [getComputedStyle(g).pointerEvents, getComputedStyle(g).zIndex, g.textContent])).toEqual(['none', '65', ''])
  await expect(ghost).toHaveCount(0, { timeout: 4000 })
  await tile.click(); await expect(ql).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(ql).toHaveCount(0)
  expect(await ghost.count()).toBe(0)
})
