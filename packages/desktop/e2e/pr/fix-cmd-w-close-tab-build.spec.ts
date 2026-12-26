import { readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test, SHOWN_CHAT } from '../fixtures'
import { openLibraryFile } from '../library'
import { gotoUrl, openNewTab, showChat } from '../stage'

// Cmd+W (Ctrl+W elsewhere) closes the active tab from any focus context and never closes or hides the window.
// "real" keys come from the main process (sendInputEvent): they take the same path as a physical key (before-input-event, then the page, then the menu accelerator), which page.keyboard (CDP) skips.
const MAC = process.platform === 'darwin'
const MOD = MAC ? 'meta' : 'control'
const TABS = '.top-rail .bs-tab'
const TSX = `import { Section } from 'boathouse/canvas'
export default function Canvas() {
  return <Section id="s1" title="CmdW"><p>canvas</p></Section>
}
`
let srv: Server
let port = 0
test.beforeAll(async () => {
  srv = createServer((_q, res) => { res.setHeader('content-type', 'text/html'); res.end('<!doctype html><title>Plain</title><input id="f" style="width:300px;height:40px"><body>plain page</body>') })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })

/** A physical Cmd/Ctrl+W into the focused page of `target`: the main window, or the Browser tab's guest. */
async function realClose(app: ElectronApplication, target: 'window' | 'guest'): Promise<void> {
  await app.evaluate(({ BrowserWindow, webContents }, [t, mod]) => {
    const win = BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('#/quick'))!
    const wc = t === 'guest' ? webContents.getAllWebContents().find((c) => c.getType() === 'webview')! : win.webContents
    const modifiers = [mod as 'control' | 'meta']
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'W', modifiers })
    wc.sendInputEvent({ type: 'char', keyCode: 'w', modifiers })
    wc.sendInputEvent({ type: 'keyUp', keyCode: 'W', modifiers })
  }, [target, MOD] as const)
}
const windowAlive = (app: ElectronApplication) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((w) => !w.isDestroyed() && w.isVisible() && !w.webContents.getURL().includes('#/quick')))

async function start(page: Page, env: { throwaway: string }): Promise<void> {
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
}
async function check(page: Page, app: ElectronApplication, before: number, how: 'real' | 'cdp', target: 'window' | 'guest' = 'window') {
  if (how === 'real') await realClose(app, target); else await page.keyboard.press('ControlOrMeta+w')
  await expect(page.locator(TABS)).toHaveCount(before - 1)
  expect(await windowAlive(app)).toBe(true)
}

for (const how of ['real', 'cdp'] as const) {
  test.describe(how, () => {
    test('chrome focus (nothing focused)', async ({ page, env }) => {
      await start(page, env)
      await openNewTab(page)
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
      await check(page, env.app, await page.locator(TABS).count(), how)
    })
    test('chat composer focus', async ({ page, env }) => {
      await start(page, env)
      await openNewTab(page)
      // chat and tab strip are on screen together only in a wide window (the small project is 900px)
      await env.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('#/quick'))!.setContentSize(1400, 850))
      await expect(page.locator('.chat-stage[data-narrow]')).toHaveCount(0)
      await page.locator(`${SHOWN_CHAT} .composer:visible textarea`).focus()
      await check(page, env.app, await page.locator(TABS).count(), how)
    })
    test('file editor (CodeMirror) focus', async ({ page, env }) => {
      test.setTimeout(120_000)
      const pane = await openLibraryFile(page, 'Bot 01', 'notes.txt')
      await pane.getByRole('radio', { name: 'Edit' }).click()
      await page.getByLabel('Edit notes.txt').click()
      await expect(page.getByLabel('Edit notes.txt')).toBeFocused()
      await check(page, env.app, await page.locator(TABS).count(), how)
    })
    test('terminal focus', async ({ page, env }) => {
      test.setTimeout(120_000)
      await start(page, env)
      await openNewTab(page)
      await page.getByRole('option', { name: 'New terminal', exact: true }).click()
      await expect(page.getByTestId('terminal-tab').locator('.xterm-helper-textarea')).toBeFocused()
      await check(page, env.app, await page.locator(TABS).count(), how)
    })
    test('sandboxed iframe (canvas) focus', async ({ page, env }) => {
      test.skip(how === 'cdp', 'CDP keys go straight into the frame, past main (before-input-event): not a real key')
      test.setTimeout(120_000)
      const script = JSON.parse(readFileSync(env.fakeScript, 'utf8'))
      script['cw-create'] = { match: 'make the cmdw canvas', tool: 'canvas_create', input: { title: 'CmdW', tsx: TSX } }
      writeFileSync(env.fakeScript, JSON.stringify(script, null, 2))
      await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click() // chat first: a 900px window gives the Stage the whole window once it is on
      await showChat(page)
      const box = page.locator(`${SHOWN_CHAT} .composer:visible textarea`)
      await box.fill('make the cmdw canvas')
      await box.press('Enter')
      const card = page.locator(`${SHOWN_CHAT} .transcript .canvas-card:has(iframe)`).first()
      await expect(card).toBeVisible({ timeout: 30_000 })
      await card.getByRole('button', { name: 'Open in new tab' }).click()
      const frame = page.locator('iframe.viewer-frame')
      await expect(frame).toBeVisible()
      await frame.focus()
      await expect.poll(() => page.evaluate(() => document.activeElement instanceof HTMLIFrameElement)).toBe(true)
      await page.waitForTimeout(500) // the focus report reaches main
      await check(page, env.app, await page.locator(TABS).count(), how)
    })
    test('browser (webview) tab focus', async ({ page, env }) => {
      test.skip(how === 'cdp', 'CDP keys go to the app page, never into the guest: not a real key')
      test.setTimeout(120_000)
      await start(page, env)
      await openNewTab(page)
      await gotoUrl(page, `http://127.0.0.1:${port}/`)
      const wv = page.locator('.stage-item[data-kind="web"]:not(.kept) webview')
      await expect(wv).toBeVisible()
      await page.waitForTimeout(1500)
      await wv.click()
      await check(page, env.app, await page.locator(TABS).count(), how, 'guest')
    })
  })
}
