import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BrowserWindow } from 'electron'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Dev verification hook: GROKBOT_SCREENSHOT=<dir> captures each main view as <dir>/<view>.png. */
export async function runScreenshots(win: BrowserWindow, ready: Promise<void>, dir: string): Promise<void> {
  mkdirSync(dir, { recursive: true })
  const wc = win.webContents
  if (wc.isLoading() || !wc.getURL()) await new Promise<void>((r) => wc.once('did-finish-load', () => r()))
  await ready
  await sleep(2500)
  for (const view of ['chat', 'library', 'settings']) {
    wc.send('desktop:navigate', view)
    await sleep(1500)
    if (view === 'chat') { await wc.executeJavaScript(`document.querySelector('button[aria-label="Show details"]')?.click()`); await sleep(1200) }
    wc.invalidate()
    await sleep(400)
    const file = join(dir, `${view}.png`)
    writeFileSync(file, (await wc.capturePage()).toPNG())
    console.log(file)
  }
  // Tweaker mode: reload with it on, then every page of Settings plus Apps and the chat.
  const wasTweaker = await wc.executeJavaScript('window.desktop.getAdvancedMode()')
  await wc.executeJavaScript('window.desktop.setAdvancedMode(true)')
  wc.reload()
  await new Promise<void>((r) => wc.once('did-finish-load', () => r()))
  await sleep(2500)
  for (const view of ['chat', 'apps', ...['general', 'about', 'plugins', 'models', 'providers', 'server', 'approvals', 'limits', 'computers'].map((p) => `settings:${p}`)]) {
    wc.send('desktop:navigate', view)
    await sleep(1500)
    if (view === 'chat') { await wc.executeJavaScript(`document.querySelector('button[aria-label="Show details"]')?.click()`); await sleep(1200) }
    wc.invalidate()
    await sleep(400)
    const file = join(dir, `tweaker-${view.replace(':', '-')}.png`)
    writeFileSync(file, (await wc.capturePage()).toPNG())
    console.log(file)
  }
  await wc.executeJavaScript(`window.desktop.setAdvancedMode(${wasTweaker === true})`)
  // dev rower gallery (#rowers): two captures so motion differs between frames
  await wc.executeJavaScript("location.hash = '#rowers'")
  for (const n of [1, 2]) {
    await sleep(n === 1 ? 1500 : 1100)
    wc.invalidate()
    await sleep(300)
    const file = join(dir, `rowers${n}.png`)
    writeFileSync(file, (await wc.capturePage()).toPNG())
    console.log(file)
  }
  await wc.executeJavaScript("location.hash = ''")
  console.log('screenshots done')
}
