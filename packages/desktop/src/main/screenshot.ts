import { mkdirSync, writeFileSync } from 'node:fs'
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
  if (process.env.GROKBOT_SCREENSHOT_ONLY === 'context') {
    await contextStep(wc, dir, setTheme) // fast path: Tweaker > Context with the Context index switch off and on, both themes
    console.log('screenshots done')
    return
  }
  if (process.env.GROKBOT_SCREENSHOT_ONLY === 'gaccounts') {
    await gaccountsStep(wc, dir, setTheme) // fast path: Apps > Google (accounts + per-Bot) and a Google card with an account chip, both themes
    console.log('screenshots done')
    return
  }
  if (process.env.GROKBOT_SCREENSHOT_ONLY === 'composer') {
    await composerStep(wc, dir, setTheme) // fast path: the email composer (new draft, reply with quote, approval, held send), both themes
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
    await show('.outbox-mail.held')
    await shot(`composer-held-${theme}`)
    await show('.outbox-mail.sent')
    await shot(`composer-sent-${theme}`)
  }
}
