import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dataFile } from './paths'
import { join } from 'node:path'
import type { BrowserWindow } from 'electron'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Dev verification hook: BOATHOUSE_SCREENSHOT=<dir> captures each main view as <dir>/<view>.png. */
export async function runScreenshots(win: BrowserWindow, ready: Promise<void>, dir: string, quick?: { toggle(): void; window(): BrowserWindow | null }): Promise<void> {
  mkdirSync(dir, { recursive: true })
  const wc = win.webContents
  const setTheme = (t: string) => wc.executeJavaScript(`(() => { const sel = [...document.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === 'system')); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, '${t}'); sel.dispatchEvent(new Event('change', { bubbles: true })); })()`)
  if (wc.isLoading() || !wc.getURL()) await new Promise<void>((r) => wc.once('did-finish-load', () => r()))
  if (process.env.BOATHOUSE_SCREENSHOT_ONLY === 'approvals') {
    await approvalsStep(win, dir) // fast path: mock approval cards (#approvals), both themes, plain and Tweaker mode
    console.log('screenshots done')
    return
  }
  if (process.env.BOATHOUSE_SCREENSHOT_ONLY === 'gaccounts') {
    await gaccountsStep(wc, dir, setTheme) // fast path: Apps > Google (accounts + per-Bot) and a Google card with an account chip, both themes
    console.log('screenshots done')
    return
  }
  if (process.env.BOATHOUSE_SCREENSHOT_ONLY === 'composer') {
    await composerStep(wc, dir, setTheme) // fast path: the email composer (new draft, reply with quote, approval, held send), both themes
    console.log('screenshots done')
    return
  }
  if (process.env.BOATHOUSE_SCREENSHOT_ONLY === 'calendar') await sleep(1500) // mock gallery: needs no server, so do not wait for one
  else if (!['mark', 'botid'].includes(process.env.BOATHOUSE_SCREENSHOT_ONLY ?? '')) await ready // the mark and botid galleries need no server
  await sleep(2500)
  if (process.env.BOATHOUSE_SCREENSHOT_ONLY === 'liveview') {
    await liveViewStep(wc, dir) // needs a server whose main Bot's screen is awake (see the live view guide)
    console.log('screenshots done')
    return
  }
  if (process.env.BOATHOUSE_SCREENSHOT_ONLY === 'crew') {
    await crewStep(wc, dir, setTheme) // fast path: crews, @mentions, Bot-to-Bot cards, concierge, Bench (needs packages/server/scripts/crew-demo.ts)
    console.log('screenshots done')
    return
  }
  if (process.env.BOATHOUSE_SCREENSHOT_ONLY === 'activity') {
    // Simple chat (shimmering activity line) and Tweaker chat (thinking preview, per-turn + running usage), both themes.
    for (const theme of ['light', 'dark']) {
      wc.send('desktop:navigate', 'settings:general')
      await sleep(1000)
      await setTheme(theme)
      await sleep(500)
      for (const tweaker of [false, true]) {
        await wc.executeJavaScript(`window.desktop.setAdvancedMode(${tweaker})`)
        wc.reload()
        await new Promise<void>((r) => wc.once('did-finish-load', () => r()))
        await sleep(2500)
        wc.send('desktop:navigate', 'chat')
        await sleep(2500)
        const snap = async (name: string) => {
          wc.invalidate()
          await sleep(400)
          const file = join(dir, `${name}-${theme}.png`)
          writeFileSync(file, (await wc.capturePage()).toPNG())
          console.log(file)
        }
        await snap(tweaker ? 'chat-tweaker' : 'chat-simple')
        if (tweaker) {
          await wc.executeJavaScript(`document.querySelectorAll('.thinking-head')[0]?.click()`)
          await sleep(400)
          await snap('chat-tweaker-expanded')
        }
      }
    }
    await wc.executeJavaScript('window.desktop.setAdvancedMode(false)')
    console.log('screenshots done')
    return
  }
  if (process.env.BOATHOUSE_SCREENSHOT_ONLY === 'context') {
    await contextStep(wc, dir, setTheme) // fast path: Tweaker > Context with the Context index switch off and on, both themes
    console.log('screenshots done')
    return
  }
  if (process.env.BOATHOUSE_SCREENSHOT_ONLY === 'routines') {
    await routinesStep(wc, dir, setTheme) // fast path: reminder + work-routine messages in simple chat, then the Tweaker-mode meta row
    console.log('screenshots done')
    return
  }
  if (process.env.BOATHOUSE_SCREENSHOT_ONLY === 'deliver') {
    await deliverStep(wc, dir, setTheme) // fast path: the Delivered and new-files cards in chat, and the Library with mixed items, both themes
    console.log('screenshots done')
    return
  }
  if (process.env.BOATHOUSE_SCREENSHOT_ONLY === 'files') {
    await filesStep(wc, dir, setTheme) // fast path: the Bot's files as a folder tree (actions, Trash) and the Library's content search, both themes; seeds files through the API
    console.log('screenshots done')
    return
  }
  if (process.env.BOATHOUSE_SCREENSHOT_ONLY === 'calendar') {
    await calendarStep(wc, dir) // fast path: the #calendar mock gallery (day grid, week grid, create approval with a conflict), both themes
    console.log('screenshots done')
    return
  }
  if (process.env.BOATHOUSE_SCREENSHOT_ONLY === 'mark') {
    await markStep(wc, dir) // fast path: #marks gallery, frame strip per theme
    console.log('screenshots done')
    return
  }
  if (process.env.BOATHOUSE_SCREENSHOT_ONLY === 'botid') {
    await botidStep(wc, dir) // fast path: #botid gallery (rail of 10 Bots, chat header, mention picker, duplicate dialog), both themes
    console.log('screenshots done')
    return
  }
  if (process.env.BOATHOUSE_SCREENSHOT_ONLY === 'imessage') {
    await imessageStep(wc, dir) // fast path: iMessage widgets + Messages detail from #mock fixtures
    console.log('screenshots done')
    return
  }
  if (process.env.BOATHOUSE_SCREENSHOT_ONLY === 'ctxpanel') {
    await ctxPanelStep(wc, dir, setTheme) // fast path: the Tweaker Context tab, both themes
    console.log('screenshots done')
    return
  }
  if (process.env.BOATHOUSE_SCREENSHOT_ONLY === 'steer') {
    await steerStep(wc, dir, setTheme) // fast path: steering (pending card + hint + tooltip, skipped badge, Steering chip), both themes; needs a Bot that proposes host_shell and then keeps thinking (see the stub in the steer PR notes)
    console.log('screenshots done')
    return
  }
  if (process.env.BOATHOUSE_SCREENSHOT_ONLY === 'inbox') {
    await inboxStep(wc, dir) // fast path: the #mock Agent inbox, both themes
    console.log('screenshots done')
    return
  }
  if (process.env.BOATHOUSE_SCREENSHOT_ONLY === 'viewers') {
    await viewersStep(wc, dir) // fast path: just the #mock viewers, both themes
    console.log('screenshots done')
    return
  }
  if (process.env.BOATHOUSE_SCREENSHOT_ONLY === 'meetings') {
    await meetingsStep(wc, dir) // fast path: the #mock meetings dialog and live page, both themes
    console.log('screenshots done')
    return
  }
  if (process.env.BOATHOUSE_SCREENSHOT_ONLY === 'voice') {
    await voiceStep(wc, dir, quick) // fast path: mic idle/recording, in-call pill, Settings > Voice, quick entry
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
      if (view === 'chat') { await wc.executeJavaScript(`(() => { document.querySelector('button[aria-label="Chat menu"]')?.click(); return new Promise((r) => setTimeout(() => { [...document.querySelectorAll('[role=menuitem]')].find((el) => (el.textContent || '').includes('Details'))?.click(); r(0) }, 80)) })()`); await sleep(1200) }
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
    if (!(await wc.executeJavaScript(`!!document.querySelector('[role=tab],.tabs')`))) { await wc.executeJavaScript(`(() => { document.querySelector('button[aria-label="Chat menu"]')?.click(); return new Promise((r) => setTimeout(() => { [...document.querySelectorAll('[role=menuitem]')].find((el) => (el.textContent || '').includes('Details'))?.click(); r(0) }, 80)) })()`); await sleep(1000) }
    for (const tab of ['Knowledge', 'Computer']) { await click(tab); await sleep(700); await shot(`chat-${tab.toLowerCase()}`) }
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
    for (const view of ['chat', 'apps', ...['general', 'apps', 'plugins', 'models', 'context', 'providers', 'server', 'approvals', 'limits', 'computers'].map((p) => `settings:${p}`)]) {
      wc.send('desktop:navigate', view)
      await sleep(1500)
      if (view === 'chat') { await wc.executeJavaScript(`(() => { document.querySelector('button[aria-label="Chat menu"]')?.click(); return new Promise((r) => setTimeout(() => { [...document.querySelectorAll('[role=menuitem]')].find((el) => (el.textContent || '').includes('Details'))?.click(); r(0) }, 80)) })()`); await sleep(1200) }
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

/** The Computer tab's Screen card in both themes: live and view-only, then with control on. Run against a server whose Bot's screen is already up. */
async function liveViewStep(wc: BrowserWindow['webContents'], dir: string): Promise<void> {
  const shot = async (name: string, ms = 800) => {
    await sleep(ms)
    wc.invalidate()
    await sleep(300)
    const file = join(dir, `${name}.png`)
    writeFileSync(file, (await wc.capturePage()).toPNG())
    console.log(file)
  }
  const click = (label: string) => wc.executeJavaScript(`[...document.querySelectorAll('button,[role=tab]')].find((b) => b.textContent?.trim() === ${JSON.stringify(label)})?.click()`)
  await wc.executeJavaScript('(window.confirm = () => true, 0)') // the take-control confirm dialog would block a headless run
  wc.on('console-message', (_e, level, message) => { if (level >= 2) console.log('[renderer]', message.slice(0, 300)) })
  await wc.executeJavaScript(`document.querySelector('[role=dialog] button[aria-label*="lose"]')?.click()`) // the first-run welcome tour
  for (const type of ['keyDown', 'keyUp'] as const) wc.sendInputEvent({ type, keyCode: 'Escape' })
  await sleep(500)
  for (const theme of ['light', 'dark']) {
    wc.send('desktop:navigate', 'chat')
    await sleep(1000)
    await wc.executeJavaScript(`document.documentElement.dataset.theme = '${theme}'`)
    if (!(await wc.executeJavaScript(`!!document.querySelector('[role=tab]')`))) { await wc.executeJavaScript(`(() => { document.querySelector('button[aria-label="Chat menu"]')?.click(); return new Promise((r) => setTimeout(() => { [...document.querySelectorAll('[role=menuitem]')].find((el) => (el.textContent || '').includes('Details'))?.click(); r(0) }, 80)) })()`); await sleep(1000) }
    await click('Computer')
    await shot(`liveview-${theme}`, 6000)
    await wc.executeJavaScript(`document.querySelector('.screen-card input[role=switch]')?.click()`)
    await shot(`liveview-control-${theme}`, 2500)
    await wc.executeJavaScript(`document.querySelector('.screen-card input[role=switch]')?.click()`)
    await sleep(500)
  }
}

/** `#botid`: rail-10-bots, rail-tooltip, chat-header, mention-picker and duplicate-dialog per theme, each cropped to its element. */
async function botidStep(wc: BrowserWindow['webContents'], dir: string): Promise<void> {
  const rect = (sel: string): Promise<{ x: number; y: number; width: number; height: number }> =>
    wc.executeJavaScript(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); const p = 12; return { x: Math.max(0, Math.round(r.x - p)), y: Math.max(0, Math.round(r.y - p)), width: Math.round(r.width + 2 * p), height: Math.round(r.height + 2 * p) } })()`)
  const shot = async (name: string, theme: string, sel: string, grow = 0) => {
    wc.invalidate()
    await sleep(300)
    const r = await rect(sel)
    writeFileSync(join(dir, `${name}-${theme}.png`), (await wc.capturePage({ ...r, width: r.width + grow })).toPNG())
    console.log(`${name} ${theme}`)
  }
  for (const theme of ['light', 'dark']) {
    await wc.executeJavaScript("location.hash = '#botid'")
    await sleep(800)
    await wc.executeJavaScript(`document.documentElement.dataset.theme = '${theme}'`)
    await sleep(600)
    await shot('rail-10-bots', theme, '.rail')
    await shot('chat-header', theme, '.chat-head')
    await shot('mention-picker', theme, '.bot-picker')
    const t = await wc.executeJavaScript(`(() => { const r = document.querySelectorAll('.rail-bot')[2].getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) } })()`)
    wc.sendInputEvent({ type: 'mouseMove', ...t })
    await sleep(700)
    await shot('rail-tooltip', theme, '.rail', 200)
    wc.sendInputEvent({ type: 'mouseMove', x: 900, y: 700 })
    await wc.executeJavaScript("location.hash = '#botid-dialog'")
    await sleep(800)
    await shot('duplicate-dialog', theme, '.modal')
  }
}

/** `#marks`: one capture per theme of the whole gallery; the animation strips are frozen frames (see MarkGallery), the live rows are single frames. */
async function markStep(wc: BrowserWindow['webContents'], dir: string): Promise<void> {
  await wc.executeJavaScript("location.hash = '#marks'")
  await sleep(800)
  for (const theme of ['light', 'dark']) {
    await wc.executeJavaScript(`document.documentElement.dataset.theme = '${theme}'`)
    await sleep(600)
    const r = await wc.executeJavaScript("(() => { const b = document.querySelector('.mark-page').getBoundingClientRect(); return { x: 0, y: 0, width: Math.ceil(b.width), height: Math.ceil(b.height) } })()")
    wc.invalidate()
    writeFileSync(join(dir, `mark-${theme}.png`), (await wc.capturePage(r)).toPNG())
    console.log(`mark ${theme}`)
  }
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

/** iMessage widgets, the held-send card and the Messages permissions (missing and ready) from fixtures. Fails on console warnings/errors. */
async function imessageStep(wc: BrowserWindow['webContents'], dir: string): Promise<void> {
  const bad: string[] = []
  const onMsg = (_e: unknown, level: number, message: string) => { if (level >= 2 && !/Electron Security Warning/.test(message)) bad.push(message.slice(0, 300)) }
  wc.on('console-message', onMsg)
  for (const [name, hash] of [['threads', 'threads'], ['thread', 'thread'], ['permissions', 'permissions'], ['permissions-ok', 'permissions-ok']] as const) {
    for (const theme of ['light', 'dark']) {
      await wc.executeJavaScript(`location.hash = '#mock-imessage-${hash}'`)
      wc.reload()
      await new Promise<void>((r) => wc.once('did-finish-load', () => r()))
      await sleep(1500)
      await wc.executeJavaScript(`document.documentElement.dataset.theme = '${theme}'`)
      await sleep(800)
      wc.invalidate()
      await sleep(300)
      const file = join(dir, `imessage-${name}-${theme}.png`)
      writeFileSync(file, (await wc.capturePage()).toPNG())
      console.log(file)
    }
  }
  wc.off('console-message', onMsg)
  await wc.executeJavaScript("location.hash = ''")
  if (bad.length) {
    process.exitCode = 1
    throw new Error(`imessage step saw ${bad.length} console warning(s)/error(s):\n${bad.join('\n')}`)
  }
}

/** Meetings from #mock fixtures (no server data, no devices): the Start dialog (consent reminder + unavailable providers) and the live page with the rail pill, in both themes. */
async function meetingsStep(wc: BrowserWindow['webContents'], dir: string): Promise<void> {
  const bad: string[] = []
  const onMsg = (_e: unknown, level: number, message: string) => { if (level >= 2 && !/Electron Security Warning/.test(message)) bad.push(message.slice(0, 300)) }
  wc.on('console-message', onMsg)
  const shot = async (name: string) => {
    await sleep(900)
    wc.invalidate()
    await sleep(300)
    const file = join(dir, `${name}.png`)
    writeFileSync(file, (await wc.capturePage()).toPNG())
    console.log(file)
  }
  const call = (fn: string) => wc.executeJavaScript(`window.__meetings.${fn}()`)
  for (const theme of ['light', 'dark']) {
    await wc.executeJavaScript("location.hash = '#mock'")
    wc.reload() // fresh recorder and a fresh consent state per theme
    await new Promise<void>((r) => wc.once('did-finish-load', () => r()))
    await sleep(3000)
    wc.send('desktop:navigate', 'chat')
    await sleep(1000)
    await wc.executeJavaScript(`document.documentElement.dataset.theme = '${theme}'`)
    await call('dialog'); await shot(`meetings-dialog-${theme}`)
    await call('close')
    await call('recording'); await shot(`meetings-page-${theme}`)
    await call('micOnly'); await shot(`meetings-page-mic-${theme}`)
  }
  wc.off('console-message', onMsg)
  await wc.executeJavaScript("location.hash = ''")
  if (bad.length) console.error(`meetings step saw ${bad.length} console warning(s)/error(s):\n${bad.join('\n')}`)
}

/** Voice UI states in both themes. Recording and in-call are forced visuals (#mock + a 'mock-voice' window event): no real mic is opened. */
async function voiceStep(wc: BrowserWindow['webContents'], dir: string, quick?: { toggle(): void; window(): BrowserWindow | null }): Promise<void> {
  const shot = async (target: BrowserWindow['webContents'], name: string, ms = 700) => {
    await sleep(ms)
    target.invalidate()
    await sleep(300)
    const file = join(dir, `${name}.png`)
    writeFileSync(file, (await target.capturePage()).toPNG())
    console.log(file)
  }
  const mock = (detail: object) => wc.executeJavaScript(`window.dispatchEvent(new CustomEvent('mock-voice', { detail: ${JSON.stringify(detail)} }))`)
  await wc.executeJavaScript("location.hash = '#mock'")
  wc.reload()
  await new Promise<void>((r) => wc.once('did-finish-load', () => r()))
  await sleep(3000)
  await wc.executeJavaScript(`document.querySelector('[role=dialog] button')?.click()`) // dismiss the welcome tour
  await sleep(600)
  const agentId = await wc.executeJavaScript(`(async () => { const c = await window.desktop.getServerConnection(); const r = await fetch(c.url + '/api/agents', { headers: { authorization: 'Bearer ' + c.token } }); return (await r.json())[0]?.id ?? '' })()`)
  for (const theme of ['light', 'dark']) {
    wc.send('desktop:navigate', 'chat')
    await sleep(900)
    await wc.executeJavaScript(`document.documentElement.dataset.theme = '${theme}'`)
    await shot(wc, `voice-composer-idle-${theme}`)
    await mock({ kind: 'mic' })
    await shot(wc, `voice-composer-recording-${theme}`)
    await mock({ kind: 'talk', agentId })
    await shot(wc, `voice-talkpill-${theme}`)
    await mock({ kind: 'off' })
    wc.send('desktop:navigate', 'settings:general')
    await sleep(900)
    await wc.executeJavaScript(`[...document.querySelectorAll('h1,h2,h3,section,legend')].find((e) => /voice/i.test(e.textContent?.slice(0, 40) ?? ''))?.scrollIntoView()`)
    await shot(wc, `voice-settings-${theme}`)
    if (quick) { // the real quick-entry window (trusted by ipc), opened as the shortcut would
      quick.toggle()
      await sleep(1500)
      const q = quick.window()
      if (q) {
        await q.webContents.executeJavaScript(`document.documentElement.dataset.theme = '${theme}'`)
        await shot(q.webContents, `voice-quick-${theme}`, 600)
        q.hide()
      }
    }
  }
  await wc.executeJavaScript("location.hash = ''")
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

/** Calendar day grid, week grid and a create approval with a conflict, from the `#calendar` mock gallery, light and dark. */
async function calendarStep(wc: BrowserWindow['webContents'], dir: string): Promise<void> {
  await wc.executeJavaScript("location.hash = '#calendar'")
  await sleep(1500)
  for (const theme of ['light', 'dark']) {
    await wc.executeJavaScript(`document.documentElement.dataset.theme = '${theme}'`)
    for (const [id, name] of [['cal-day', 'calendar-day'], ['cal-week', 'calendar-week'], ['cal-approval', 'calendar-approval-conflict']] as const) {
      await wc.executeJavaScript(`document.getElementById('${id}')?.scrollIntoView({ block: 'start' })`)
      await sleep(500)
      wc.invalidate()
      await sleep(300)
      const file = join(dir, `${name}-${theme}.png`)
      writeFileSync(file, (await wc.capturePage()).toPNG())
      console.log(file)
    }
  }
  await wc.executeJavaScript("location.hash = ''")
}

/** The Agent inbox from #mock fixtures (no server data needed), both themes. */
async function inboxStep(wc: BrowserWindow['webContents'], dir: string): Promise<void> {
  await wc.executeJavaScript("location.hash = '#mock'")
  wc.reload()
  await new Promise<void>((r) => wc.once('did-finish-load', () => r()))
  await sleep(3000)
  wc.send('desktop:navigate', 'inbox')
  await sleep(1200)
  await wc.executeJavaScript(`document.querySelector('[role=dialog] button[aria-label*="lose"]')?.click()`) // fresh data root shows the welcome tour
  await sleep(500)
  const scroller = `(() => { let e = document.querySelector('.page'); while (e && !(e.scrollHeight > e.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(e).overflowY))) e = e.parentElement; return e })()`
  for (const theme of ['light', 'dark']) {
    await wc.executeJavaScript(`document.documentElement.dataset.theme = '${theme}'`)
    // Whole page: the viewport is shorter than the list, so scroll by (almost) a screen at a time until the bottom.
    for (let i = 0; ; i++) {
      const more = await wc.executeJavaScript(`(() => { const s = ${scroller}; if (!s) return false; s.scrollTop = ${i} * s.clientHeight * 0.85; return s.scrollTop + s.clientHeight < s.scrollHeight - 1 })()`)
      await sleep(500)
      wc.invalidate()
      await sleep(300)
      const file = join(dir, `inbox-${theme}-${i + 1}.png`)
      writeFileSync(file, (await wc.capturePage()).toPNG())
      console.log(file)
      if (!more || i >= 5) break
    }
  }
  await wc.executeJavaScript("location.hash = ''")
}

/** Tweaker mode > chat > right pane > Context tab: top of the panel, then the lower sections, in each theme. */
async function ctxPanelStep(wc: BrowserWindow['webContents'], dir: string, setTheme: (t: string) => Promise<unknown>): Promise<void> {
  await wc.executeJavaScript('window.desktop.setAdvancedMode(true)')
  wc.reload()
  await new Promise<void>((r) => wc.once('did-finish-load', () => r()))
  await sleep(2500)
  await wc.executeJavaScript(`document.querySelector('[role=dialog] button[aria-label="Close"]')?.click()`) // the welcome tour
  await sleep(600)
  const shot = async (name: string) => {
    wc.invalidate()
    await sleep(500)
    const file = join(dir, name)
    writeFileSync(file, (await wc.capturePage()).toPNG())
    console.log(file)
  }
  for (const theme of ['light', 'dark']) {
    wc.send('desktop:navigate', 'settings:general')
    await sleep(900)
    await setTheme(theme)
    await sleep(500)
    wc.send('desktop:navigate', 'chat')
    await sleep(1500)
    if (!(await wc.executeJavaScript(`!!document.querySelector('[role=tab]')`))) { await wc.executeJavaScript(`(() => { document.querySelector('button[aria-label="Chat menu"]')?.click(); return new Promise((r) => setTimeout(() => { [...document.querySelectorAll('[role=menuitem]')].find((el) => (el.textContent || '').includes('Details'))?.click(); r(0) }, 80)) })()`); await sleep(1000) }
    await wc.executeJavaScript(`[...document.querySelectorAll('[role=tab]')].find((b) => b.textContent?.trim() === 'Context')?.click()`)
    await sleep(1500)
    await shot(`ctxpanel-top-${theme}.png`)
    await wc.executeJavaScript(`(() => { const t = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'View'); t?.click() })()`)
    await sleep(800)
    await wc.executeJavaScript(`document.querySelector('#pane-body')?.parentElement?.scrollTo(0, 99999)`)
    await sleep(500)
    await shot(`ctxpanel-bottom-${theme}.png`)
  }
}


/**
 * Steering, in both themes. Needs a Bot whose first model call proposes host_shell (so an approval card waits) and whose later calls hang
 * (so the turn stays busy): pending card + composer hint + send tooltip, then the Skipped badge, then the Steering chip on a second message.
 */
async function steerStep(wc: BrowserWindow['webContents'], dir: string, setTheme: (t: string) => Promise<unknown>): Promise<void> {
  const js = (code: string) => wc.executeJavaScript(code)
  const shot = async (name: string, ms = 600) => {
    await sleep(ms)
    wc.invalidate()
    await sleep(300)
    const file = join(dir, `${name}.png`)
    writeFileSync(file, (await wc.capturePage()).toPNG())
    console.log(file)
  }
  const type = (text: string) => js(`(() => { const t = document.querySelector('textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(t, ${JSON.stringify(text)}); t.dispatchEvent(new Event('input', { bubbles: true })); t.focus() })()`)
  const enter = async () => { wc.sendInputEvent({ type: 'keyDown', keyCode: 'Return' }); wc.sendInputEvent({ type: 'keyUp', keyCode: 'Return' }) }
  const tip = (on: boolean) => js(`(() => { const b = document.querySelector('.composer-wrap button.send'); b?.dispatchEvent(new MouseEvent('${on ? 'mouseover' : 'mouseout'}', { bubbles: true })) })()`)
  const themes = (process.env.BOATHOUSE_STEER_THEMES ?? 'light,dark').split(',')
  for (const theme of themes) {
    wc.send('desktop:navigate', 'settings:general')
    await sleep(900)
    await js(`document.querySelector('[role=dialog] button[aria-label="Close"]')?.click()`)
    await setTheme(theme)
    await sleep(500)
    wc.send('desktop:navigate', 'chat')
    await sleep(1200)
    // 1. a turn that proposes a command: the card waits, the composer says replying skips it
    await type('Clean up the temp folder')
    await enter()
    await js(`new Promise((r) => { const t = setInterval(() => { if (document.querySelector('.approval.pending')) { clearInterval(t); r() } }, 200); setTimeout(r, 15000) })`)
    await type('Actually, leave it alone')
    await tip(true)
    await shot(`steer-pending-${theme}`, 700)
    await tip(false)
    // 2. reply: the card is skipped and the turn goes on
    await enter()
    await sleep(1500)
    await shot(`steer-skipped-${theme}`)
    // 3. a second message while the model is mid-step: the chip shows until it is picked up
    await type('And tell me what you found')
    await enter()
    await sleep(800)
    await shot(`steer-chip-${theme}`)
    await js(`document.querySelector('.composer-wrap button.send[aria-label="Stop"], .composer-wrap button[aria-label="Stop"]')?.click()`)
    await sleep(800)
  }
}

/** Apps > Google Workspace with several accounts (seeded fixtures), then a Google card in chat, in light and dark. */
async function gaccountsStep(wc: BrowserWindow['webContents'], dir: string, setTheme: (t: string) => Promise<unknown>): Promise<void> {
  await wc.executeJavaScript(`document.querySelector('[role=dialog] button[aria-label="Close"]')?.click()`) // the welcome tour
  await sleep(600)
  const shot = async (name: string) => {
    wc.invalidate()
    await sleep(500)
    const file = join(dir, `${name}.png`)
    writeFileSync(file, (await wc.capturePage()).toPNG())
    console.log(file)
  }
  for (const theme of ['light', 'dark']) {
    wc.send('desktop:navigate', 'settings:general')
    await sleep(900)
    await setTheme(theme)
    await sleep(500)
    wc.send('desktop:navigate', 'apps')
    await sleep(1500)
    await wc.executeJavaScript(`[...document.querySelectorAll('button.app-card')].find((b) => b.textContent?.includes('Google'))?.click()`)
    await sleep(1500)
    await shot(`google-accounts-${theme}`)
    await wc.executeJavaScript(`document.querySelector('[aria-label="Per Bot"]')?.scrollIntoView({ block: 'start' })`)
    await sleep(400)
    await shot(`google-perbot-${theme}`)
    wc.send('desktop:navigate', 'chat')
    await sleep(1500)
    await wc.executeJavaScript(`document.querySelector('.wg-card')?.scrollIntoView({ block: 'center' })`)
    await sleep(400)
    await shot(`google-card-${theme}`)
  }
}

/** The email composer in a seeded chat (fake accounts, no Google): new draft, reply with quoted thread, gmail_send approval, held and sent mail. */
async function composerStep(wc: BrowserWindow['webContents'], dir: string, setTheme: (t: string) => Promise<unknown>): Promise<void> {
  await wc.executeJavaScript(`document.querySelector('[role=dialog] button[aria-label="Close"]')?.click()`) // the welcome tour
  await sleep(600)
  const shot = async (name: string) => {
    wc.invalidate()
    await sleep(500)
    const file = join(dir, `${name}.png`)
    writeFileSync(file, (await wc.capturePage()).toPNG())
    console.log(file)
  }
  const show = async (sel: string, n = 0) => {
    await wc.executeJavaScript(`document.querySelectorAll(${JSON.stringify(sel)})[${n}]?.scrollIntoView({ block: 'center' })`)
    await sleep(500)
  }
  for (const theme of ['light', 'dark']) {
    wc.send('desktop:navigate', 'settings:general')
    await sleep(900)
    await setTheme(theme)
    await sleep(500)
    wc.send('desktop:navigate', 'chat')
    await sleep(1800)
    await show('.wg .cmp', 0)
    await shot(`composer-new-draft-${theme}`)
    await show('.wg .cmp', 1)
    await shot(`composer-reply-collapsed-${theme}`)
    await wc.executeJavaScript(`[...document.querySelectorAll('.cmp-quote .cmp-toggle')].forEach((b) => b.click())`)
    await sleep(300)
    await show('.wg .cmp', 1)
    await shot(`composer-reply-quoted-${theme}`)
    await show('.approval .cmp')
    await shot(`composer-approval-${theme}`)
    await show('.approval .cr')
    await shot(`calendar-approval-account-${theme}`) // the calendar event preview names the Google account
    await show('.wg .cg', 0)
    await shot(`calendar-card-account-${theme}`)
    await show('.outbox-mail.held')
    await shot(`composer-held-${theme}`)
    await show('.outbox-mail.sent')
    await shot(`composer-sent-${theme}`)
  }
}

/** Needs a data root seeded with a Bot, its Delivered and new-files cards, and Library items. */
async function deliverStep(wc: BrowserWindow['webContents'], dir: string, setTheme: (t: string) => Promise<unknown>): Promise<void> {
  await wc.executeJavaScript(`document.querySelector('[role=dialog] button[aria-label="Close"]')?.click()`)
  await sleep(600)
  const shot = async (name: string) => {
    wc.invalidate()
    await sleep(500)
    const file = join(dir, `${name}.png`)
    writeFileSync(file, (await wc.capturePage()).toPNG())
    console.log(file)
  }
  for (const theme of ['light', 'dark']) {
    wc.send('desktop:navigate', 'settings:general')
    await sleep(900)
    await setTheme(theme)
    await sleep(500)
    wc.send('desktop:navigate', 'chat')
    await sleep(1800)
    await shot(`deliver-chat-${theme}`)
    wc.send('desktop:navigate', 'library')
    await sleep(1800)
    await shot(`deliver-library-${theme}`)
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
    await click('.rail [data-main]')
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

/** Bot files on disk: seeds a small project folder through the API, then shoots the Knowledge > Files tree, the row actions, the Trash and the Library content search. */
async function filesStep(wc: BrowserWindow['webContents'], dir: string, setTheme: (t: string) => Promise<unknown>): Promise<void> {
  const js = (code: string) => wc.executeJavaScript(code)
  const shot = async (name: string, ms = 600) => {
    await sleep(ms)
    wc.invalidate()
    await sleep(300)
    const file = join(dir, `${name}.png`)
    writeFileSync(file, (await wc.capturePage()).toPNG())
    console.log(file)
  }
  const token = (JSON.parse(readFileSync(dataFile('server.json'), 'utf8')) as { token: string }).token
  const base = process.env.BOATHOUSE_SCREENSHOT_SERVER ?? `http://localhost:${process.env.PORT ?? 4000}`
  const call = async (method: string, path: string, body?: unknown) => (await fetch(base + path, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })).json() as Promise<any>
  const agents = (await call('GET', '/api/agents')) as Array<{ id: string; kind: string; isMain?: boolean }>
  const bot = (agents.find((a) => a.isMain) ?? agents.find((a) => a.kind === 'bot'))!
  const seed: Array<[string, string]> = [
    ['README.md', '# Boathouse notes\nEverything for the spring trip lives in projects/.\n'],
    ['notes/meeting-2026-10-20.md', '# Standup\n- Booked the cabin\n- The secret ingredient is saffron\n'],
    ['notes/ideas.md', 'Ideas\n- row at dawn\n- sauna after\n'],
    ['projects/trip/itinerary.md', '# Itinerary\nFriday: pack\nSaturday: hike\n'],
    ['projects/trip/budget.csv', 'item,cost\ncabin,420\nfood,180\n'],
    ['projects/boathouse/plan.md', '# Plan\nShip files on disk.\n'],
    ['scripts/rename.py', 'import os\nprint(os.listdir("."))\n'],
    ['old/draft.md', 'A draft nobody needs any more.\n'],
  ]
  const have = new Set(((await call('GET', `/api/files?agentId=${bot.id}`)) as Array<{ path?: string; name: string }>).map((f) => f.path ?? f.name))
  for (const [path, text] of seed) if (!have.has(path)) await call('POST', '/api/files', { agentId: bot.id, path, text })
  await call('POST', '/api/files/folder', { agentId: bot.id, path: 'archive' })
  const draft = ((await call('GET', `/api/files?agentId=${bot.id}`)) as Array<{ id: string; path?: string }>).find((f) => f.path === 'old/draft.md')
  if (draft) await call('DELETE', `/api/files/${draft.id}`)
  const clickText = (label: string) => js(`[...document.querySelectorAll('button,[role=tab]')].find((b) => b.textContent?.trim() === ${JSON.stringify(label)})?.click()`)
  await js(`document.querySelector('[role=dialog] button[aria-label="Close"]')?.click()`)
  await sleep(600)
  for (const theme of ['light', 'dark']) {
    wc.send('desktop:navigate', 'settings:general')
    await sleep(900)
    await setTheme(theme)
    await sleep(500)
    wc.send('desktop:navigate', 'chat')
    await sleep(1200)
    if (!(await js(`!!document.querySelector('[role=tab],.tabs')`))) { await js(`(() => { document.querySelector('button[aria-label="Chat menu"]')?.click(); return new Promise((r) => setTimeout(() => { [...document.querySelectorAll('[role=menuitem]')].find((el) => (el.textContent || '').includes('Details'))?.click(); r(0) }, 80)) })()`); await sleep(1000) }
    await clickText('Knowledge')
    await sleep(900)
    await js(`document.querySelector('.ftree')?.scrollIntoView({ block: 'center' })`)
    await shot(`files-tree-${theme}`)
    await js(`document.querySelector('.ftree-row [aria-label^="Actions for ideas"]')?.click()`)
    await shot(`files-tree-actions-${theme}`)
    await clickText('Trash (1)')
    await shot(`files-trash-${theme}`)
    await clickText('Files')
    wc.send('desktop:navigate', 'library')
    await sleep(1200)
    await js(`(() => { const i = document.querySelector('input[type=search]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'saffron'); i.dispatchEvent(new Event('input', { bubbles: true })) })()`)
    await shot(`library-search-${theme}`, 1200)
  }
}

/** Mock approval cards from the #approvals gallery: light and dark, with and without Tweaker mode's Technical details. */
async function approvalsStep(win: BrowserWindow, dir: string): Promise<void> {
  const wc = win.webContents
  for (const hash of ['#approvals-a', '#approvals-b', '#approvals-b-tweaker']) {
    await wc.executeJavaScript(`location.hash = '${hash}'`)
    await sleep(800)
    for (const theme of ['light', 'dark']) {
      await wc.executeJavaScript(`document.documentElement.dataset.theme = '${theme}'`)
      await sleep(400)
      const h = await wc.executeJavaScript('document.querySelector(".approval-gallery").scrollHeight') as number
      win.setContentSize(760, Math.min(Math.max(h + 8, 600), 2600))
      await sleep(500)
      wc.invalidate()
      await sleep(300)
      const file = join(dir, `${hash.slice(1)}-${theme}.png`)
      writeFileSync(file, (await wc.capturePage()).toPNG())
      console.log(file)
    }
  }
  await wc.executeJavaScript("location.hash = ''")
}

/** The chat with a reminder and a work-routine result: simple chat (light, dark), then Tweaker mode (light, dark). Needs a server seeded with those entries. */
async function routinesStep(wc: BrowserWindow['webContents'], dir: string, setTheme: (t: string) => Promise<unknown>): Promise<void> {
  for (const [mode, tweaker] of [['simple', false], ['tweaker', true]] as const) {
    await wc.executeJavaScript(`window.desktop.setAdvancedMode(${tweaker})`)
    wc.reload()
    await new Promise<void>((r) => wc.once('did-finish-load', () => r()))
    await sleep(2500)
    await wc.executeJavaScript(`document.querySelector('[role=dialog] button[aria-label="Close"]')?.click()`) // the welcome tour
    for (const theme of ['light', 'dark']) {
      wc.send('desktop:navigate', 'settings:general')
      await sleep(900)
      await setTheme(theme)
      await sleep(500)
      wc.send('desktop:navigate', 'chat')
      await sleep(1800)
      wc.invalidate()
      await sleep(400)
      const file = join(dir, `routine-msgs-${mode}-${theme}.png`)
      writeFileSync(file, (await wc.capturePage()).toPNG())
      console.log(file)
    }
  }
}
