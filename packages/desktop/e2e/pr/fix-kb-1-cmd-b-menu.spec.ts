import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test } from '../fixtures'
import { gotoUrl, openNewTab } from '../stage'

// KB-1: ⌘B hides and shows the sidebar (View > Hide Sidebar shows it); ⌘\ and, on the Mac, ⌃⌘S do the same.
const hidden = (page: import('@playwright/test').Page) => page.evaluate(() => document.documentElement.hasAttribute('data-rail-hidden'))
let srv: Server, base = ''
test.beforeAll(async () => {
  srv = createServer((_, res) => { res.setHeader('content-type', 'text/html'); res.end('<!doctype html><title>Opened</title><body>page') })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`
})
test.afterAll(() => { srv.close() })

const keys = process.platform === 'darwin' ? ['ControlOrMeta+b', 'ControlOrMeta+\\', 'Control+Meta+s'] : ['ControlOrMeta+b', 'ControlOrMeta+\\']

test('each sidebar key hides then shows the rail', async ({ page }) => {
  for (const k of keys) {
    expect(await hidden(page), k).toBe(false)
    await page.keyboard.press(k)
    await expect.poll(() => hidden(page), { message: `${k} hides` }).toBe(true)
    await page.keyboard.press(k)
    await expect.poll(() => hidden(page), { message: `${k} shows` }).toBe(false)
  }
})

test('⌘B is the same inside a web tab (A25)', async ({ page }) => {
  await openNewTab(page)
  await gotoUrl(page, base)
  await page.keyboard.press('ControlOrMeta+b')
  await expect.poll(() => hidden(page)).toBe(true)
  await page.keyboard.press('ControlOrMeta+b')
  await expect.poll(() => hidden(page)).toBe(false)
})
