import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dataFile } from './paths'
import { join } from 'node:path'
import type { BrowserWindow } from 'electron'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Dev verification hook: GROKBOT_SCREENSHOT=<dir> captures each main view as <dir>/<view>.png. */
export async function runScreenshots(win: BrowserWindow, ready: Promise<void>, dir: string): Promise<void> {
  mkdirSync(dir, { recursive: true })
  const wc = win.webContents
  const setTheme = (t: string) => wc.executeJavaScript(`(() => { const sel = [...document.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === 'system')); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, '${t}'); sel.dispatchEvent(new Event('change', { bubbles: true })); })()`)
  if (wc.isLoading() || !wc.getURL()) await new Promise<void>((r) => wc.once('did-finish-load', () => r()))
  await ready
  await sleep(2500)
  if (process.env.GROKBOT_SCREENSHOT_ONLY === 'sections') {
    await sectionsStep(wc, dir, setTheme) // fast path: rail sections, menus, settings and the hand editor, both themes (needs a seeded server)
    console.log('screenshots done')
    return
  }
  if (process.env.GROKBOT_SCREENSHOT_ONLY === 'crew') {
    await crewStep(wc, dir, setTheme) // fast path: crews, @mentions, Bot-to-Bot cards, concierge, Bench (needs packages/server/scripts/crew-demo.ts)
    console.log('screenshots done')
    return
  }
  if (process.env.GROKBOT_SCREENSHOT_ONLY === 'context') {
    await contextStep(wc, dir, setTheme) // fast path: Tweaker > Context with the Context index switch off and on, both themes
    console.log('screenshots done')
    return
  }
  if (process.env.GROKBOT_SCREENSHOT_ONLY === 'viewers') {
    await viewersStep(wc, dir) // fast path: just the #mock viewers, both themes
    console.log('screenshots done')
    return
  }
  for (const theme of ['light', 'dark'] as const) {
    // Drive the real Theme <select> in Settings (saves the setting, applies data-theme, sets nativeTheme).
    wc.send('desktop:navigate', 'settings')
    await sleep(1200)
    await wc.executeJavaScript(`[...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'General')?.click()`)
    await sleep(500)
    await wc.executeJavaScript(`(() => { const sel = [...document.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === 'system')); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, '${theme}'); sel.dispatchEvent(new Event('change', { bubbles: true })); })()`)
    await sleep(500)
    for (const view of ['chat', 'library', 'settings']) {
      wc.send('desktop:navigate', view)
      await sleep(1500)
      if (view === 'chat') { await wc.executeJavaScript(`document.querySelector('button[aria-label="Show details"]')?.click()`); await sleep(1200) }
      wc.invalidate()
      await sleep(400)
      const file = join(dir, `${view}-${theme}.png`)
      writeFileSync(file, (await wc.capturePage()).toPNG())
      console.log(file)
    }
    // extra states: side-panel tabs, slash popup, each Settings page
    const shot = async (name: string) => {
      wc.invalidate()
      await sleep(500)
      const file = join(dir, `${name}-${theme}.png`)
      writeFileSync(file, (await wc.capturePage()).toPNG())
      console.log(file)
    }
    const click = (label: string) => wc.executeJavaScript(`[...document.querySelectorAll('button,[role=tab]')].find((b) => b.textContent?.trim() === ${JSON.stringify(label)})?.click()`)
    wc.send('desktop:navigate', 'chat')
    await sleep(1000)
    if (!(await wc.executeJavaScript(`!!document.querySelector('[role=tab],.tabs')`))) { await wc.executeJavaScript(`document.querySelector('button[aria-label="Show details"]')?.click()`); await sleep(1000) }
    for (const tab of ['Context', 'Library', 'Computer']) { await click(tab); await sleep(700); await shot(`chat-${tab.toLowerCase()}`) }
    await wc.executeJavaScript(`(() => { const t = document.querySelector('textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(t, '/'); t.dispatchEvent(new Event('input', { bubbles: true })); t.focus() })()`)
    await shot('chat-slash')
    wc.send('desktop:navigate', 'settings')
    await sleep(800)
    for (const page of ['Plugins', 'Usage', 'Activity', 'Server', 'Model', 'Approvals & review', 'Limits', 'Computers']) { await click(page); await sleep(900); await shot(`settings-${page.split(' ')[0].toLowerCase()}`) }
    // dev rower gallery (#rowers): two captures so motion differs between frames
    await wc.executeJavaScript("location.hash = '#rowers'")
    for (const n of [1, 2]) {
      await sleep(n === 1 ? 1500 : 1100)
      wc.invalidate()
      await sleep(300)
      const file = join(dir, `rowers${n}-${theme}.png`)
      writeFileSync(file, (await wc.capturePage()).toPNG())
      console.log(file)
    }
    await wc.executeJavaScript("location.hash = ''")
  }
  // Tweaker mode: reload with it on, then Apps, chat and every Settings page in light and dark.
  const wasTweaker = await wc.executeJavaScript('window.desktop.getAdvancedMode()')
  await wc.executeJavaScript('window.desktop.setAdvancedMode(true)')
  wc.reload()
  await new Promise<void>((r) => wc.once('did-finish-load', () => r()))
  await sleep(2500)
  wc.send('desktop:navigate', 'settings:general')
  await sleep(1200)
  const origTheme = await wc.executeJavaScript(`(() => { const sel = [...document.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === 'system')); return sel?.value })()`)
  for (const theme of ['light', 'dark']) {
    wc.send('desktop:navigate', 'settings:general')
    await sleep(800)
    await setTheme(theme)
    await sleep(500)
    for (const view of ['chat', 'apps', ...['general', 'plugins', 'models', 'context', 'providers', 'server', 'approvals', 'limits', 'computers'].map((p) => `settings:${p}`)]) {
      wc.send('desktop:navigate', view)
      await sleep(1500)
      if (view === 'chat') { await wc.executeJavaScript(`document.querySelector('button[aria-label="Show details"]')?.click()`); await sleep(1200) }
      wc.invalidate()
      await sleep(400)
      const file = join(dir, `tweaker-${view.replace(':', '-')}-${theme}.png`)
      writeFileSync(file, (await wc.capturePage()).toPNG())
      console.log(file)
    }
  }
  // restore the owner's theme and Tweaker setting
  wc.send('desktop:navigate', 'settings:general')
  await sleep(800)
  if (origTheme) await setTheme(origTheme)
  await wc.executeJavaScript(`window.desktop.setAdvancedMode(${wasTweaker === true})`)
  await viewersStep(wc, dir)
  console.log('screenshots done')
}

/**
 * Every viewer from built-in fixtures (#mock: no server, nothing uploaded). Collects console warnings/errors, which is how CSP violations
 * show up, and fails the run if there are any.
 */
async function viewersStep(wc: BrowserWindow['webContents'], dir: string): Promise<void> {
  const bad: string[] = []
  const onMsg = (_e: unknown, level: number, message: string) => { if (level >= 2 && !/Electron Security Warning/.test(message)) bad.push(message.slice(0, 300)) }
  wc.on('console-message', onMsg)
  const shot = async (name: string, ms = 1500) => {
    await sleep(ms)
    wc.invalidate()
    await sleep(300)
    const file = join(dir, `${name}.png`)
    writeFileSync(file, (await wc.capturePage()).toPNG())
    console.log(file)
  }
  const open = (id: string, title: string, kind: string) => wc.executeJavaScript(`window.__openMock({ type: 'file', id: ${JSON.stringify(id)}, title: ${JSON.stringify(title)}, kind: ${JSON.stringify(kind)} })`)
  await wc.executeJavaScript("location.hash = '#mock'")
  wc.reload()
  await new Promise<void>((r) => wc.once('did-finish-load', () => r()))
  await sleep(3000)
  wc.send('desktop:navigate', 'chat')
  await sleep(1000)
  for (const theme of ['light', 'dark']) {
    wc.send('desktop:navigate', 'chat')
    await sleep(800)
    await wc.executeJavaScript(`document.documentElement.dataset.theme = '${theme}'`) // mermaid re-renders on theme change
    await sleep(500)
    await open('mock-pdf', 'contract.pdf', 'pdf'); await shot(`viewer-pdf-${theme}`, 3000)
    await open('mock-xlsx', 'sales.xlsx', 'xlsx'); await shot(`viewer-sheet-${theme}`)
    await open('mock-image', 'diagram.png', 'image'); await shot(`viewer-image-${theme}`)
    await open('mock-md', 'reply.md', 'md'); await shot(`viewer-markdown-${theme}`, 3500)
    // composer chips: drop files on the real file input; the mock upload fakes progress
    await wc.executeJavaScript(`(() => { const dt = new DataTransfer(); dt.items.add(new File(['x'.repeat(2048)], 'contract.pdf')); dt.items.add(new File(['x'.repeat(900)], 'notes.docx')); dt.items.add(new File(['x'], 'tool.exe')); const i = document.querySelector('.composer input[type=file]'); i.files = dt.files; i.dispatchEvent(new Event('change', { bubbles: true })) })()`)
    await shot(`composer-chips-${theme}`, 600)
  }
  wc.off('console-message', onMsg)
  await wc.executeJavaScript("location.hash = ''")
  if (bad.length) {
    process.exitCode = 1
    throw new Error(`viewers step saw ${bad.length} console warning(s)/error(s):\n${bad.join('\n')}`)
  }
}

/** Tweaker mode > Settings > Context, the Context index switch off then on, in light and dark. */
async function contextStep(wc: BrowserWindow['webContents'], dir: string, setTheme: (t: string) => Promise<unknown>): Promise<void> {
  await wc.executeJavaScript('window.desktop.setAdvancedMode(true)')
  wc.reload()
  await new Promise<void>((r) => wc.once('did-finish-load', () => r()))
  await sleep(2500)
  await wc.executeJavaScript(`document.querySelector('[role=dialog] button[aria-label="Close"]')?.click()`) // the welcome tour
  await sleep(600)
  for (const theme of ['light', 'dark']) {
    wc.send('desktop:navigate', 'settings:general')
    await sleep(900)
    await setTheme(theme)
    await sleep(500)
    wc.send('desktop:navigate', 'settings:context')
    await sleep(1500)
    for (const state of ['off', 'on']) {
      const want = state === 'on'
      await wc.executeJavaScript(`(() => { const b = document.querySelector('button[role=switch][aria-label="Context index"]'); if (b && (b.getAttribute('aria-checked') === 'true') !== ${want}) b.click() })()`)
      await sleep(1500)
      await wc.executeJavaScript(`document.querySelector('[aria-label="Context index"]')?.scrollIntoView({ block: 'center' })`)
      await sleep(400)
      wc.invalidate()
      await sleep(400)
      const file = join(dir, `context-index-${state}-${theme}.png`)
      writeFileSync(file, (await wc.capturePage()).toPNG())
      console.log(file)
    }
  }
}

/** Sections rail + menus + settings modal, then the file editor (source, preview, split, Bot-changed banner). Expects the seed from the sections PR notes: Bots Atlas/Scout in "Trip", Quill/Mira in collapsed "Work", Pip pinned, file plan.md on the main Bot. */
async function sectionsStep(wc: BrowserWindow['webContents'], dir: string, setTheme: (t: string) => Promise<unknown>): Promise<void> {
  const js = (code: string) => wc.executeJavaScript(code)
  const shot = async (name: string, ms = 700) => {
    await sleep(ms)
    wc.invalidate()
    await sleep(300)
    const file = join(dir, `${name}.png`)
    writeFileSync(file, (await wc.capturePage()).toPNG())
    console.log(file)
  }
  const press = (key: string) => js(`document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true }))`)
  const rightClick = (sel: string) => js(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); document.querySelector(${JSON.stringify(sel)}).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: r.right - 6, clientY: r.top + 10 })) })()`)
  const clickText = (label: string) => js(`[...document.querySelectorAll('button,[role=menuitem]')].find((b) => b.textContent?.trim().startsWith(${JSON.stringify(label)}))?.click()`)
  const tile = (name: string) => `.rail-tile[aria-label="${name}"]`
  const token = (JSON.parse(readFileSync(dataFile('server.json'), 'utf8')) as { token: string }).token
  const remote = JSON.parse(readFileSync(dataFile('settings.json'), 'utf8')).remoteServer.url as string
  const call = async (method: string, path: string, body?: unknown) => (await fetch(remote + path, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })).json() as Promise<any>
  for (const theme of ['light', 'dark']) {
    wc.send('desktop:navigate', 'settings:general')
    await sleep(900)
    await setTheme(theme)
    await sleep(500)
    wc.send('desktop:navigate', 'chat')
    await sleep(1200)
    await shot(`sections-rail-${theme}`)
    await rightClick(tile('Atlas'))
    await sleep(300)
    await clickText('Move to')
    await shot(`sections-bot-menu-${theme}`)
    await press('Escape')
    await js('document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))')
    await rightClick(tile('Trip'))
    await shot(`sections-section-menu-${theme}`)
    await clickText('Section settings')
    await shot(`sections-settings-${theme}`, 1200)
    await js(`[...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Cancel')?.click()`)
    // the editor: open plan.md from the Library (opens beside the chat)
    wc.send('desktop:navigate', 'library')
    await sleep(1000)
    await clickText('plan.md')
    await sleep(1200)
    await clickText('Edit')
    await sleep(900)
    await shot(`editor-source-${theme}`)
    await clickText('Preview')
    await shot(`editor-preview-${theme}`)
    await clickText('Split')
    await shot(`editor-split-${theme}`)
    // the Bot writes while the owner is typing: banner with a diff
    await clickText('Source')
    await js(`(() => { const c = document.querySelector('.cm-content'); c.focus(); document.execCommand('insertText', false, ' (my edit)') })()`)
    const f = (await call('GET', '/api/files')).find((x: { name: string }) => x.name === 'plan.md')
    await call('PUT', `/api/files/${f.id}`, { baseVersion: f.version, text: '# Weekend plan\n\nThe Bot rewrote this line.\n\n- Friday: pack\n- Saturday: hike\n' })
    await shot(`editor-conflict-${theme}`, 1500)
    await clickText('Take theirs')
    await clickText('Done')
    await call('PUT', `/api/files/${f.id}`, { baseVersion: (await call('GET', `/api/files/${f.id}`)).version, text: '# Weekend plan\n\nDraft for the trip.\n\n- Friday: pack\n- Saturday: hike\n' })
  }
}

/** Crews story from packages/server/scripts/crew-demo.ts: rail, crew thread (mid-conversation and live), Bot-to-Bot cards, the concierge card and the Bench, in both themes. */
async function crewStep(wc: BrowserWindow['webContents'], dir: string, setTheme: (t: string) => Promise<unknown>): Promise<void> {
  const js = (code: string) => wc.executeJavaScript(code)
  const shot = async (name: string, ms = 700) => {
    await sleep(ms)
    wc.invalidate()
    await sleep(300)
    const file = join(dir, `${name}.png`)
    writeFileSync(file, (await wc.capturePage()).toPNG())
    console.log(file)
  }
  const ids = JSON.parse(readFileSync(dataFile('demo-ids.json'), 'utf8')) as Record<string, string>
  const token = (JSON.parse(readFileSync(dataFile('server.json'), 'utf8')) as { token: string }).token
  const remote = JSON.parse(readFileSync(dataFile('settings.json'), 'utf8')).remoteServer.url as string
  const call = async (method: string, path: string, body?: unknown) => (await fetch(remote + path, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })).json() as Promise<any>
  const tile = (name: string) => `.rail-tile[aria-label="${name}"]`
  const click = (sel: string) => js(`document.querySelector(${JSON.stringify(sel)})?.click()`)
  const clickText = (label: string) => js(`[...document.querySelectorAll('button,[role=menuitem],[role=tab]')].find((b) => b.textContent?.trim().startsWith(${JSON.stringify(label)}))?.click()`)
  /** Bots inside a crew folder are reached from the crew view's member avatars. */
  const openBot = async (crew: string, bot: string) => { await click(tile(crew)); await sleep(500); await click(`button[aria-label="Chat with ${bot}"]`) }
  await js(`document.querySelector('[role=dialog] button[aria-label="Close"]')?.click()`) // the welcome tour
  await sleep(500)
  let live = true
  for (const theme of ['light', 'dark']) {
    wc.send('desktop:navigate', 'settings:general')
    await sleep(900)
    await setTheme(theme)
    await sleep(500)
    wc.send('desktop:navigate', 'chat')
    await sleep(1200)
    await click('.rail-mark')
    await shot(`crew-concierge-${theme}`, 1200) // the main chat: "-> Asked Budget" and Budget's own bubble; the rail shows the unread dot on Budget
    await shot(`crew-rail-${theme}`, 200)
    await openBot('Trip', 'Planner'); await shot(`crew-ask-card-${theme}`, 1000)
    await clickText('Asked Budget'); await shot(`crew-ask-card-open-${theme}`, 600)
    await openBot('Work', 'Mail'); await shot(`crew-sender-card-${theme}`, 1000)
    await openBot('Trip', 'Budget'); await shot(`crew-receiver-bubble-${theme}`, 1000)
    if (live) {
      // live scripts: the crew floor, and Mail messaging Budget while Budget thinks
      await call('POST', '/api/sendPrompt', { agentId: ids.trip, messageId: `live-trip-${theme}`, text: 'Great. @Planner draft the itinerary and @Atlas book the cheaper flight.', mentions: [{ type: 'mention', id: ids.planner, name: 'Planner' }, { type: 'mention', id: ids.atlas, name: 'Atlas' }] })
      await call('POST', '/api/sendPrompt', { agentId: ids.mail, messageId: `live-mail-${theme}`, text: 'A taxi receipt for 18 EUR came in. Pass it to Budget too.' })
      await click(tile('Trip'))
      await shot(`crew-thread-thinking-${theme}`, 3500)
      await openBot('Work', 'Mail')
      await shot(`crew-sender-live-${theme}`, 3000)
      live = false
    }
    await click(tile('Trip'))
    await shot(`crew-thread-${theme}`, 1500)
    await clickText('Activity'); await shot(`crew-activity-${theme}`, 800)
    await clickText('Thread')
    await click('button[aria-label="Crew settings"]'); await shot(`crew-settings-${theme}`, 900)
    await clickText('Cancel')
    await click(tile('Bench, 2')); await shot(`crew-bench-${theme}`, 800)
    await click(tile('Bench, 2')) // toggles the panel closed
    await click(tile('Pip')); await js(`(() => { const t = document.querySelector('textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(t, 'ask @'); t.dispatchEvent(new Event('input', { bubbles: true })); t.focus(); t.setSelectionRange(5, 5) })()`)
    await shot(`crew-mention-picker-${theme}`, 700)
    wc.send('desktop:navigate', 'settings:crew')
    await shot(`crew-tweaker-settings-${theme}`, 1200)
  }
}
