import { readFileSync, writeFileSync } from 'node:fs'
import type { Locator, Page } from '@playwright/test'
import { expect, openBotChat, setMainSize, SHOWN_CHAT, shownChat, test } from '../fixtures'
import { openSessions } from '../stage'

// Coding session text is the reading size (15/22, was 13/20) for the owner's and the worker's prose, and a Bot reply's prose wraps at 72ch however wide Chat width makes the column,
// while tables and code keep the column. Measured wide, narrow and zoomed (Text size: Comfortable); the numbers are printed for the PR.
const WORDS = 'The quick brown fox jumps over the lazy dog while the careful reviewer reads every single line of the reply. '
const PARA = WORDS.repeat(6).trim()
const TABLE = `| file | change | reason | owner | risk | follow up | status | notes |\n|---|---|---|---|---|---|---|---|\n${[1, 2].map((i) => `| packages/server/src/plugins/example/handler-${i}.ts | rewrote the retry loop | the old one dropped the last attempt | platform team | low, covered by tests | watch the nightly run | merged | ${WORDS.slice(0, 60)} |`).join('\n')}`
const CODE = '```ts\nexport const measure = (el: HTMLElement): number => Math.round(el.getBoundingClientRect().width) // ' + 'a long line that needs the whole column '.repeat(4) + '\n```'
const SAMPLE = `## A heading that is long enough to wrap when the column is narrow, and stays inside the reading measure when it is wide\n\n${PARA}\n\n- ${WORDS.repeat(2).trim()}\n- A short item\n\n> ${WORDS.repeat(2).trim()}\n\n${TABLE}\n\n${CODE}\n\n${PARA}\n`

type Env = { url: string; token: string }
const call = async (env: Env, method: string, path: string, body?: unknown): Promise<any> => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json()
}
const setLook = async (env: Env, patch: Record<string, unknown>) => call(env, 'PUT', '/api/settings', { ...(await call(env, 'GET', '/api/settings')), ...patch })

/** Layout numbers for one rendered reply (`root` holds the `.md`). Widths are CSS px as getBoundingClientRect reports them; `measure` is a 72ch box in the reply's own font, measured the same way. */
const metrics = (root: Locator) => root.evaluate((el) => {
  const md = el.querySelector('.md')!
  const w = (n: Element | null) => (n ? Math.round(n.getBoundingClientRect().width * 10) / 10 : -1)
  const right = (n: Element | null) => (n ? Math.round(n.getBoundingClientRect().right * 10) / 10 : -1)
  const p = md.querySelector(':scope > p')!
  const probe = document.createElement('div'); probe.style.cssText = 'position:absolute;visibility:hidden;width:72ch;height:1px'
  md.appendChild(probe); const measure = w(probe); probe.remove()
  // characters on the paragraph's first line
  const node = p.firstChild as Text, r = document.createRange()
  let top = NaN, chars = 0
  for (let i = 0; i < node.length; i++) { r.setStart(node, i); r.setEnd(node, i + 1); const t = r.getBoundingClientRect().top; if (Number.isNaN(top)) top = t; if (Math.abs(t - top) > 4) break; chars++ }
  const cs = getComputedStyle(p)
  return {
    fontSize: cs.fontSize, lineHeight: cs.lineHeight, chars, measure, md: w(md), p: w(p), pRight: right(p),
    heading: w(md.querySelector(':scope > h2')), headingRight: right(md.querySelector(':scope > h2')), list: w(md.querySelector(':scope > ul')), quote: w(md.querySelector(':scope > blockquote')),
    tableBox: w(md.querySelector('.md-table')), table: w(md.querySelector('table')), tableFont: getComputedStyle(md.querySelector('table')!).fontSize,
    code: w(md.querySelector('.codeblock')), codeFont: getComputedStyle(md.querySelector('.codeblock pre')!).fontSize,
  }
})
const overflowX = (l: Locator) => l.evaluate((el) => el.scrollWidth - el.clientWidth)
const zoom = (page: Page) => page.evaluate(() => getComputedStyle(document.documentElement).zoom)

test('a Bot reply\'s prose stops at 72ch in a wide column; tables and code keep the column; narrow and zoomed still fit', async ({ page, env }) => {
  test.setTimeout(180_000)
  const raw = readFileSync(env.fakeScript, 'utf8')
  const before = await call(env, 'GET', '/api/settings')
  writeFileSync(env.fakeScript, JSON.stringify({ ...(JSON.parse(raw) as Record<string, unknown>), 'measure-sample': { match: 'measure-sample', tool: 'none', input: {}, reply: SAMPLE } }))
  try {
    await setMainSize(env.app, page, 1600, 1000)
    await openBotChat(page, 'Bot 11')
    if ((await page.locator('.chat-stage').getAttribute('data-stage')) === 'on') await page.keyboard.press('ControlOrMeta+i') // the chat alone: the widest pane the window gives
    const box = shownChat(page).box
    await box.fill('measure-sample')
    await box.press('Enter')
    const reply = page.locator(`${SHOWN_CHAT} .assistant`).filter({ has: page.locator('.md table') }).last()
    await expect(reply.locator('.codeblock')).toBeVisible({ timeout: 30_000 })
    await expect(page.locator(`${SHOWN_CHAT} .md.streaming`)).toHaveCount(0, { timeout: 15_000 })
    const col = shownChat(page).column
    const colW = () => col.evaluate((el) => Math.round(el.getBoundingClientRect().width))

    for (const bubbles of ['off', 'on'] as const) {
      for (const chatWidth of ['default', 'wide', 'full'] as const) {
        await setLook(env, { messageBubbles: bubbles, chatWidth, density: 'default' })
        await expect(shownChat(page).transcript).toHaveClass(bubbles === 'on' ? /bubbles/ : /^(?!.*bubbles)/)
        await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--col-w'))).toBe({ default: '', wide: '1200px', full: '100%' }[chatWidth])
        const m = await metrics(reply), c = await colW()
        console.log(`[bot 1600 bubbles:${bubbles} width:${chatWidth}] column ${c}, 72ch ${m.measure}, paragraph ${m.p} (${m.chars} chars on line 1), heading ${m.heading}, list ${m.list}, table box ${m.tableBox} (table ${m.table}), code ${m.code}, text ${m.fontSize}/${m.lineHeight}, code ${m.codeFont}, table ${m.tableFont}`)
        expect(c, 'the column is wider than the measure, so the cap is what limits the prose').toBeGreaterThan(m.measure + 100)
        for (const k of ['p', 'list', 'quote', 'heading'] as const) expect(Math.abs(m[k] - m.measure), `${k} is 72ch wide`).toBeLessThanOrEqual(1)
        expect(Math.abs(m.headingRight - m.pRight), 'a heading ends where the paragraphs do').toBeLessThanOrEqual(1)
        expect(m.code, 'code keeps the column').toBeGreaterThanOrEqual(m.md - 1)
        expect(m.tableBox, 'the table keeps the column').toBeGreaterThanOrEqual(m.md - 1)
        expect(m.table, 'a wide table is wider than the prose').toBeGreaterThan(m.measure + 50)
        expect(m.md, 'the reply itself is as wide as its table and code need').toBeGreaterThan(m.measure + 50)
        expect([m.fontSize, m.lineHeight, m.codeFont, m.tableFont]).toEqual(['15px', '22px', '13px', '13px']) // Bot chat sizes are not part of this change
        expect(await overflowX(shownChat(page).transcript)).toBeLessThanOrEqual(1)
      }
    }

    // zoom: Text size Comfortable is a 1.07 zoom on <html>; the measure scales with the text, so a line holds the same characters
    await setLook(env, { messageBubbles: 'off', chatWidth: 'wide', density: 'default' })
    await expect.poll(() => zoom(page)).toBe('1')
    const plain = await metrics(reply)
    await setLook(env, { density: 'comfortable' })
    await expect.poll(() => zoom(page)).toBe('1.07')
    const zoomed = await metrics(reply)
    console.log(`[bot 1600 zoom 1.07 width:wide] 72ch ${zoomed.measure}, paragraph ${zoomed.p} (${zoomed.chars} chars on line 1; ${plain.chars} at zoom 1), code ${zoomed.code}`)
    expect(Math.abs(zoomed.p - zoomed.measure)).toBeLessThanOrEqual(1)
    expect(Math.abs(zoomed.chars - plain.chars)).toBeLessThanOrEqual(1)
    expect(zoomed.code).toBeGreaterThan(zoomed.p + 50)
    await setLook(env, { density: 'default' })
    await expect.poll(() => zoom(page)).toBe('1')

    // narrow: the pane is under the measure, so the prose takes the pane and nothing runs off the side
    for (const [w, bubbles] of [[900, 'off'], [640, 'off'], [640, 'on'], [480, 'off']] as const) {
      await setLook(env, { messageBubbles: bubbles, chatWidth: 'wide' })
      await setMainSize(env.app, page, w, 700)
      await expect.poll(() => page.evaluate(() => innerWidth)).toBe(w)
      await expect(shownChat(page).transcript).toHaveClass(bubbles === 'on' ? /bubbles/ : /^(?!.*bubbles)/)
      await expect(reply).toBeVisible()
      const m = await metrics(reply), c = await colW()
      console.log(`[bot ${w} bubbles:${bubbles} width:wide] column ${c}, 72ch ${m.measure}, paragraph ${m.p} (${m.chars} chars on line 1), table box ${m.tableBox}, code ${m.code}`)
      for (const k of ['p', 'list', 'quote', 'heading', 'tableBox', 'code'] as const) expect(m[k], `${k} fits the column at ${w}`).toBeLessThanOrEqual(c + 1)
      expect(m.p).toBeLessThanOrEqual(m.measure + 1)
      if (c < m.measure) expect(m.p, 'under the measure the prose takes what the pane has').toBeGreaterThan(c - 40)
      expect(await overflowX(shownChat(page).transcript)).toBeLessThanOrEqual(1)
    }
  } finally {
    writeFileSync(env.fakeScript, raw)
    await call(env, 'PUT', '/api/settings', { ...(await call(env, 'GET', '/api/settings')), messageBubbles: before.messageBubbles, chatWidth: before.chatWidth, density: before.density })
  }
})

async function stubSession(page: Page, agentId: string, sessionId: string, text: string, owner: string) {
  await page.addInitScript(({ agentId, sessionId, text, owner }) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const session = { id: 's1', agentId, repoId: 'r1', cwd: '/repo', title: 'Reading size', prompt: 'p', source: 'agent', engine: 'claude-code', model: 'claude-sonnet-4-5', branch: 'main', state: 'idle', live: false, phase: 'ready', files: [], costUsd: 0.1, turns: 1, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 200_000 }
    const ev = (seq: number, e: Record<string, unknown>) => ({ seq, at: now - 100_000 + seq * 1000, ...e })
    const events = [ev(1, { kind: 'status', state: 'running' }), ev(2, { kind: 'note', text: `Owner: ${owner}`, from: 'owner', first: true }), ev(3, { kind: 'text', text }), ev(4, { kind: 'result', costUsd: 0.1, turns: 1, durationMs: 1000, subtype: 'success' })]
    window.fetch = async (input, init) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      const p = u.pathname
      if (p === `/api/agents/${agentId}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 'rs-1', agentId, sessionId, createdAt: now, body: { kind: 'notice', text: 'Stubbed' } }], hasMore: false })
      if (p === '/api/claude-code/sessions') return json([session])
      const m = /^\/api\/claude-code\/sessions\/s1(\/.*)?$/.exec(p)
      if (m) {
        const rest = m[1] ?? ''
        if (rest === '') return json(session)
        if (rest === '/events') return json(events)
        if (rest === '/rewind-points') return json({ points: [] })
        if (rest === '/folder') return json({ gone: false, cwd: '/repo' })
        if (rest === '/diff') return json({ base: 'origin/main', files: [] })
        if (rest === '/git') return json({ branch: 'main', base: 'main', forge: { kind: 'github', label: 'GitHub', noun: 'pull request' }, changed: [], can: {} })
        if (rest === '/details') return json({ machine: 'Mac', cwd: '/repo', editors: [], live: false, forge: 'github' })
        if (/^\/(ports|shells|scripts|lineage|branches)$/.test(rest)) return json(rest === '/ports' ? { ports: [] } : rest === '/lineage' ? { items: [] } : rest === '/scripts' ? { pm: 'npm', scripts: [], baseKnown: true, changed: [] } : rest === '/branches' ? { current: 'main', branches: ['main'] } : [])
      }
      return orig(input, init)
    }
  }, { agentId, sessionId, text, owner })
}

test('coding session: the owner\'s and the worker\'s prose are 15/22; code, tables and work rows keep their size; narrow and zoomed still fit', async ({ page, env }) => {
  test.setTimeout(180_000)
  const before = await call(env, 'GET', '/api/settings')
  const agents = await call(env, 'GET', '/api/agents') as { id: string; currentSessionId: string }[]
  await stubSession(page, env.throwaway, agents.find((a) => a.id === env.throwaway)!.currentSessionId, SAMPLE, WORDS.repeat(3).trim())
  try {
    await setMainSize(env.app, page, 1600, 1000)
    await page.reload()
    await page.locator('.rail').waitFor()
    await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
    await openSessions(page)
    await page.getByTestId('sessions-panel').locator('[data-session="s1"]').click()
    const tab = page.getByTestId('code-session').last()
    const text = tab.locator('.ct-text[data-seq]').filter({ has: page.locator('.md table') })
    await expect(text.locator('.codeblock')).toBeVisible({ timeout: 20_000 })
    const bubble = tab.locator('.ct-owner .ct-bubble').first()
    const lane = tab.locator('.ct-lane')
    const read = async () => ({
      m: await metrics(text), lane: await lane.evaluate((el) => Math.round(el.getBoundingClientRect().width)),
      bubble: await bubble.evaluate((el) => { const cs = getComputedStyle(el); return { fontSize: cs.fontSize, lineHeight: cs.lineHeight, width: Math.round(el.getBoundingClientRect().width) } }),
      box: await tab.locator('.ct-composer textarea').evaluate((el) => getComputedStyle(el).fontSize),
    })
    const check = async (label: string, laneMax: number) => {
      const r = await read()
      console.log(`[coding ${label}] lane ${r.lane}, 72ch ${r.m.measure}, paragraph ${r.m.p} (${r.m.chars} chars on line 1), table box ${r.m.tableBox}, code ${r.m.code}, text ${r.m.fontSize}/${r.m.lineHeight}, owner bubble ${r.bubble.fontSize}/${r.bubble.lineHeight} ${r.bubble.width} wide, message box ${r.box}, code ${r.m.codeFont}, table ${r.m.tableFont}`)
      expect([r.m.fontSize, r.m.lineHeight], 'worker prose').toEqual(['15px', '22px'])
      expect([r.bubble.fontSize, r.bubble.lineHeight], 'owner bubble').toEqual(['15px', '22px'])
      expect(r.box, 'the message box is the same size as the messages (Prompt text size default)').toBe('15px')
      expect([r.m.codeFont, r.m.tableFont], 'code and tables keep their size').toEqual(['13px', '13px'])
      expect(r.lane).toBeLessThanOrEqual(laneMax)
      for (const k of ['p', 'heading', 'tableBox', 'code'] as const) expect(r.m[k], `${k} fits the lane`).toBeLessThanOrEqual(r.lane + 1)
      expect(r.m.code, 'code keeps the lane').toBeGreaterThanOrEqual(r.m.md - 1)
      expect(r.bubble.width).toBeLessThanOrEqual(Math.ceil(r.lane * 0.8) + 1)
      expect(await overflowX(tab.locator('.ct-scroll'))).toBeLessThanOrEqual(1)
      return r
    }
    await check('1600', 736)
    // Chat width is a Bot-chat setting: the coding lane stays 736 whatever it says
    await setLook(env, { chatWidth: 'full' })
    await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--col-w'))).toBe('100%')
    await check('1600 width:full', 736)
    await setLook(env, { chatWidth: before.chatWidth })
    // zoom
    await setLook(env, { density: 'comfortable' })
    await expect.poll(() => zoom(page)).toBe('1.07')
    await check('1600 zoom 1.07', 736 * 1.07 + 1)
    await setLook(env, { density: 'default' })
    await expect.poll(() => zoom(page)).toBe('1')
    // narrow
    for (const w of [900, 640, 480]) {
      await setMainSize(env.app, page, w, 700)
      await expect.poll(() => page.evaluate(() => innerWidth)).toBe(w)
      await expect(text).toBeVisible()
      await check(String(w), 736)
    }
    // the plan card's body is a .ct-text too and stays at the card's 13px, whichever stylesheet loaded last
    const plan = await tab.evaluate((el) => { const d = document.createElement('div'); d.className = 'ct-plan-body ct-text'; el.appendChild(d); const cs = getComputedStyle(d); const out = [cs.fontSize, cs.lineHeight]; d.remove(); return out })
    expect(plan).toEqual(['13px', '20px'])
  } finally {
    await call(env, 'PUT', '/api/settings', { ...(await call(env, 'GET', '/api/settings')), chatWidth: before.chatWidth, density: before.density })
  }
})
