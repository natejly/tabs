import type { Locator, Page } from '@playwright/test'
import { expect, setMainSize, test } from '../fixtures'
import { openSessionTab } from '../stage'

// Tool rows must never be drawn over a reply's prose in a coding session. Every check here reads rendered bounds (getBoundingClientRect and Range rects).
// The cause found: a session tab that is not in front stays mounted at full size under `visibility: hidden` (.stage-item.kept), and an open disclosure
// (.collapse.open) set `visibility: visible`, so the tool rows of a list left open in a parked tab were drawn over whatever tab was in front.
// The second test holds the general rule: nothing inside a parked tab is drawn, whatever its own styles say.
// The other two tests keep a single transcript honest while it is scrolled, resized, zoomed, expanded and streamed into. SHOT_DIR, when set, receives screenshots.
type Ev = Record<string, unknown> & { seq: number }
const SENT = 'The reviewer reads every single line of the reply and checks that the wrapped prose keeps its own space above the rows that follow it. '
const para = (n: number) => SENT.repeat(n).trim()
const reply = (i: number) => `Step ${i}: ${para(2 + (i % 4))}\n\n- ${para(1)}\n- a short item ${i}\n\n${para(1 + (i % 3))}`

// One window size for every project: at 900px the chat takes the window and the session tab is not on show. The project's size comes back after each test.
let was: readonly [number, number] | null = null
test.beforeEach(async ({ page, env }) => { was = await page.evaluate(() => [innerWidth, innerHeight] as const); await setMainSize(env.app, page, 1280, 860); await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1280) })
test.afterEach(async ({ page, env }) => { if (was) await setMainSize(env.app, page, was[0], was[1]) })

/** `turns` finished turns: each an owner message, prose, single tool calls with chevrons between more prose, and a result. */
function history(turns: number): Ev[] {
  const out: Ev[] = []
  const now = Date.now() - turns * 60_000
  const ev = (e: Record<string, unknown>) => { out.push({ seq: out.length + 1, at: now + out.length * 1000, ...e }) }
  const tool = (name: string, input: Record<string, unknown>, tail: string) => { const id = `tu${out.length + 1}`; ev({ kind: 'tool_use', id, name, input }); ev({ kind: 'tool_result', toolUseId: id, tail, isError: false }) }
  ev({ kind: 'status', state: 'running' })
  for (let t = 0; t < turns; t++) {
    ev({ kind: 'note', text: `Owner: please do part ${t} of the work`, from: 'owner', ...(t === 0 ? { first: true } : {}) })
    ev({ kind: 'text', text: reply(t * 3) })
    tool('Bash', { command: `pnpm test --filter part-${t}`, description: `Run the tests for part ${t}` }, 'ok\n'.repeat(30))
    ev({ kind: 'text', text: reply(t * 3 + 1) })
    tool('Read', { file_path: `/repo/src/part-${t}.ts` }, 'export const x = 1\n'.repeat(20))
    tool('Edit', { file_path: `/repo/src/part-${t}.ts`, old_string: 'x = 1', new_string: 'x = 2' }, 'done')
    tool('Bash', { command: `git commit -m part-${t}`, description: 'Commit' }, 'committed')
    ev({ kind: 'text', text: reply(t * 3 + 2) })
    ev({ kind: 'result', costUsd: 0.1, turns: 1, durationMs: 22_000, subtype: 'success' })
  }
  return out
}

/** Fake sessions (`ids`) sharing one event log. The live stream is the spec's to drive: `__cc.push(events)` sends stream frames, `__cc.partial(text)` the streamed text. */
async function stubSession(page: Page, agentId: string, sessionId: string, events: Ev[], live: boolean, ids = ['s1']) {
  await page.addInitScript(({ agentId, sessionId, events, live, ids }) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const log = [...events]
    const base = { agentId, repoId: 'r1', cwd: '/repo', prompt: 'p', source: 'agent', engine: 'claude-code', model: 'claude-opus-4-5', branch: 'main', state: live ? 'running' : 'idle', live, phase: 'ready', files: [], costUsd: 0.1, turns: 3, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 3_600_000 }
    const sessions = ids.map((id, i) => ({ ...base, id, title: `Row bounds ${i + 1}` }))
    const enc = new TextEncoder()
    let ctl: ReadableStreamDefaultController<Uint8Array> | null = null
    const frame = (event: string, data: unknown) => { try { ctl?.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)) } catch { /* closed */ } }
    ;(window as unknown as { __cc: unknown }).__cc = {
      push: (evs: Record<string, unknown>[]) => { for (const e of evs) { const full = { seq: log.length + 1, at: Date.now(), ...e }; log.push(full); frame('ev', full) } },
      partial: (text: string | null) => frame('partial', { text }),
      up: () => !!ctl,
    }
    window.fetch = async (input, init) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      const p = u.pathname
      if (p === `/api/agents/${agentId}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 'rb-1', agentId, sessionId, createdAt: now, body: { kind: 'notice', text: 'Stubbed' } }], hasMore: false })
      if (p === '/api/claude-code/sessions') return json(sessions)
      const m = /^\/api\/claude-code\/sessions\/([^/]+)(\/.*)?$/.exec(p)
      const session = m && sessions.find((x) => x.id === m[1])
      if (m && session) {
        const rest = m[2] ?? ''
        const after = Number(u.searchParams.get('after') ?? 0)
        if (rest === '') return json(session)
        if (rest === '/events') return json(log.filter((e) => e.seq > after).slice(0, 500))
        if (rest === '/events/stream') {
          if (!live) return json({ error: 'no stream' }, 404)
          const body = new ReadableStream<Uint8Array>({ start(c) { ctl = c; for (const e of log.filter((x) => x.seq > after)) frame('ev', e) }, cancel() { ctl = null } })
          init?.signal?.addEventListener('abort', () => { try { ctl?.close() } catch { /* closed */ } ctl = null })
          return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
        }
        if (rest === '/rewind-points') return json({ points: [] })
        if (rest === '/folder') return json({ gone: false, cwd: '/repo' })
        if (rest === '/diff') return json({ base: 'origin/main', files: [] })
        if (rest === '/git') return json({ branch: 'main', base: 'main', forge: { kind: 'github', label: 'GitHub', noun: 'pull request' }, changed: [], can: {} })
        if (rest === '/details') return json({ machine: 'Mac', cwd: '/repo', editors: [], live, forge: 'github', folderGone: false, branch: 'main', changes: { add: 0, del: 0, files: 0, base: 'origin/main' } })
        if (rest === '/ports') return json({ ports: [] })
        if (rest === '/lineage') return json({ items: [] })
        if (rest === '/shells') return json([])
        if (rest === '/branches') return json({ current: 'main', branches: ['main'] })
        if (rest === '/scripts') return json({ pm: 'npm', scripts: [], baseKnown: true, changed: [] })
        if (rest === '/checkpoints') return json({ turns: [], latest: null, redo: null, none: 'No checkpoints.' })
        return json({})
      }
      return orig(input, init)
    }
  }, { agentId, sessionId, events, live, ids })
}

type Bounds = { rows: number; texts: number; drawn: number; problems: string[] }
/**
 * Rendered bounds of the transcript lane. A problem is any of:
 * - two neighbours of the lane (or of an open fold) whose boxes overlap;
 * - a reply whose drawn text reaches past its own box (so it would sit under whatever follows);
 * - a work row whose box crosses a drawn line of reply text.
 */
const bounds = (tab: Locator): Promise<Bounds> => tab.locator('.ct-scroll').evaluate((box) => {
  const problems: string[] = []
  const name = (el: Element) => `${(el.getAttribute('class') ?? '').split(' ').slice(0, 2).join('.')}${el.getAttribute('data-seq') ? `#${el.getAttribute('data-seq')}` : ''}`
  const shown = (el: Element) => { const r = el.getBoundingClientRect(); return r.height > 0 && getComputedStyle(el).visibility !== 'hidden' }
  // A reply the browser is not rendering (far off screen) is a placeholder box: asking for its text rects would lay the text out without drawing it.
  const skipped = (t: Element) => !!t.firstElementChild && !(t.firstElementChild as HTMLElement).checkVisibility({ contentVisibilityAuto: true })
  const stacks = [box.querySelector('.ct-lane')!, ...box.querySelectorAll('.collapse.open .tl-foldbody, .ct-rewound')]
  for (const s of stacks) {
    const kids = [...s.children].filter(shown)
    for (let i = 1; i < kids.length; i++) {
      const a = kids[i - 1]!.getBoundingClientRect(), b = kids[i]!.getBoundingClientRect()
      if (a.bottom - b.top > 0.5) problems.push(`${name(kids[i - 1]!)} (bottom ${a.bottom.toFixed(1)}) overlaps ${name(kids[i]!)} (top ${b.top.toFixed(1)})`)
    }
  }
  const lines: { r: DOMRect; of: Element }[] = []
  let drawn = 0
  const texts = [...box.querySelectorAll('.ct-text')].filter(shown)
  for (const t of texts) {
    if (skipped(t)) continue
    const own = t.getBoundingClientRect()
    const range = document.createRange()
    const walk = document.createTreeWalker(t.querySelector('.md') ?? t, NodeFilter.SHOW_TEXT)
    let had = false
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      range.selectNodeContents(n)
      for (const r of range.getClientRects()) {
        if (r.width < 1 || r.height < 1) continue
        had = true
        lines.push({ r, of: t })
        if (r.bottom - own.bottom > 1 || own.top - r.top > 1) problems.push(`text of ${name(t)} (${r.top.toFixed(1)}..${r.bottom.toFixed(1)}) is outside its box (${own.top.toFixed(1)}..${own.bottom.toFixed(1)})`)
      }
    }
    if (had) drawn++
  }
  const rows = [...box.querySelectorAll('.tl-row, .tl-foldbtn, .tl-agent-head')].filter(shown)
  for (const row of rows) {
    const r = row.getBoundingClientRect()
    const hit = lines.find((l) => !l.of.contains(row) && Math.min(r.bottom, l.r.bottom) - Math.max(r.top, l.r.top) > 1 && Math.min(r.right, l.r.right) - Math.max(r.left, l.r.left) > 1)
    if (hit) problems.push(`row "${(row.textContent ?? '').trim().slice(0, 40)}" (${r.top.toFixed(1)}..${r.bottom.toFixed(1)}) is over text of ${name(hit.of)} (${hit.r.top.toFixed(1)}..${hit.r.bottom.toFixed(1)})`)
  }
  // an open disclosure that is shorter than what it holds cuts its rows off
  for (const c of box.querySelectorAll<HTMLElement>('.collapse.open > .collapse-in')) { if (shown(c) && c.scrollHeight - c.clientHeight > 1) problems.push(`open disclosure shows ${c.clientHeight}px of ${c.scrollHeight}px`) }
  return { rows: rows.length, texts: texts.length, drawn, problems: [...new Set(problems)].slice(0, 12) }
})

/** Bounds read on each of the next `n` animation frames (a transition or a late relayout shows between two settled states). */
const frames = (tab: Locator, n: number): Promise<string[]> => tab.locator('.ct-scroll').evaluate((box, n) => new Promise<string[]>((done) => {
  const bad: string[] = []
  let i = 0
  const tick = () => {
    const kids = [...box.querySelector('.ct-lane')!.children].filter((el) => el.getBoundingClientRect().height > 0)
    for (let k = 1; k < kids.length; k++) {
      const a = kids[k - 1]!.getBoundingClientRect(), b = kids[k]!.getBoundingClientRect()
      if (a.bottom - b.top > 0.5) bad.push(`frame ${i}: ${kids[k - 1]!.className} overlaps ${kids[k]!.className} by ${(a.bottom - b.top).toFixed(1)}`)
    }
    for (const t of box.querySelectorAll('.ct-text')) { if (t.firstElementChild && (t.firstElementChild as HTMLElement).checkVisibility({ contentVisibilityAuto: true }) && t.scrollHeight - t.clientHeight > 1) bad.push(`frame ${i}: ${t.className}#${t.getAttribute('data-seq')} holds ${t.scrollHeight}px in a ${t.clientHeight}px box`) }
    if (++i < n) requestAnimationFrame(tick); else done([...new Set(bad)].slice(0, 12))
  }
  requestAnimationFrame(tick)
}), n)

const FRONT = '.stage-item:not(.kept) [data-testid="code-session"]'
async function open(page: Page, env: { throwaway: string; url: string; token: string }, events: Ev[], live: boolean, ids = ['s1']): Promise<Locator> {
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  await stubSession(page, env.throwaway, agents.find((a) => a.id === env.throwaway)!.currentSessionId, events, live, ids)
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await openSessionTab(page, 's1')
  const tab = page.locator(FRONT)
  await expect(tab.locator('.ct-text[data-seq]').first()).toBeAttached({ timeout: 20_000 })
  return tab
}
const clean = async (tab: Locator, what: string) => { const b = await bounds(tab); expect(b.problems, `${what} (${b.rows} rows, ${b.drawn}/${b.texts} replies drawn)`).toEqual([]); return b }
const scrollTo = (tab: Locator, top: number | 'end') => tab.locator('.ct-scroll').evaluate((el, top) => { el.scrollTop = top === 'end' ? el.scrollHeight : top }, top)

/** What a parked tab (.stage-item.kept) still draws: its elements that compute to `visibility: visible` with a box, and those of its rows that sit over a drawn line of the front tab's replies. */
const parked = (page: Page) => page.evaluate(() => {
  const kept = [...document.querySelectorAll('.stage-item.kept')]
  const lines: DOMRect[] = []
  const range = document.createRange()
  for (const t of document.querySelectorAll<HTMLElement>('.stage-item:not(.kept) .ct-text')) {
    if (!t.firstElementChild || !(t.firstElementChild as HTMLElement).checkVisibility({ contentVisibilityAuto: true })) continue
    const walk = document.createTreeWalker(t.firstElementChild, NodeFilter.SHOW_TEXT)
    for (let n = walk.nextNode(); n; n = walk.nextNode()) { range.selectNodeContents(n); for (const r of range.getClientRects()) if (r.width > 1 && r.height > 1 && r.bottom > 0 && r.top < innerHeight) lines.push(r) }
  }
  const visible: string[] = [], over: string[] = []
  for (const k of kept) {
    for (const el of k.querySelectorAll<HTMLElement>('*')) {
      const r = el.getBoundingClientRect()
      if (r.width < 1 || r.height < 1 || getComputedStyle(el).visibility !== 'visible') continue
      visible.push((el.getAttribute('class') ?? '').split(' ')[0] || el.tagName.toLowerCase())
      if (!el.matches('.tl-row, .tl-foldbtn')) continue
      const hit = lines.find((l) => Math.min(r.bottom, l.bottom) - Math.max(r.top, l.top) > 1 && Math.min(r.right, l.right) - Math.max(r.left, l.left) > 1)
      if (hit) over.push(`"${(el.textContent ?? '').trim().slice(0, 32)}" (${r.top.toFixed(0)}..${r.bottom.toFixed(0)}) over a line of text (${hit.top.toFixed(0)}..${hit.bottom.toFixed(0)})`)
    }
  }
  return { parkedSessions: kept.filter((k) => k.querySelector('[data-testid="code-session"]')).length, frontLines: lines.length, visible: visible.length, classes: [...new Set(visible)].slice(0, 12), over: over.slice(0, 12) }
})

test('a parked session tab draws nothing over the tab in front: tool lists left open in it stay hidden', async ({ page, env }, info) => {
  test.setTimeout(180_000)
  const shot = async (name: string) => { if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/parked-${name}-${info.project.name}.png` }) }
  /** Open the last turn's fold, every list inside it and the Changes card: tool rows with chevrons where the other tab has prose. Returns how many opened rows show. */
  const openLists = async (tab: Locator) => {
    await scrollTo(tab, 'end')
    await tab.locator('.tl-foldbtn[aria-expanded="false"]').last().click()
    for (let i = 0; i < 6; i++) {
      const closed = tab.locator('.tl-foldbody button.tl-row[aria-expanded="false"], .tl-changes button.tl-row[aria-expanded="false"]')
      if (!(await closed.count())) break
      await closed.first().click()
    }
    await expect(tab.locator('.collapse.open .tl-list .tl-entry').first()).toBeVisible()
    await page.waitForTimeout(300) // the disclosures have opened
    await scrollTo(tab, 'end')
    await clean(tab, 'lists open')
    return tab.locator('.collapse.open .tl-row').count()
  }
  const tabChip = (n: number) => page.locator('.top-rail .bs-tab').filter({ hasText: `Row bounds ${n}` }).first()
  const front = page.locator(FRONT)
  const check = async (what: string, name: string) => {
    await expect(page.locator('.stage-item.kept [data-testid="code-session"]')).toHaveCount(1)
    for (const top of ['end', 0, 700] as const) {
      await scrollTo(front, top)
      await page.waitForTimeout(250)
      const p = await parked(page)
      console.log(`[parked ${info.project.name}] ${what}, scrolled to ${top}: ${p.frontLines} lines of reply text in front; the parked tab draws ${p.visible} elements${p.classes.length ? ` (${p.classes.join(', ')})` : ''}; ${p.over.length} of its rows sit over that text`)
      if (top === 'end') await shot(name)
      expect(p.parkedSessions, 'the other session is parked, not unmounted').toBe(1)
      expect(p.frontLines, 'the tab in front shows reply text').toBeGreaterThan(3)
      expect.soft(p.over, `${what}: rows of the parked tab over the front tab's text`).toEqual([]) // soft: an unfixed build still reaches the screenshot of the later case
      expect.soft(p.classes, `${what}: elements of the parked tab that are still drawn`).toEqual([])
      await clean(front, `${what}, scrolled to ${top}`)
    }
  }
  await open(page, env, history(6), false, ['s1', 's2'])
  const rows1 = await openLists(front)
  expect(rows1, 'the first session shows opened tool rows').toBeGreaterThan(3)
  // the second session opens in its own tab, after the first in the strip; the first is parked
  await openSessionTab(page, 's2')
  await expect(tabChip(2)).toBeVisible()
  await expect(front.locator('.ct-text[data-seq]').first()).toBeAttached({ timeout: 20_000 })
  await check('second tab in front, lists open in the first', '1-second-in-front')
  const rows2 = await openLists(front)
  await shot('2-second-lists-open')
  // back to the first tab: the parked one is now the later page, which is painted on top of it
  await tabChip(1).click()
  await expect(front.locator('.collapse.open .tl-row')).toHaveCount(rows1)
  await front.locator('.tl-foldbtn[aria-expanded="true"]').last().click() // fold the first tab's turn again: prose where the parked tab has its open lists
  await page.waitForTimeout(300)
  await check('first tab in front, lists open in the second', '3-first-in-front')
  // and the parked tab kept its state: its lists are open when it comes back
  await tabChip(2).click()
  await expect(front.locator('.collapse.open .tl-row')).toHaveCount(rows2)
  await expect(front.locator('.collapse.open .tl-row').first()).toBeVisible()
  await clean(front, 'second tab in front again')
})

test('nothing inside a parked tab can draw itself over the tab in front, whatever visibility it sets', async ({ page, env }) => {
  test.setTimeout(120_000)
  /** Pixels of the tab in front that have the probe's magenta, read from a real screenshot: computed styles cannot tell what a shadow root or a stacking context draws. */
  const magenta = async () => {
    const clip = (await page.locator('.stage-body').boundingBox())!
    const png = await page.screenshot({ clip })
    return env.app.evaluate(({ nativeImage }, buf) => {
      const px = nativeImage.createFromBuffer(Buffer.from(buf, 'base64')).toBitmap()
      let n = 0
      for (let i = 0; i < px.length; i += 4) if (px[i]! > 200 && px[i + 1]! < 60 && px[i + 2]! > 200) n++ // magenta reads the same as RGBA and BGRA
      return n
    }, png.toString('base64'))
  }
  /** Two blocks over the whole tab that set visibility back on: a plain descendant, and one in a shadow root (as the document viewers have), which a rule on descendants cannot reach. */
  const probe = (tab: Locator) => tab.evaluate((item) => {
    const block = (box: string) => { const el = document.createElement('div'); el.style.cssText = `position:absolute;${box};z-index:5;background:#f0f;visibility:visible`; return el }
    const host = document.createElement('div')
    host.dataset.probe = ''
    host.attachShadow({ mode: 'open' }).append(block('inset:50% 0 0 0'))
    const plain = block('inset:0 0 50% 0')
    plain.dataset.probe = ''
    item.append(plain, host)
  })
  const unprobe = (tab: Locator) => tab.evaluate((item) => { for (const el of item.querySelectorAll('[data-probe]')) el.remove() })
  const item = (id: string) => page.locator('.stage-item').filter({ has: page.getByTestId('code-session') }).and(page.locator(`[data-tab="code:${id}"]`))
  const chip = (n: number) => page.locator('.top-rail .bs-tab').filter({ hasText: `Row bounds ${n}` }).first()
  await open(page, env, history(2), false, ['s1', 's2'])
  await openSessionTab(page, 's2')
  await expect(item('s1')).toHaveClass(/\bkept\b/)
  await probe(item('s1'))
  expect(await magenta(), 'the earlier tab is parked').toBe(0)
  await probe(item('s2'))
  expect(await magenta(), 'the probe does draw in the tab in front').toBeGreaterThan(10_000)
  await unprobe(item('s2'))
  await chip(1).click()
  await expect(item('s2')).toHaveClass(/\bkept\b/)
  await unprobe(item('s1'))
  await probe(item('s2'))
  expect(await magenta(), 'the later tab, painted after the one in front, is parked').toBe(0)
  // parked, it still has its full size: views measure themselves while they are behind another
  expect(await item('s2').boundingBox()).toEqual(await item('s1').boundingBox())
  expect(await item('s2').locator('.ct-scroll').evaluate((el) => el.clientHeight)).toBeGreaterThan(100)
})

test('settled transcript: rows never sit over prose while it is scrolled, resized, zoomed and expanded', async ({ page, env }) => {
  test.setTimeout(240_000)
  const size = await page.evaluate(() => [innerWidth, innerHeight] as const)
  const tab = await open(page, env, history(14), false)
  const box = tab.locator('.ct-scroll')
  try {
    const first = await clean(tab, 'as opened')
    expect(first.rows, 'the synthetic transcript draws work rows').toBeGreaterThan(5)
    expect(first.drawn, 'and replies with text on screen').toBeGreaterThan(0)
    console.log(`[settled] opened: ${first.rows} rows, ${first.drawn}/${first.texts} replies drawn`)

    // scrolling: jumps, small steps and real wheel input, read on the frames in between
    const height = await box.evaluate((el) => el.scrollHeight)
    for (const top of [0, height / 3, height / 2, height, 0, height]) { await scrollTo(tab, top); expect(await frames(tab, 4), `frames after a jump to ${Math.round(top)}`).toEqual([]); await clean(tab, `scrolled to ${Math.round(top)}`) }
    await scrollTo(tab, 0)
    await box.hover()
    for (let i = 0; i < 40; i++) { await page.mouse.wheel(0, 420); if (i % 4 === 0) { expect(await frames(tab, 2), `frames during wheel step ${i}`).toEqual([]); await clean(tab, `wheel step ${i}`) } }
    for (let i = 0; i < 40; i++) { await page.mouse.wheel(0, -420); if (i % 4 === 0) await clean(tab, `wheel up step ${i}`) }

    // resizing: every reply re-wraps, the ones off screen included; then each part of the lane is brought back into view
    for (const w of [900, 1500, 760, 1280]) {
      await setMainSize(env.app, page, w, 800)
      await expect.poll(() => page.evaluate(() => innerWidth)).toBe(w)
      expect(await frames(tab, 4), `frames after resizing to ${w}`).toEqual([])
      const h = await box.evaluate((el) => el.scrollHeight)
      for (const top of [h, h / 2, 0, h / 4, h]) { await scrollTo(tab, top); expect(await frames(tab, 3), `frames at ${w}, scrolled to ${Math.round(top)}`).toEqual([]); await clean(tab, `width ${w}, scrolled to ${Math.round(top)}`) }
    }

    // expansion: a work row, then every fold in view, read during the open transition and after
    await scrollTo(tab, 'end')
    const chev = tab.locator('.ct-lane button.tl-row[aria-expanded="false"]').last()
    if (await chev.count()) { await chev.click(); expect(await frames(tab, 16), 'frames while a work row opens').toEqual([]); await clean(tab, 'a work row open') }
    const folds = tab.locator('.tl-foldbtn[aria-expanded="false"]')
    const nFolds = await folds.count()
    for (let i = 0; i < Math.min(nFolds, 4); i++) {
      await tab.locator('.tl-foldbtn[aria-expanded="false"]').last().scrollIntoViewIfNeeded()
      await tab.locator('.tl-foldbtn[aria-expanded="false"]').last().click()
      expect(await frames(tab, 16), `frames while fold ${i} opens`).toEqual([])
      await clean(tab, `fold ${i} open`)
    }
    const after = await clean(tab, 'folds open')
    console.log(`[settled] expanded: ${nFolds} folds, ${after.rows} rows, ${after.drawn}/${after.texts} replies drawn`)
    const h2 = await box.evaluate((el) => el.scrollHeight)
    for (const top of [0, h2 / 2, h2]) { await scrollTo(tab, top); expect(await frames(tab, 3)).toEqual([]); await clean(tab, `folds open, scrolled to ${Math.round(top)}`) }

    // Text size (a zoom on <html>): larger text re-wraps every reply
    const settings = await (await fetch(`${env.url}/api/settings`, { headers: { authorization: `Bearer ${env.token}` } })).json() as Record<string, unknown>
    const put = (density: string) => fetch(`${env.url}/api/settings`, { method: 'PUT', headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ ...settings, density }) })
    try {
      await put('comfortable')
      await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).zoom)).not.toBe('1')
      expect(await frames(tab, 4), 'frames after the zoom').toEqual([])
      const h3 = await box.evaluate((el) => el.scrollHeight)
      for (const top of [h3, h3 / 2, 0, h3]) { await scrollTo(tab, top); expect(await frames(tab, 3)).toEqual([]); await clean(tab, `zoomed, scrolled to ${Math.round(top)}`) }
    } finally { await put(String(settings.density ?? 'default')) }
  } finally {
    await setMainSize(env.app, page, size[0], size[1])
  }
})

test('live turn: streamed prose, the reply that replaces it and the rows after it keep their own space', async ({ page, env }) => {
  test.setTimeout(240_000)
  const size = await page.evaluate(() => [innerWidth, innerHeight] as const)
  const tab = await open(page, env, [...history(6), { seq: 0, kind: 'note', text: 'Owner: now the live part', from: 'owner' }].map((e, i) => ({ ...e, seq: i + 1 })), true)
  const box = tab.locator('.ct-scroll')
  const cc = <T>(fn: string, arg: unknown) => page.evaluate(([fn, arg]) => (window as unknown as { __cc: Record<string, (a: unknown) => T> }).__cc[fn as string]!(arg), [fn, arg] as const)
  try {
    await expect.poll(() => cc<boolean>('up', null), { timeout: 20_000 }).toBe(true)
    await clean(tab, 'live, as opened')
    let n = 0
    const step = async (follow: boolean, mid?: () => Promise<void>) => {
      const k = n++
      const text = reply(100 + k)
      // the reply streams in a few characters at a time
      for (let at = 40; at < text.length; at += 90) { await cc('partial', text.slice(0, at)); if (at % 360 === 40) expect(await frames(tab, 2), `frames while reply ${k} streams`).toEqual([]) }
      await cc('partial', text)
      if (follow) await expect(tab.getByTestId('ct-partial')).toBeVisible()
      await clean(tab, `reply ${k} streamed`)
      await mid?.()
      // the finished text replaces the streamed row; tool calls follow it at once
      const id = `live${k}`
      await cc('push', [{ kind: 'text', text }, { kind: 'tool_use', id: `${id}a`, name: 'Bash', input: { command: `pnpm test live-${k}`, description: `Run live ${k}` } }])
      expect(await frames(tab, 6), `frames after reply ${k} settled`).toEqual([])
      await clean(tab, `reply ${k} settled, a call running`)
      await cc('push', [{ kind: 'tool_result', toolUseId: `${id}a`, tail: 'ok', isError: false }, { kind: 'tool_use', id: `${id}b`, name: 'Read', input: { file_path: `/repo/src/live-${k}.ts` } }, { kind: 'tool_result', toolUseId: `${id}b`, tail: 'x', isError: false }, { kind: 'tool_use', id: `${id}c`, name: 'Edit', input: { file_path: `/repo/src/live-${k}.ts`, old_string: 'a', new_string: 'b' } }, { kind: 'tool_result', toolUseId: `${id}c`, tail: 'done', isError: false }])
      expect(await frames(tab, 6), `frames after the calls of reply ${k}`).toEqual([])
      await clean(tab, `calls of reply ${k} done`)
    }
    // following the foot of the transcript
    for (let i = 0; i < 4; i++) await step(true)
    // the live row's list open while more arrives
    const liveRow = tab.locator('[data-testid="tl-live"] button.tl-row')
    if (await liveRow.count()) { await liveRow.first().click(); expect(await frames(tab, 16), 'frames while the live list opens').toEqual([]); await clean(tab, 'live list open') }
    await step(false)
    // reading further up while replies and rows arrive off screen, then coming back to them
    await scrollTo(tab, 0)
    for (let i = 0; i < 4; i++) await step(false)
    await clean(tab, 'scrolled up, rows arrived below')
    const h = await box.evaluate((el) => el.scrollHeight)
    for (const top of [h / 2, h * 0.8, h]) { await scrollTo(tab, top); expect(await frames(tab, 4), `frames back down at ${Math.round(top)}`).toEqual([]); await clean(tab, `back down at ${Math.round(top)}`) }
    // a resize in the middle of a streamed reply
    await step(false, async () => { await setMainSize(env.app, page, 820, 700); await expect.poll(() => page.evaluate(() => innerWidth)).toBe(820); expect(await frames(tab, 4), 'frames after a resize mid-stream').toEqual([]); await clean(tab, 'resized mid-stream') })
    await scrollTo(tab, 'end')
    await step(false, async () => { await setMainSize(env.app, page, 1400, 900); await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1400); await clean(tab, 'widened mid-stream') })
    const h2 = await box.evaluate((el) => el.scrollHeight)
    for (const top of [0, h2 / 2, h2]) { await scrollTo(tab, top); expect(await frames(tab, 3)).toEqual([]); await clean(tab, `after the live turn, scrolled to ${Math.round(top)}`) }
    const end = await bounds(tab)
    console.log(`[live] ${n} streamed replies: ${end.rows} rows, ${end.drawn}/${end.texts} replies drawn`)
  } finally {
    await setMainSize(env.app, page, size[0], size[1])
  }
})
