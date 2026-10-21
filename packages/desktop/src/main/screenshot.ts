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
  if (process.env.GROKBOT_SCREENSHOT_ONLY === 'context') {
    await contextStep(wc, dir, setTheme) // fast path: Tweaker > Context with the Context index switch off and on, both themes
    console.log('screenshots done')
    return
  }
  if (process.env.GROKBOT_SCREENSHOT_ONLY === 'steer') {
    await steerStep(wc, dir, setTheme) // fast path: steering (pending card + hint + tooltip, skipped badge, Steering chip), both themes; needs a Bot that proposes host_shell and then keeps thinking (see the stub in the steer PR notes)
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
  const themes = (process.env.GROKBOT_STEER_THEMES ?? 'light,dark').split(',')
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
