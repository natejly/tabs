import { expect, test, stubApi } from '../fixtures'

// The live meeting screen end to end: a fake microphone (an oscillator, no real capture), a stubbed meetings API (the transcript and the Background model are scripted), temp data dir, never ~/.grokbot-clone.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/meeting-live'
const SUGS = [
  { id: 's1', kind: 'answer', text: 'About 40 of the 600 accounts, all with more than 50k rows.', source: 'From Memory: search latency notes', at: Date.now() },
  { id: 's2', kind: 'ask', text: 'If search slips, who owns the rollback plan and by when?', source: 'From the conversation', at: Date.now() },
  { id: 's3', kind: 'remind', text: 'Legal review of the new terms is still open.', source: 'From your calendar: Legal check-in', at: Date.now() },
]
const NOTES = [{ tag: 'Open', text: 'Beta before the 20th, if search holds.' }, { tag: 'Done', text: 'Payments review finished.' }, { tag: 'Risk', text: 'Slow queries on large accounts.' }, { tag: 'Action', text: 'Dana: empty states by Monday.' }]
const SEGS = [
  { id: 'a', meetingId: 'm1', track: 'them', seq: 0, t0: 0, text: 'So the open question is whether the beta can ship before the 20th.' },
  { id: 'b', meetingId: 'm1', track: 'them', seq: 1, t0: 20_000, text: 'Payments review is done. Search is the risk, we still see slow queries on the big accounts.' },
  { id: 'c', meetingId: 'm1', track: 'me', seq: 2, t0: 40_000, text: 'I can have the empty states finished by Monday if we cut the product tour.' },
]
const VIEW = {
  summary: 'The beta can ship before the 20th if search holds up. Payments review is done.',
  decisions: ['Cut the product tour from the beta.'],
  actions: [{ text: 'Finish the empty states', owner: 'Dana', due: 'Monday', done: false }, { text: 'Share the slow-path account count', owner: 'You', done: false }],
  questions: ['Who owns the rollback plan if search slips.'],
  fileId: 'file1',
}

test('live meeting: suggestions, Say this, pause and resume, end, notes view, save', async ({ page, env }, testInfo) => {
  test.setTimeout(120_000)
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; name: string }[]
  const bot = agents[0]!
  let ended = false
  let lives = 0
  const prompts: { agentId: string; text: string }[] = []
  const meeting = (state: string) => ({ id: 'm1', agentId: bot.id, title: 'Product sync', state, startedAt: Date.now() - 24 * 60_000, ...(state === 'ended' ? { endedAt: Date.now(), fileId: 'file1' } : {}), notes: '', tracks: { me: true, them: 'none' } })
  await stubApi(page, /^\/api\/meetings(\/|$)/, ({ method, path, body }) => {
    if (path === '/api/meetings/setup') return { json: { transcriber: { ready: true }, providers: [], resolved: 'mic' } }
    if (path === '/api/meetings/prefs') return { json: { summary: true, liveExpand: false, liveAnswers: false, diarize: false, autoAnswer: false, fastSilenceMs: 700, questionCheck: 'off' } }
    if (path === '/api/meetings' && method === 'POST') return { json: meeting('recording') }
    if (path === '/api/meetings/m1/segments') return { json: SEGS }
    if (path === '/api/meetings/m1/speakers' || path === '/api/meetings/m1/hints') return { json: [] }
    if (path === '/api/meetings/m1/live') return { json: (lives++, { suggestions: SUGS, notes: NOTES, at: Date.now() }) }
    if (path === '/api/meetings/m1/notes' || path.endsWith('/chunks')) return { json: { text: '' } }
    if (path === '/api/meetings/m1/end') return { json: (ended = true, meeting('processing')) }
    if (path === '/api/meetings/m1' && method === 'GET') return { json: ended ? meeting('ended') : meeting('recording') }
    if (path === '/api/meetings/m1/notes-view') return { json: VIEW }
    if (path === '/api/meetings/m1/brief') return { json: { fileId: 'file2', path: 'Meeting - Product sync (brief).md' } }
    return undefined
  })
  await stubApi(page, /^\/api\/sendPrompt$/, ({ body }) => { prompts.push(body); return { json: { ok: true } } })
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => { const c = new AudioContext(), d = c.createMediaStreamDestination(), o = c.createOscillator(); o.connect(d); o.start(); return d.stream }
  })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator('.rail-bot').first().click()
  await page.waitForFunction(() => !!(window as any).__recorder)
  await page.evaluate((id) => (window as any).__recorder.start({ consented: true, providerPick: 'mic', agentId: id, title: 'Product sync' }), bot.id)

  const assist = page.getByRole('region', { name: 'Live assist' })
  await expect(assist).toBeVisible({ timeout: 20_000 })
  await expect(page.getByRole('region', { name: 'Live transcript' })).toContainText('beta can ship', { timeout: 15_000 })
  await expect(assist.getByRole('button', { name: /Use suggestion: About 40/ })).toBeVisible({ timeout: 25_000 })
  await expect(page.getByRole('region', { name: 'Notes so far' })).toContainText('Slow queries')
  await page.screenshot({ path: `${SHOTS}/${testInfo.project.name}-live.png` })

  // the wide layout (the viewer is always narrow here): lift the screen over the window so its container is wide
  await page.evaluate(() => { const e = document.querySelector('.lm') as HTMLElement; e.dataset.was = e.style.cssText; e.style.cssText += ';position:fixed;inset:12px;z-index:99;background:var(--bg)' })
  await page.screenshot({ path: `${SHOTS}/${testInfo.project.name}-live-wide.png` })
  await page.evaluate(() => { const e = document.querySelector('.lm') as HTMLElement; e.style.cssText = e.dataset.was ?? '' })

  // a card lands in Say this; typing makes it the owner's own; Copy puts it on the clipboard
  const say = page.getByLabel('Say this')
  await assist.getByRole('button', { name: /Use suggestion: About 40/ }).click()
  await expect(say).toHaveValue(SUGS[0]!.text)
  await expect(assist.getByRole('button', { name: /Use suggestion: About 40/ })).toHaveAttribute('aria-pressed', 'true')
  await say.fill(`${SUGS[0]!.text} Roughly.`)
  await expect(assist.getByRole('button', { name: /Use suggestion: About 40/ })).toHaveAttribute('aria-pressed', 'false')
  await page.getByRole('button', { name: 'Copy', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible()
  expect(await env.app.evaluate(({ clipboard }) => clipboard.readText())).toBe(`${SUGS[0]!.text} Roughly.`)
  await page.screenshot({ path: `${SHOTS}/${testInfo.project.name}-say-this.png` })

  // pause stops listening, resume starts again
  await page.getByRole('button', { name: 'Pause', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Resume' })).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: 'not listening' })).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/${testInfo.project.name}-paused.png` })
  await page.getByRole('button', { name: 'Resume' }).click()
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible()

  // end: the notes view
  await page.getByRole('button', { name: 'End meeting' }).click()
  await expect(page.getByRole('heading', { name: 'Product sync notes' })).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('region', { name: 'Decisions' })).toContainText('Cut the product tour')
  await expect(page.getByRole('region', { name: 'Still open' })).toContainText('rollback plan')
  await page.screenshot({ path: `${SHOTS}/${testInfo.project.name}-notes.png` })
  await page.getByRole('button', { name: new RegExp(`Ask ${bot.name} to do this`) }).first().click()
  await expect.poll(() => prompts.length).toBe(1)
  expect(prompts[0]!.agentId).toBe(bot.id)
  expect(prompts[0]!.text).toContain('Dana: Finish the empty states, by Monday')
  await page.getByRole('button', { name: 'Save to Library' }).click()
  await expect(page.getByRole('button', { name: /Saved to Library/ })).toBeVisible()
  await page.getByRole('button', { name: 'Back to the transcript' }).click()
  await expect(page.getByRole('button', { name: 'Notes view' })).toBeVisible()
  expect(lives).toBeGreaterThan(0)
})
