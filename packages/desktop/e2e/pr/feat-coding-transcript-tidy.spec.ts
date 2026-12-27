import type { Locator } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openSessionTab } from '../stage'

// The coding tab's transcript in a stubbed session: a question and its answer on one row, a Bot's long prompt folded, one scroll area with a resize handle for command output,
// and a double-click that takes the whole of an inline code. SHOT_DIR, when set, receives light/dark screenshots named by the project.
const SHOTS = process.env.SHOT_DIR
test.beforeEach(({}, info) => { info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }) })

type Ev = Record<string, unknown>
const ask = (id: string, ...qs: string[]): Ev => ({ kind: 'tool_use', id, name: 'AskUserQuestion', input: { questions: qs.map((question) => ({ question, header: 'Pick', multiSelect: false, options: [{ label: 'A' }, { label: 'B' }] })) } })
const note = (text: string, card?: Ev, x: Ev = {}): Ev => ({ kind: 'note', text, ...(card ? { ask: card } : {}), ...x })
const result = (id: string, tail: string, isError = false): Ev => ({ kind: 'tool_result', toolUseId: id, tail, isError })
const end = (reply: string): Ev[] => [{ kind: 'text', text: reply }, { kind: 'result', costUsd: 0.1, turns: 1, durationMs: 9_000, subtype: 'success' }]
const owner = (text: string): Ev => ({ kind: 'note', text: `Owner: ${text}`, from: 'owner' })

const Q1 = 'Should the tide data come from the harbour feed or the national one?'
const LONG_A = 'Use the harbour feed for the three ports we already cover, fall back to the national feed when it is more than an hour old, and say on the page which of the two a number came from'
const answered: Ev[] = [
  owner('add live tide data'),
  ask('c1', Q1), note('Waiting for your answer: Claude Code: Pick', { id: 'e1', call: 'c1', state: 'waiting', questions: [Q1] }),
  note('Answered', { id: 'e1', call: 'c1', state: 'answered', questions: [Q1], answers: [{ text: 'Harbour feed' }] }), result('c1', `User has answered your questions: "${Q1}"="Harbour feed". You can now continue with the user's answers in mind.`),
  ...end('The page reads the harbour feed now.'),
  owner('and the rest of it'),
  ask('c2', 'Which feed when both are up?', 'How often?'), note('Waiting for your answer: Claude Code: Pick', { id: 'e2', call: 'c2', state: 'waiting', questions: ['Which feed when both are up?', 'How often?'] }),
  note('Answered', { id: 'e2', call: 'c2', state: 'answered', questions: ['Which feed when both are up?', 'How often?'], answers: [{ text: LONG_A, files: ['f1'] }, { text: 'Every 10 minutes' }] }, { attachments: [{ id: 'f1', name: 'ports.csv', kind: 'text', mime: 'text/csv', size: 12 }] }),
  ...end('Both feeds are wired in.'),
  owner('an older session'), // the notes carry no data: the answer is only in the call's result
  ask('c3', 'Keep the old page?'), note('Waiting for your answer: Claude Code: Pick'), note('Answered'), result('c3', 'User has answered your questions: "Keep the old page?"="Yes, for a month". You can now continue with the user\'s answers in mind.'),
  ...end('Kept.'),
  owner('two more'),
  ask('c4', 'Rename the route?'), note('Waiting for your answer: Claude Code: Pick', { id: 'e4', call: 'c4', state: 'waiting', questions: ['Rename the route?'] }), note('Dismissed', { id: 'e4', call: 'c4', state: 'dismissed', questions: ['Rename the route?'] }), result('c4', 'The owner dismissed the question without answering; make a reasonable assumption and say so', true),
  ask('c5', 'Add a chart?'), note('Waiting for your answer: Claude Code: Pick', { id: 'e5', call: 'c5', state: 'waiting', questions: ['Add a chart?'] }), note('No answer in time', { id: 'e5', call: 'c5', state: 'timeout', questions: ['Add a chart?'] }), result('c5', 'No answer in time; make a reasonable assumption and say so', true),
  ask('c6', 'Which port first?'), result('c6', 'Tabs could not show those questions. Ask the owner in plain text instead.', true), // refused before there was a card
  ...end('I kept the route and left the chart out.'),
]
const PROMPT = ['Replace the sliding window in the rate limiter with a token bucket.', '', 'Keep `allow()` as it is, so no caller changes.', 'Cover a full burst, a refill and a clock that goes backwards.', '', ...Array.from({ length: 60 }, (_, i) => `Step ${i + 1}: read the module again and check that what it says about refills is still true, then go on to the next one.`), 'Finish with the word periwinkle.'].join('\n')
const prompted: Ev[] = [
  { kind: 'note', text: `Bot: ${PROMPT}`, from: 'bot', botId: 'b1', first: true }, ...end('The limiter is a **token bucket** now.'),
  { kind: 'note', text: 'Bot: thanks, that is all', from: 'bot', botId: 'b1' }, owner(Array.from({ length: 6 }, (_, i) => `The owner's own line ${i + 1}`).join('\n')), ...end('Noted.'),
]
const LINES = Array.from({ length: 80 }, (_, i) => `ok ${i + 1} - tests/tide-${i + 1}.test.ts`).join('\n')
const command: Ev[] = [
  owner('run the tests'),
  { kind: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'pnpm test' } }, result('b1', LINES),
  { kind: 'text', text: 'Now the short one.' },
  { kind: 'tool_use', id: 'b2', name: 'Bash', input: { command: 'git status --short' } }, result('b2', ' M src/tide.ts'),
  { kind: 'text', text: 'Run `pnpm test:scoped --no-e2e` first.\n\n```sh\npnpm test:scoped --no-e2e\n```' },
]

async function boot(page: any, env: any, o: { events: Ev[]; question?: string; running?: boolean }) {
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  await page.addInitScript(({ agentId, sessionId, o }: any) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    const now = Date.now(), state = o.question ? 'waiting' : o.running ? 'running' : 'idle'
    const ev = o.events.map((e: any, i: number) => ({ seq: i + 1, at: now - (o.events.length - i) * 2000, ...e }))
    const waiting = o.question ? { kind: 'question', entryId: 'e1', title: 'Claude Code: Pick' } : undefined
    const session = () => ({ id: 's1', agentId, repoId: 'r1', cwd: '/repo', title: 'Add tide data', prompt: 'p', source: 'agent', engine: 'claude-code', model: 'claude-sonnet-4-5', branch: 'cc/tide', state, live: state !== 'idle', files: [], costUsd: 0.42, turns: 2, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 200_000, startedAt: now - 60_000, result: { at: now, base: 'origin/main' }, ...(waiting ? { waiting } : {}) })
    const data = { sessionId: 's1', title: 'Add tide data', repo: 'repo', branch: 'cc/tide', state: 'running', live: true, phase: 'running', files: [], filesCount: 0, costUsd: 0.42, turns: 2, startedAt: now - 60_000 }
    window.fetch = async (input: any, init?: any) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      const p = u.pathname
      if (p === `/api/agents/${agentId}/transcript`) return json({ entries: [
        { seq: 1, updatedSeq: 1, entryId: 'm1', agentId, sessionId, createdAt: now, body: { kind: 'assistant_text', streaming: false, text: 'The flag is `--no-e2e --dry-run` for now.' } },
        { seq: 2, updatedSeq: 2, entryId: 'm2', agentId, sessionId, createdAt: now, body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', state: 'active', fallback: 'Coding "Add tide data"', data } }] })
      if (p === '/api/claude-code/sessions') return json([session()])
      if (p === '/api/claude-code/sessions/s1') return json(session())
      if (p === '/api/claude-code/sessions/s1/events') return json(ev.filter((e: any) => e.seq > Number(u.searchParams.get('after') ?? 0)))
      if (o.running && p === '/api/claude-code/sessions/s1/events/stream') return new Response(new ReadableStream({ start(c) { // a running command's output, pushed by the test
        const send = (event: string, data: unknown) => c.enqueue(new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`))
        let seq = ev.length
        ;(window as any).printed = (text: string) => send('output', { id: 'x1', text })
        ;(window as any).replied = (text: string) => send('ev', { seq: ++seq, at: Date.now(), kind: 'text', text })
      } }), { headers: { 'content-type': 'text/event-stream' } })
      if (p === '/api/claude-code/sessions/s1/question') return json(o.question ? { entryId: 'e1', title: 'Claude Code: Pick', questions: [{ id: 'q1', header: 'Pick', question: o.question, multi: false, options: [{ id: 'o1', label: 'Harbour feed' }, { id: 'o2', label: 'National feed' }] }] } : null)
      if (p.startsWith('/api/claude-code/sessions/s1/git')) return json({ branch: 'cc/tide', base: 'main', forge: { kind: 'github', label: 'GitHub', noun: 'pull request' }, dirty: false, changed: [], changedCount: 0, working: false, hooks: false, upstream: false, ahead: 0, behind: 0, pushed: false, can: { commit: 'Nothing to commit.' }, next: null })
      if (/\/api\/coding\/terminals/.test(p)) return json(p === '/api/coding/terminals' ? [] : { ok: true })
      return orig(input, init)
    }
  }, { agentId: env.throwaway, sessionId, o })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
}
async function openTab(page: any): Promise<Locator> {
  await openSessionTab(page, 's1')
  if (await page.locator('.cs-chat.over').isVisible()) { await page.keyboard.press('ControlOrMeta+o'); await expect(page.locator('.cs-chat.over')).toHaveCount(0) } // at 900px the chat lies over the tab: Full is the tab alone
  return page.getByTestId('code-session').locator('.ct-scroll')
}
const shot = async (page: any, name: string, info: any) => { if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: `${SHOTS}/${name}-${info.project.name}.png` }) } }
const color = (l: Locator): Promise<string> => l.evaluate((el) => getComputedStyle(el).color)
const cut = (l: Locator): Promise<boolean> => l.evaluate((el) => el.scrollWidth > el.clientWidth)
/** The match find is on, when all of it can be seen: inside the transcript's window, and not past the edge of a line, a fold or a box that cuts it off; else ''. */
const matchInView = (scroll: Locator): Promise<string> => scroll.evaluate((el) => {
  const m = [...((CSS as any).highlights.get('thread-find-current') ?? [])][0] as Range | undefined, r = m?.getBoundingClientRect()
  if (!m || !r?.width || !el.contains(m.startContainer)) return ''
  for (let n = m.startContainer.parentElement; n; n = n === el ? null : n.parentElement) {
    const b = n.getBoundingClientRect()
    if ((n === el || getComputedStyle(n).overflow !== 'visible') && (r.top < b.top || r.bottom > b.bottom || r.left < b.left || r.right > b.right)) return ''
  }
  return String(m)
})
const fromFoot = (scroll: Locator): Promise<number> => scroll.evaluate((el) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight))
const picked = (page: any): Promise<string> => page.evaluate(() => String(getSelection()))

test('a question and its answer are one row that opens to the full text', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  await boot(page, env, { events: answered })
  const scroll = await openTab(page)
  const rows = scroll.getByTestId('tl-ask')
  await expect(rows).toHaveCount(6, { timeout: 15_000 })
  await expect(scroll).not.toContainText('AskUserQuestion')
  await expect(scroll.locator('.ct-line.note')).toHaveCount(0) // "Waiting for your answer" and "Answered" are not rows of their own
  // The question is muted, the answer in the text colour and never cut while the question can give way.
  const first = rows.nth(0)
  await expect(first.locator('.tl-ask-q')).toHaveText(Q1)
  await expect(first.locator('.tl-ask-a')).toHaveText('Harbour feed')
  const text = await color(scroll.locator('.ct-text').first())
  expect(await color(first.locator('.tl-ask-a'))).toBe(text)
  expect(await color(first.locator('.tl-ask-q'))).not.toBe(text)
  expect(await cut(first.locator('.tl-ask-a'))).toBe(false)
  // Several questions: joined on one line, the long answer cut, nothing taller than a line.
  const many = rows.nth(1)
  await expect(many.locator('.tl-ask-q')).toHaveText('Which feed when both are up? \u00b7 How often?')
  await expect(many.locator('.tl-ask-a')).toHaveText(`${LONG_A} \u00b7 Every 10 minutes`)
  expect(await cut(many.locator('.tl-ask-a'))).toBe(true)
  expect((await many.locator('.tl-row').boundingBox())!.height).toBeLessThan(32)
  // The clock and the chevron are at the right end.
  await many.locator('.tl-row').hover()
  await expect(many.locator('.tl-time')).toBeVisible()
  const [line, time, chev] = await Promise.all(['.tl-row', '.tl-time', '.tl-chev'].map(async (s) => (await many.locator(s).boundingBox())!))
  expect(chev!.x + chev!.width).toBeGreaterThan(line!.x + line!.width - 12)
  expect(time!.x + time!.width).toBeLessThanOrEqual(chev!.x)
  // An older session's answer comes from the call's result; the other two say how they ended.
  await expect(rows.nth(2).locator('.tl-ask-a')).toHaveText('Yes, for a month')
  await expect(rows.nth(3)).toContainText('Rename the route?'); await expect(rows.nth(3).locator('.tl-ask-end')).toHaveText('Dismissed')
  await expect(rows.nth(4).locator('.tl-ask-end')).toHaveText('No answer in time')
  // One the owner never saw does not read as one they ignored, and opens to the reason.
  await expect(rows.nth(5)).toHaveAttribute('data-state', 'unseen'); await expect(rows.nth(5).locator('.tl-ask-end')).toHaveText('Not shown')
  await rows.nth(5).locator('.tl-row').click()
  await expect(rows.nth(5).locator('.tl-ask-why')).toHaveText('Tabs could not show those questions. Ask the owner in plain text instead.')
  await shot(page, 'question-not-shown', info)
  await first.scrollIntoViewIfNeeded()
  await shot(page, 'question-answered', info)
  // Open: every question with its own answer and file, nothing cut.
  await many.locator('.tl-row').click()
  const body = many.locator('.tl-ask-body')
  await expect(body.locator('dt')).toHaveText(['Which feed when both are up?', 'How often?'])
  await expect(body.locator('dd').nth(0)).toContainText(LONG_A); await expect(body.locator('dd').nth(0)).toContainText('ports.csv')
  await expect(body.locator('dd').nth(1)).toHaveText('Every 10 minutes')
  expect(await cut(body.locator('.tl-ask-full').first())).toBe(false)
  await shot(page, 'question-open', info)
})

test('a question nobody has answered yet says so', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  await boot(page, env, { events: answered.slice(0, 3), question: Q1 })
  const scroll = await openTab(page)
  const row = scroll.getByTestId('tl-ask')
  await expect(row).toHaveCount(1, { timeout: 15_000 })
  await expect(row).toHaveAttribute('data-state', 'waiting')
  await expect(row.locator('.tl-ask-end')).toHaveText('Waiting for your answer')
  await expect(page.getByTestId('ct-question')).toBeVisible() // answered from the card, as before
  await shot(page, 'question-waiting', info)
})

test('a Bot\u2019s long prompt is one line until opened, by a click or by find; the owner\u2019s messages are not folded', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  await boot(page, env, { events: prompted })
  const scroll = await openTab(page)
  const bot = scroll.locator('.ct-botsent')
  await expect(bot).toHaveCount(2, { timeout: 15_000 })
  const long = bot.nth(0), row = long.locator('.ct-botfold')
  await expect(row).toContainText('sent'); await expect(row).toContainText('Replace the sliding window in the rate limiter with a token bucket.')
  await expect(long).not.toContainText('Keep `allow()`')
  expect((await long.boundingBox())!.height).toBeLessThan(40)
  await expect(bot.nth(1)).toContainText('thanks, that is all'); await expect(bot.nth(1).getByRole('button')).toHaveCount(0) // a short one is as it was
  await expect(scroll.locator('.ct-owner .ct-bubble')).toContainText('own line 6')
  await shot(page, 'bot-prompt', info)
  await row.click()
  await expect(row).toHaveAttribute('aria-expanded', 'true')
  await expect(long).toContainText('Keep `allow()` as it is')
  await expect(long).not.toContainText('periwinkle') // past the 4,000 characters shown at first, behind Show more
  await expect(long.getByTestId('ct-showmore')).toBeVisible()
  await shot(page, 'bot-prompt-open', info)
  await row.click()
  await expect(long.locator('.collapse')).not.toHaveClass(/open/)
  // Find opens it, down to the last word.
  await page.keyboard.press('ControlOrMeta+f')
  await scroll.page().locator('.find-bar input').fill('periwinkle')
  await expect(row).toHaveAttribute('aria-expanded', 'true')
  await expect(long).toContainText('Finish with the word periwinkle.')
  // The match itself is brought into view, though the prompt around it is taller than the window.
  const inView = () => matchInView(scroll)
  const room = (await scroll.boundingBox())!.height
  await expect.poll(async () => (await long.boundingBox())!.height).toBeGreaterThan(room) // once it is open
  await expect.poll(inView).toBe('periwinkle')
  await shot(page, 'find-in-prompt', info)
  await page.locator('.find-bar input').fill('Step 3:')
  await expect.poll(inView).toBe('Step 3:')
  // A match that is not drawn as one piece of text has no place of its own: its row is shown.
  await page.locator('.find-bar input').fill('a **token bucket** now')
  await expect(scroll.locator('.ct-text', { hasText: 'The limiter is a token bucket now.' })).toBeInViewport({ ratio: 1 })
})

/** Find from where the reader is, with the word put in at once as a paste does: a fold is still opening when the view should move. */
const find = async (page: any, word: string) => {
  const tab = page.getByTestId('code-session')
  await tab.locator('.ct-composer textarea').focus() // the session's own find, not the chat's
  await page.keyboard.press('ControlOrMeta+f')
  await tab.locator('.find-bar input').fill(word, { timeout: 5_000 })
}
const later = Array.from({ length: 20 }, (_, i): Ev => ({ kind: 'text', text: `Later reply ${i + 1}\n\nand a second paragraph of it` }))
const folded: Record<string, Ev[]> = {
  'a Bot prompt': [{ kind: 'note', text: `Bot: ${['Tidy the port list.', '', 'Keep the order as it is.', 'Drop the ports that have closed.', 'Leave the one in Zanzibar alone.', '', 'Say what you dropped.'].join('\n')}`, from: 'bot', botId: 'b1', first: true }],
  'a question row': [ask('c1', 'Which port stays?', 'Why?'), note('Answered', { id: 'e1', call: 'c1', state: 'answered', questions: ['Which port stays?', 'Why?'], answers: [{ text: 'The one in Zanzibar' }, { text: LONG_A }] }), result('c1', 'User has answered your questions.')],
}
for (const [what, first] of Object.entries(folded)) for (const running of [false, true]) test(`find from the foot of ${running ? 'a session that is writing' : 'a session'} shows a match folded in ${what}`, async ({ page, env }) => {
  test.setTimeout(90_000)
  await boot(page, env, { running, events: [...first, ...later] })
  const scroll = await openTab(page)
  await expect(scroll).toContainText('Later reply 20', { timeout: 15_000 })
  await expect.poll(() => fromFoot(scroll)).toBeLessThanOrEqual(1)
  if (running) { // a reply every few frames, before the match is found and while the view goes to it
    await expect.poll(() => page.evaluate(() => typeof (window as any).replied)).toBe('function')
    await page.evaluate(() => { let n = 0; setInterval(() => { if (n < 100) (window as any).replied(`Streamed reply ${++n}`) }, 40) })
  }
  await find(page, 'zanzibar')
  await expect(scroll.locator('[data-seq="1"] [aria-expanded]')).toHaveAttribute('aria-expanded', 'true')
  await expect.poll(() => matchInView(scroll)).toBe('Zanzibar')
  if (running) await expect(scroll).toContainText('Streamed reply 100', { timeout: 15_000 })
  await page.waitForTimeout(300)
  expect(await matchInView(scroll)).toBe('Zanzibar') // and it stays there
})

for (const [what, events, word] of [['at the foot', later, 'reply 20'], ['in a session that does not fill the window', [{ kind: 'text', text: 'The only reply so far' }], 'only reply']] as const) test(`find with its match ${what} goes on following new replies`, async ({ page, env }) => {
  test.setTimeout(90_000)
  await boot(page, env, { running: true, events: [...events] })
  const scroll = await openTab(page)
  await expect(scroll).toContainText(word, { timeout: 15_000 })
  await expect.poll(() => fromFoot(scroll)).toBeLessThanOrEqual(1)
  await expect.poll(() => page.evaluate(() => typeof (window as any).replied)).toBe('function')
  await find(page, word)
  await expect.poll(() => matchInView(scroll)).toBe(word)
  await page.waitForTimeout(600) // past the scroll to it
  for (let i = 1; i <= 24; i++) await page.evaluate((i: number) => (window as any).replied(`Streamed reply ${i}\n\nand a second paragraph`), i)
  await expect(scroll).toContainText('Streamed reply 24')
  await expect.poll(() => fromFoot(scroll)).toBeLessThanOrEqual(1)
})

// More rows than are drawn at first (300), so the match is in one that is not there yet. Some replies are far taller than one that has not been laid out is taken to be.
const many = Array.from({ length: 330 }, (_, i): Ev => ({ kind: 'text', text: `Later reply ${i + 1}${'\n\nand another paragraph of it'.repeat(i % 5 ? 1 : 12)}` }))
const lines = (n: number, word: string) => Array.from({ length: n }, (_, i) => `${word} ${i + 1}: check that what the page says about the tide is still true, then go on to the next one.`)
const answeredWith = (text: string): Ev[] => [ask('c1', 'Which port stays?'), note('Answered', { id: 'e1', call: 'c1', state: 'answered', questions: ['Which port stays?'], answers: [{ text }] }), result('c1', 'User has answered your questions.')]
const old: Record<string, Ev[]> = {
  ...folded,
  'a Bot prompt taller than the window': [{ kind: 'note', text: `Bot: ${[...lines(60, 'Step'), 'Leave the port in Zanzibar alone.', ...lines(8, 'Then')].join('\n')}`, from: 'bot', botId: 'b1', first: true }],
  'an answer taller than the window': answeredWith([...lines(46, 'Port'), 'Leave the Zanzibar port alone.'].join('\n')),
  'a reply taller than the window': [{ kind: 'text', text: [...lines(60, 'Port'), 'The one in Zanzibar stays.', ...lines(8, 'Then')].join('\n\n') }],
}
/** A slow, busy computer: drawing the older rows takes longer than any short wait. A test that fails takes the page with it, so only the end puts it back. */
const slow = async (page: any) => { const cdp = await page.context().newCDPSession(page); await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 }); return async () => { await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 }); await cdp.detach() } }
const canReply = (page: any) => expect.poll(() => page.evaluate(() => typeof (window as any).replied)).toBe('function')
const reply = async (page: any, scroll: Locator, n: number) => { for (let i = 1; i <= n; i++) await page.evaluate((i: number) => (window as any).replied(`New reply ${i}\n\nand a second paragraph`), i); await expect(scroll).toContainText(`New reply ${n}`) }
/** Find is on the word in the first row: drawn, open, marked and in view, and it stays there. */
const onFirst = async (page: any, scroll: Locator) => {
  await expect.poll(() => matchInView(scroll), { timeout: 20_000 }).toBe('Zanzibar')
  for (const fold of await scroll.locator('[data-seq="1"] [aria-expanded]').all()) { // open, and the copy that is marked is in what opened, not in a question's one-line summary
    await expect(fold).toHaveAttribute('aria-expanded', 'true')
    expect(await scroll.evaluate((el) => !!el.querySelector('[data-seq="1"] .collapse.open')?.contains([...(CSS as any).highlights.get('thread-find-current')][0].startContainer))).toBe(true)
  }
  await page.waitForTimeout(600)
  expect(await matchInView(scroll)).toBe('Zanzibar')
}
for (const [what, first] of Object.entries(old)) for (const running of what === 'a Bot prompt' || what === 'an answer taller than the window' ? [false, true] : [false]) test(`find in ${running ? 'a long session that is writing' : 'a long session'} shows a match in ${what} that was not drawn`, async ({ page, env }, info) => {
  test.setTimeout(120_000)
  await boot(page, env, { running, events: [...first, ...many] })
  const scroll = await openTab(page)
  await expect(scroll).toContainText('Later reply 330', { timeout: 15_000 })
  await expect.poll(() => fromFoot(scroll)).toBeLessThanOrEqual(1)
  await expect(scroll.locator('[data-seq="1"]')).toHaveCount(0)
  if (running) { await canReply(page); await page.evaluate(() => { let n = 0; setInterval(() => { if (n < 30) (window as any).replied(`Streamed reply ${++n}`) }, 40) }) }
  const done = running ? undefined : await slow(page)
  await find(page, 'zanzibar')
  await onFirst(page, scroll)
  if (running) { await expect(scroll).toContainText('Streamed reply 30', { timeout: 20_000 }); await onFirst(page, scroll) }
  await done?.()
  await shot(page, `find-long-${what.replaceAll(' ', '-')}${running ? '-writing' : ''}`, info)
})

test('find in a long session on a slow computer: typed, stepped to with Prev and Next, and following again once the reader is back at the foot', async ({ page, env }) => {
  test.setTimeout(180_000)
  await boot(page, env, { running: true, events: [...old['a Bot prompt taller than the window']!, ...many, { kind: 'text', text: 'Left Zanzibar as it was.' }] })
  const scroll = await openTab(page)
  await expect(scroll).toContainText('Left Zanzibar as it was.', { timeout: 15_000 })
  await canReply(page)
  const done = await slow(page)
  const bar = page.getByTestId('code-session').locator('.find-bar')
  await find(page, '')
  await bar.locator('input').pressSequentially('zanzibar')
  // The newest match first: at the foot, where new replies are still followed.
  await expect(bar).toContainText('2 / 2')
  await expect.poll(() => matchInView(scroll)).toBe('Zanzibar')
  await reply(page, scroll, 6)
  await expect.poll(() => fromFoot(scroll)).toBeLessThanOrEqual(1)
  await bar.getByRole('button', { name: 'Previous match' }).click()
  await expect(bar).toContainText('1 / 2')
  await onFirst(page, scroll)
  await bar.getByRole('button', { name: 'Next match' }).click()
  await expect(bar).toContainText('2 / 2')
  await expect.poll(() => matchInView(scroll)).toBe('Zanzibar')
  await expect(scroll.locator('.ct-text', { hasText: 'Left Zanzibar as it was.' })).toBeInViewport()
  // Up again, and back down by the reader's own hand.
  await bar.locator('input').press('Shift+Enter')
  await onFirst(page, scroll)
  await scroll.hover()
  await expect.poll(async () => { await page.mouse.wheel(0, 20_000); return fromFoot(scroll) }, { timeout: 20_000 }).toBeLessThanOrEqual(1)
  await reply(page, scroll, 12)
  await expect.poll(() => fromFoot(scroll)).toBeLessThanOrEqual(1)
  await done()
})

test('command output is one scroll area with a handle that resizes it', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  await boot(page, env, { events: command })
  const scroll = await openTab(page)
  const entry = scroll.locator('.tl-entry').first(), box = entry.locator('.tl-outscroll'), grip = entry.getByRole('separator', { name: 'Resize command output' })
  await entry.locator('.tl-row').click({ timeout: 15_000 })
  await expect(box).toContainText('ok 80 - ')
  await expect(entry.locator('.collapse')).toHaveClass(/open/)
  await expect.poll(() => entry.evaluate((el) => [...el.querySelectorAll('*')].filter((x) => /auto|scroll/.test(getComputedStyle(x).overflowY) && x.scrollHeight > x.clientHeight + 1).length)).toBe(1)
  const vh = await page.evaluate(() => innerHeight), max = Math.min(640, Math.floor(vh * 0.6)), standard = Math.min(384, max)
  const height = async () => Math.round((await box.boundingBox())!.height)
  await expect.poll(height).toBe(standard)
  await shot(page, 'command-output', info)
  await expect(grip).toHaveAttribute('aria-orientation', 'horizontal')
  await expect(grip).toHaveAttribute('aria-valuemin', '16'); await expect(grip).toHaveAttribute('aria-valuemax', String(max)); await expect(grip).toHaveAttribute('aria-valuenow', String(standard))
  await grip.focus()
  await page.keyboard.press('ArrowUp'); await expect.poll(height).toBe(standard - 16)
  await page.keyboard.press('ArrowUp'); await expect.poll(height).toBe(standard - 32)
  await page.keyboard.press('ArrowDown'); await expect.poll(height).toBe(standard - 16)
  await page.keyboard.press('End'); await expect.poll(height).toBe(max); await expect(grip).toHaveAttribute('aria-valuenow', String(max))
  await page.keyboard.press('Home'); await expect.poll(height).toBe(16)
  await page.keyboard.press('Enter'); await expect.poll(height).toBe(standard)
  // Dragging follows the pointer, both ways, though the transcript was at its foot.
  const drag = async (dy: number) => {
    const b = (await grip.boundingBox())!, x = b.x + b.width / 2, y = b.y + b.height / 2
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, y + dy / 2); await page.mouse.move(x, y + dy); await page.mouse.up()
  }
  await grip.scrollIntoViewIfNeeded()
  await drag(-120); await expect.poll(height).toBe(standard - 120)
  await drag(50); await expect.poll(height).toBe(standard - 70)
  await shot(page, 'command-output-resized', info)
  await grip.dblclick(); await expect.poll(height).toBe(standard)
  // Output that fits needs no handle.
  const short = scroll.locator('.tl-entry').nth(1)
  await short.locator('.tl-row').click()
  await expect(short.locator('.tl-outscroll')).toContainText('M src/tide.ts')
  await expect(short.getByRole('separator')).toHaveCount(0)
})

test('resizing stops the transcript from following its foot; the pointer or a key passing over the handle does not', async ({ page, env }) => {
  test.setTimeout(90_000)
  await boot(page, env, { running: true, events: [...Array.from({ length: 20 }, (_, i) => ({ kind: 'text', text: `Earlier reply ${i + 1}` })), ...command.slice(0, 4)] }) // more than a window of it: only a scroll to the foot starts following
  const scroll = await openTab(page)
  const entry = scroll.locator('.tl-entry').first(), grip = entry.getByRole('separator', { name: 'Resize command output' })
  await entry.locator('.tl-row').click({ timeout: 15_000 })
  await expect(entry.locator('.collapse')).toHaveClass(/open/)
  await expect(grip).toBeVisible()
  await expect.poll(() => page.evaluate(() => typeof (window as any).replied)).toBe('function')
  const left = () => scroll.evaluate((el) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight))
  const toFoot = async () => { await expect.poll(async () => { await scroll.evaluate((el) => { el.scrollTop = el.scrollHeight }); await page.waitForTimeout(100); return left() }).toBeLessThanOrEqual(1) }
  const reply = async (n: number, word: string) => { for (let i = 1; i <= n; i++) await page.evaluate((t: string) => (window as any).replied(t), `${word} ${i}\n\nand a second paragraph`); await expect(scroll).toContainText(`${word} ${n}`) }
  const focus = () => grip.evaluate((el) => (el as HTMLElement).focus({ preventScroll: true }))
  // A drag from the foot: the handle goes with the pointer, not back up to keep the foot in view.
  await focus(); for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowUp')
  expect(await scroll.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(100)
  await toFoot()
  const a = (await grip.boundingBox())!, x = a.x + a.width / 2, y = a.y + a.height / 2
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, y + 20); await page.mouse.move(x, y + 40)
  await expect.poll(async () => Math.round((await grip.boundingBox())!.y - a.y)).toBe(40)
  await page.mouse.up()
  // Following again, and neither a key that is not the handle's nor the pointer going by ends it.
  await toFoot()
  await focus(); await page.keyboard.press('Shift')
  const b = (await grip.boundingBox())!
  await page.mouse.move(b.x + b.width / 2, b.y - 30); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.move(b.x + b.width / 2, b.y + 40)
  await reply(14, 'reply')
  await expect.poll(left).toBeLessThanOrEqual(1)
})

test('a running command\u2019s output is followed until the reader scrolls up', async ({ page, env }) => {
  test.setTimeout(90_000)
  await boot(page, env, { running: true, events: [owner('run the tests'), { kind: 'tool_use', id: 'x0', name: 'Bash', input: { command: 'pnpm install' } }, result('x0', 'done'), { kind: 'tool_use', id: 'x1', name: 'Bash', input: { command: 'pnpm test' } }] })
  const scroll = await openTab(page)
  const print = (n: number) => page.evaluate((n: number) => (window as any).printed(Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n')), n)
  await scroll.getByTestId('tl-live').getByRole('button').first().click({ timeout: 15_000 })
  const entry = scroll.getByTestId('tl-live').locator('.tl-entry', { hasText: 'pnpm test' }), box = entry.locator('.tl-outscroll')
  await entry.locator('.tl-row').click()
  await expect.poll(() => page.evaluate(() => typeof (window as any).printed)).toBe('function')
  const left = () => box.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight)
  await print(60); await expect(box).toContainText('line 60'); await expect.poll(left).toBeLessThanOrEqual(1)
  await print(90); await expect(box).toContainText('line 90'); await expect.poll(left).toBeLessThanOrEqual(1)
  await box.evaluate((el) => { el.scrollTop = 40 })
  await page.waitForTimeout(100) // the scroll event
  await print(120); await expect(box).toContainText('line 120')
  expect(await box.evaluate((el) => el.scrollTop)).toBe(40)
})

test('a double-click on inline code takes all of it, in a Bot chat and in a session; a code block keeps the word', async ({ page, env }) => {
  test.setTimeout(90_000)
  await boot(page, env, { events: command })
  const chat = page.locator('.md :not(pre) > code', { hasText: '--no-e2e --dry-run' })
  await chat.dblclick({ timeout: 15_000 })
  await expect.poll(() => picked(page)).toBe('--no-e2e --dry-run')
  const scroll = await openTab(page)
  const code = scroll.locator('.ct-text .md :not(pre) > code').first()
  await code.dblclick({ timeout: 15_000 })
  await expect.poll(() => picked(page)).toBe('pnpm test:scoped --no-e2e')
  await scroll.locator('.ct-text pre code').first().dblclick({ position: { x: 12, y: 8 } })
  await expect.poll(async () => (await picked(page)).trim()).toBe('pnpm')
})
