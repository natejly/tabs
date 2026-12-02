import { expect, test } from '../fixtures'

// Linux/Windows draw Electron's default File/Edit bar; the main window hides it but keeps the app menu installed for its accelerators.
test('the main window hides the menu bar off macOS but keeps the app menu', async ({ env }) => {
  const r = await env.app.evaluate(({ BrowserWindow, Menu }) => {
    const w = BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!
    return { platform: process.platform, visible: w.isMenuBarVisible(), menu: !!Menu.getApplicationMenu() }
  })
  expect(r.menu).toBe(true)
  if (r.platform !== 'darwin') expect(r.visible).toBe(false)
})
