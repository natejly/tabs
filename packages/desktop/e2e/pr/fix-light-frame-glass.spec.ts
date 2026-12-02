import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '../fixtures'

/** The window frame (rail, window row, margin around .main) is translucent over native vibrancy in both themes.
 *  SHOT_DIR makes it also capture the composited window (screencapture -R) over a striped backdrop window; run with BOATHOUSE_E2E_VIBRANCY_ACTIVE=1 (a background window's vibrancy is flat under followWindow). */
test('the frame is translucent over vibrancy, and the native material follows the theme', async ({ page, env, theme }) => {
  test.skip(process.platform !== 'darwin', 'vibrancy is macOS only')
  await expect.poll(() => page.evaluate(() => document.documentElement.classList.contains('vibrant'))).toBe(true)
  const alpha = await page.evaluate(() => {
    const c = getComputedStyle(document.querySelector('.app')!).backgroundColor
    return Number(/\/\s*([\d.]+)\s*\)/.exec(c)?.[1] ?? (/^rgba/.test(c) ? c.split(',')[3] : 1))
  })
  expect(alpha, '.app paints a translucent frame').toBeLessThan(0.9)
  const info = await env.app.evaluate(({ BrowserWindow, nativeTheme }) => ({ dark: nativeTheme.shouldUseDarkColors, src: nativeTheme.themeSource, pid: process.pid, b: BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('#/quick'))!.getBounds() }))
  expect(info.dark).toBe(theme === 'dark')

  const dir = process.env.SHOT_DIR
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  await env.app.evaluate(({ BrowserWindow }) => {
    const main = BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('#/quick'))!
    const b = main.getBounds()
    const back = new BrowserWindow({ ...b, frame: false, show: false, focusable: false, hasShadow: false })
    const stripes = 'repeating-linear-gradient(45deg,#e11d48 0 60px,#2563eb 60px 120px,#16a34a 120px 180px,#facc15 180px 240px)'
    void back.loadURL('data:text/html,' + encodeURIComponent(`<body style="margin:0;background:${stripes}">`))
    back.once('ready-to-show', () => { back.showInactive(); main.setAlwaysOnTop(true, 'floating') })
  })
  await new Promise((r) => setTimeout(r, 2500))
  await env.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('#/quick') && w.isVisible() && w.getTitle() !== '')?.moveTop())
  await new Promise((r) => setTimeout(r, 800))
  const { x, y, width, height } = info.b
  execFileSync('screencapture', ['-R', `${x},${y},${width},${height}`, '-o', join(dir, `${process.env.SHOT_TAG ?? 'shot'}-${theme}-screen.png`)])
})
