import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, stubApi, test } from '../fixtures'
import { isMainUrl } from '../mainWindow'

// "Stop and close" must release the microphone before the window goes. The microphone is a tone from an AudioContext, never a real device; the meetings API is scripted (there is no transcriber here), and a meeting ends only when the app says so.
const desktopDir = join(dirname(fileURLToPath(import.meta.url)), '../..')
type Env = { url: string; token: string; app: ElectronApplication }
const bots = async (env: Env) => await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; name: string }[]

/** The server's side of the meetings recorded in this page: each one's state, and how much audio arrived. */
async function meetingsApi(page: Page, agentId: string) {
  const states: ('recording' | 'ended')[] = []
  const got = { states, chunks: 0, /** The answer to a meeting start waits for this. */ slow: Promise.resolve() as Promise<unknown> }
  const meeting = (i: number) => ({ id: `m${i}`, agentId, title: 'Standup', state: states[i], startedAt: Date.now(), notes: '', tracks: { me: true, them: 'none' }, ...(states[i] === 'ended' ? { endedAt: Date.now(), fileId: 'f1' } : {}) })
  await stubApi(page, /^\/api\/meetings(\/|$)/, async ({ method, path }) => {
    if (path === '/api/meetings/setup') return { json: { transcriber: { ready: true }, providers: [], resolved: 'mic' } }
    if (path === '/api/meetings/prefs') return { json: { summary: true, liveExpand: false, liveAnswers: false, diarize: false, autoAnswer: false, fastSilenceMs: 700, questionCheck: 'off' } }
    if (path === '/api/meetings') {
      if (method !== 'POST') return { json: [] }
      await got.slow
      return { json: meeting(states.push('recording') - 1) }
    }
    const [, i, sub] = /^\/api\/meetings\/m(\d+)(?:\/(.+))?$/.exec(path) ?? []
    if (i === undefined) return { json: [] }
    if (sub === 'chunks') { got.chunks++; return { json: { text: '' } } }
    if (sub === 'end') states[+i] = 'ended'
    if (sub === 'live') return { json: { suggestions: [], notes: [], at: Date.now() } }
    if (sub === 'notes-view') return { json: { summary: '', decisions: [], actions: [], questions: [], fileId: 'f1' } }
    if (sub === 'segments' || sub === 'speakers' || sub === 'hints') return { json: [] }
    return { json: meeting(+i) }
  })
  return got
}

/** Runs in the page: every track the app opens is kept in __mic. */
const fakeMic = () => {
  const w = window as any
  w.__mic = []
  navigator.mediaDevices.getUserMedia = async () => {
    const c = new AudioContext(), d = c.createMediaStreamDestination(), o = c.createOscillator()
    o.connect(d); o.start()
    w.__mic.push(...d.stream.getTracks())
    return d.stream
  }
}
const mic = (page: Page) => page.evaluate(() => ((window as any).__mic as MediaStreamTrack[]).map((t) => t.readyState))
/** Records with the real recorder, MediaRecorder and main process, from the fake microphone. */
async function record(page: Page, agentId: string): Promise<void> {
  await page.waitForFunction(() => !!(window as any).__recorder)
  await page.evaluate((agentId) => (window as any).__recorder.start({ consented: true, providerPick: 'mic', agentId, title: 'Standup' }), agentId)
  expect(await mic(page)).toEqual(['live'])
  await page.waitForTimeout(500) // some audible sound, so there is a last chunk to send
}
/** Answers main's message boxes with the button of that name and remembers them. */
const answerWith = (app: ElectronApplication, button: string) => app.evaluate(({ dialog }, button) => {
  const g = globalThis as any
  g.__realBox ??= dialog.showMessageBox
  g.__asked = []
  dialog.showMessageBox = (async (...a: any[]) => { const o = a.at(-1); g.__asked.push(o.message); return { response: Math.max(0, o.buttons.indexOf(button)), checkboxChecked: false } }) as never
}, button)
const asked = (app: ElectronApplication) => app.evaluate(() => (globalThis as any).__asked as string[])
const closeWindow = async (app: ElectronApplication, page: Page) => (await app.browserWindow(page)).evaluate((w) => w.close())
const visible = async (app: ElectronApplication, page: Page) => (await app.browserWindow(page)).evaluate((w) => w.isVisible())
const show = async (app: ElectronApplication, page: Page) => (await app.browserWindow(page)).evaluate((w) => w.showInactive())

test.beforeEach(({}, info) => { test.skip(!['large-dark', 'small-light'].includes(info.project.name), 'large-dark and small-light only: nothing here depends on the size or the theme') })
test.afterEach(async ({ env }) => { await env.app.evaluate(({ dialog }) => { const g = globalThis as any; if (g.__realBox) dialog.showMessageBox = g.__realBox }) })

test('Stop and close: the microphone is off, the meeting ends, and only then the window hides', async ({ page, env }) => {
  const bot = (await bots(env))[0]!
  const api = await meetingsApi(page, bot.id)
  await page.addInitScript(fakeMic)
  await page.reload()
  await page.locator('.rail').waitFor()
  await record(page, bot.id)
  expect(api.states).toEqual(['recording'])

  await answerWith(env.app, 'Keep recording')
  await closeWindow(env.app, page)
  await expect.poll(() => asked(env.app)).toEqual(['Keep recording?'])
  expect(await visible(env.app, page)).toBe(true)
  expect(await mic(page)).toEqual(['live'])
  expect(api.states).toEqual(['recording'])

  // When the microphone went off, against when the window hid.
  await page.evaluate(() => { const w = window as any; const t = setInterval(() => { if (!w.__mic.every((x: MediaStreamTrack) => x.readyState === 'ended')) return; clearInterval(t); w.__offAt = Date.now() }, 1) })
  await (await env.app.browserWindow(page)).evaluate((w) => { w.once('hide', () => { (globalThis as any).__hidAt = Date.now() }) })
  await answerWith(env.app, 'Stop and close')
  await closeWindow(env.app, page)
  await expect.poll(() => visible(env.app, page)).toBe(false)
  expect(await asked(env.app)).toEqual(['Keep recording?'])
  expect(await mic(page)).toEqual(['ended'])
  expect(await page.evaluate(() => (window as any).__offAt)).toBeLessThanOrEqual(await env.app.evaluate(() => (globalThis as any).__hidAt) + 5)
  await expect.poll(() => api.states).toEqual(['ended'])
  expect(api.chunks, 'the last audio was not lost').toBeGreaterThan(0)

  await show(env.app, page)
  await closeWindow(env.app, page)
  await expect.poll(() => visible(env.app, page)).toBe(false)
  expect(await asked(env.app), 'nothing is recording, so nothing is asked').toEqual(['Keep recording?'])
  await show(env.app, page)
})

/** The main window with the fake microphone and a meeting in progress. */
async function recording(page: Page, env: Env) {
  const bot = (await bots(env))[0]!
  const api = await meetingsApi(page, bot.id)
  await page.addInitScript(fakeMic)
  await page.reload()
  await page.locator('.rail').waitFor()
  await record(page, bot.id)
  return { bot, api }
}

test('an encoder that hangs: the microphone goes off all the same, then the window hides', async ({ page, env }) => {
  const { api } = await recording(page, env)
  await page.evaluate(() => { MediaRecorder.prototype.stop = () => {} }) // the last audio does not come when asked for
  await answerWith(env.app, 'Stop and close')
  await closeWindow(env.app, page)
  await expect.poll(() => visible(env.app, page), { timeout: 12_000 }).toBe(false)
  expect(await mic(page)).toEqual(['ended'])
  expect(await asked(env.app)).toEqual(['Keep recording?'])
  await expect.poll(() => api.states, { timeout: 20_000 }).toEqual(['ended'])
  await show(env.app, page)
})

test('a page that does not respond keeps the window open and says so', async ({ page, env }) => {
  await recording(page, env)
  await answerWith(env.app, 'Stop and close')
  const win = await env.app.browserWindow(page)
  await page.evaluate(() => { setTimeout(() => { const t = Date.now(); while (Date.now() - t < 8000); }, 0) })
  await win.evaluate((w) => w.close())
  await expect.poll(() => asked(env.app), { timeout: 12_000 }).toEqual(['Keep recording?', 'The recording could not be stopped'])
  expect(await win.evaluate((w) => w.isVisible())).toBe(true)
  // It heard the stop once it could, so the next close asks nothing.
  await expect.poll(() => mic(page), { timeout: 15_000 }).toEqual(['ended'])
  await page.waitForFunction(() => (window as any).__recorder.getSnapshot().phase === 'idle')
  await win.evaluate((w) => w.close())
  await expect.poll(() => visible(env.app, page)).toBe(false)
  expect(await asked(env.app)).toHaveLength(2)
  await show(env.app, page)
})

test('a paused meeting: closing asks, because the microphone is still on, and Stop and close turns it off', async ({ page, env }) => {
  const { api } = await recording(page, env)
  await page.evaluate(() => (window as any).__recorder.pause())
  await answerWith(env.app, 'Keep meeting')
  await closeWindow(env.app, page)
  await expect.poll(() => asked(env.app)).toEqual(['Keep the meeting open?'])
  expect([await visible(env.app, page), await mic(page), api.states]).toEqual([true, ['live'], ['recording']])
  await answerWith(env.app, 'Stop and close')
  await closeWindow(env.app, page)
  await expect.poll(() => visible(env.app, page)).toBe(false)
  expect(await mic(page)).toEqual(['ended'])
  await expect.poll(() => api.states).toEqual(['ended'])
  await show(env.app, page)
})

test('a meeting that is still starting: closing asks, and Stop and close leaves nothing recording', async ({ page, env }) => {
  const bot = (await bots(env))[0]!
  const api = await meetingsApi(page, bot.id)
  await page.addInitScript(fakeMic)
  await page.reload()
  await page.waitForFunction(() => !!(window as any).__recorder)
  let answer!: () => void
  api.slow = new Promise<void>((r) => { answer = r })
  const start = () => page.evaluate((agentId) => { void (window as any).__recorder.start({ consented: true, providerPick: 'mic', agentId, title: 'Standup' }) }, bot.id)
  const phase = () => page.evaluate(() => (window as any).__recorder.getSnapshot().phase)
  await start()
  await expect.poll(() => mic(page)).toEqual(['live'])
  await answerWith(env.app, 'Stop and close')
  await closeWindow(env.app, page)
  await expect.poll(() => visible(env.app, page)).toBe(false)
  expect(await asked(env.app)).toEqual(['Keep recording?'])
  expect(await mic(page)).toEqual(['ended'])
  answer() // the server made the meeting all the same
  await expect.poll(phase).toBe('idle')
  expect([await mic(page), api.states]).toEqual([['ended'], ['ended']])
  await show(env.app, page)
  await start() // the next one records
  await expect.poll(phase).toBe('recording')
  await page.evaluate(() => (window as any).__recorder.stop())
  await expect.poll(phase, { timeout: 20_000 }).toBe('idle')
})

/** The Bot's chat in its own window, with the fake microphone. */
async function openChat(page: Page, env: Env, bot: { id: string; name: string }) {
  const [pop] = await Promise.all([
    env.app.waitForEvent('window', { predicate: (p) => p.url().includes('#/pop/chat') || p.waitForURL(/#\/pop\/chat/).then(() => true, () => false) }),
    page.evaluate((b) => (window as any).desktop.popOut({ type: 'chat', id: b.id, title: b.name }), bot),
  ])
  await pop.waitForFunction(() => !!(window as any).__recorder)
  const api = await meetingsApi(pop, bot.id)
  await pop.reload()
  await pop.waitForFunction(() => !!(window as any).__recorder)
  await pop.evaluate(fakeMic)
  return { pop, api }
}

// The server ends a meeting that sent no audio for 3 minutes when the next one starts, so a quiet meeting can go on in one window while another records.
test('two windows record: each close leaves no microphone on that it should have stopped', async ({ page, env }) => {
  test.setTimeout(120_000)
  const { bot, api } = await recording(page, env)
  const { pop, api: popApi } = await openChat(page, env, bot)
  const idle = (p: Page) => p.waitForFunction(() => (window as any).__recorder.getSnapshot().phase === 'idle', undefined, { timeout: 30_000 })
  await record(pop, bot.id)

  // The chat window's meeting ends first: the main window still records, so it still asks.
  await pop.evaluate(() => (window as any).__recorder.stop())
  await idle(pop)
  await answerWith(env.app, 'Keep recording')
  await closeWindow(env.app, page)
  await expect.poll(() => asked(env.app)).toEqual(['Keep recording?'])
  expect([await visible(env.app, page), await mic(page)]).toEqual([true, ['live']])

  // Both record: closing the main window turns both off before it hides.
  await pop.evaluate(() => { (window as any).__mic = [] })
  await record(pop, bot.id)
  await answerWith(env.app, 'Stop and close')
  await closeWindow(env.app, page)
  await expect.poll(() => visible(env.app, page)).toBe(false)
  expect([await mic(page), await mic(pop)]).toEqual([['ended'], ['ended']])
  await expect.poll(() => [api.states, popApi.states]).toEqual([['ended'], ['ended', 'ended']])
  await show(env.app, page)
  await Promise.all([idle(page), idle(pop)])

  // Both record: closing the chat window ends its own meeting and leaves the main window's alone.
  await page.evaluate(() => { (window as any).__mic = [] })
  await pop.evaluate(() => { (window as any).__mic = [] })
  await record(page, bot.id)
  await record(pop, bot.id)
  await answerWith(env.app, 'Stop and close')
  await closeWindow(env.app, pop)
  await expect.poll(() => visible(env.app, pop)).toBe(false)
  expect([await mic(page), await mic(pop)]).toEqual([['live'], ['ended']])
  await expect.poll(() => popApi.states).toEqual(['ended', 'ended', 'ended'])
  expect(api.states).toEqual(['ended', 'recording'])
  await expect.poll(() => pop.isClosed(), { timeout: 30_000 }).toBe(true)
  await page.evaluate(() => (window as any).__recorder.stop())
  await idle(page)
})

test('a meeting recorded in a chat window: both windows stop that microphone', async ({ page, env }) => {
  test.setTimeout(120_000)
  const bot = (await bots(env))[0]!
  // Closing the main window: the chat window's microphone stops, and that window stays.
  const { pop, api } = await openChat(page, env, bot)
  await record(pop, bot.id)
  await answerWith(env.app, 'Stop and close')
  await closeWindow(env.app, page)
  await expect.poll(() => visible(env.app, page)).toBe(false)
  expect(await mic(pop)).toEqual(['ended'])
  expect(await visible(env.app, pop)).toBe(true)
  await expect.poll(() => api.states).toEqual(['ended'])
  await show(env.app, page)
  await pop.waitForFunction(() => (window as any).__recorder.getSnapshot().phase === 'idle', undefined, { timeout: 30_000 })

  // Closing the chat window itself: asked there, out of sight once the microphone is off, and gone after the meeting has ended.
  await pop.evaluate(() => { (window as any).__mic = [] })
  await record(pop, bot.id)
  const before = api.chunks
  await answerWith(env.app, 'Keep recording')
  await closeWindow(env.app, pop)
  await expect.poll(() => asked(env.app)).toEqual(['Keep recording?'])
  expect([await visible(env.app, pop), await mic(pop)]).toEqual([true, ['live']])
  await answerWith(env.app, 'Stop and close')
  await closeWindow(env.app, pop)
  await expect.poll(() => visible(env.app, pop)).toBe(false)
  expect(await mic(pop)).toEqual(['ended'])
  await expect.poll(() => api.states).toEqual(['ended', 'ended'])
  expect(api.chunks, 'the last audio was not lost').toBeGreaterThan(before)
  await expect.poll(() => pop.isClosed(), { timeout: 30_000 }).toBe(true)
  expect(await asked(env.app)).toEqual(['Keep recording?'])
  await closeWindow(env.app, page)
  await expect.poll(() => visible(env.app, page)).toBe(false)
  expect(await asked(env.app), 'the closed window leaves nothing to ask about').toEqual(['Keep recording?'])
  await show(env.app, page)
})

test('a chat window with unsaved edits comes back when its page refuses to close', async ({ page, env }) => {
  test.setTimeout(120_000)
  const { pop, api } = await openChat(page, env, (await bots(env))[0]!)
  // What the Word editor and the coding file editor do while a change is not saved (plugins/office/session.ts). Chromium asks only a page the owner has used.
  await pop.evaluate(() => { const w = window as any; w.__unsaved = true; window.addEventListener('beforeunload', (e) => { if (w.__unsaved) { e.preventDefault(); e.returnValue = '' } }) })
  await pop.locator('.composer textarea').first().click()
  await record(pop, (await bots(env))[0]!.id)
  await answerWith(env.app, 'Stop and close')
  await closeWindow(env.app, pop)
  await expect.poll(() => visible(env.app, pop)).toBe(false)
  expect(await mic(pop)).toEqual(['ended'])
  await expect.poll(() => api.states).toEqual(['ended'])
  await expect.poll(() => visible(env.app, pop), { timeout: 30_000 }).toBe(true)
  expect(pop.isClosed()).toBe(false)
  await pop.evaluate(() => { (window as any).__unsaved = false })
  await closeWindow(env.app, pop)
  await expect.poll(() => pop.isClosed()).toBe(true)
})

for (const how of ['the tray', 'the app'] as const) test(`Quit from ${how} while recording: no question, and the app is gone with its microphone`, async ({ env }) => {
  const bot = (await bots(env))[0]!
  const app = await electron.launch({
    args: [desktopDir, `--user-data-dir=${join(env.root, `quit-${how.replace(' ', '-')}`)}`],
    env: { ...process.env, PORT: new URL(env.url).port, BOATHOUSE_DATA_ROOT: join(env.root, 'data'), BOATHOUSE_NO_DAEMON: '1', BOATHOUSE_E2E: '1', BOATHOUSE_FAKE_PROVIDER: '1', ANTHROPIC_API_KEY: 'sk-ant-fake', OPENAI_API_KEY: 'sk-fake' } as Record<string, string>,
  })
  const gone = new Promise<void>((r) => { app.process().once('exit', () => r()) })
  try {
    await expect.poll(() => app.windows().some((p) => p.url().startsWith('file:') && isMainUrl(p.url())), { timeout: 30_000 }).toBe(true)
    const page = app.windows().find((p) => p.url().startsWith('file:') && isMainUrl(p.url()))!
    await page.locator('.rail').waitFor()
    await meetingsApi(page, bot.id)
    await page.evaluate(() => localStorage.setItem('__e2e_test', 'quit')) // exposes the recorder
    await page.reload()
    await page.evaluate(fakeMic)
    await record(page, bot.id)
    await answerWith(app, 'Cancel')
    if (how === 'the tray') {
      await app.evaluate(({ Menu }) => { const make = Menu.buildFromTemplate; Menu.buildFromTemplate = (t) => { if (t.some((i) => i.label === 'Stop all agents')) (globalThis as any).__tray = t; return make.call(Menu, t) } })
      await page.evaluate(() => (window as any).desktop.setCodeUnread(1)) // any state change draws the tray menu again
      await expect.poll(() => app.evaluate(() => !!(globalThis as any).__tray)).toBe(true)
      await app.evaluate(() => { setTimeout(() => (globalThis as any).__tray.find((i: any) => i.label === 'Quit').click(), 100) })
    } else await app.evaluate(({ app }) => { setTimeout(() => app.quit(), 100) })
    expect(await Promise.race([gone.then(() => 'gone'), new Promise((r) => setTimeout(() => r('still running'), 15_000))])).toBe('gone')
  } finally { await Promise.race([app.close().catch(() => {}), new Promise((r) => setTimeout(r, 10_000))]) }
})
