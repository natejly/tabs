import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test } from '../fixtures'
import { currentLayout, gotoUrl, setLayout } from '../stage'

// Top right: one button for each layout you are NOT in (no Layout menu); the Bot pill has no chevron (right-click and ArrowDown open its menu); ⌘B toggles the sidebar (also from a web page);
// nothing on the right of the window is a gradient while the tabs fit.
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
let srv: Server, base = ''
test.beforeAll(async () => {
  srv = createServer((_, res) => { res.setHeader('content-type', 'text/html'); res.end('<!doctype html><title>Keys</title><body style="margin:0"><input id="t" value="x">') })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`
})
test.afterAll(() => { srv.close() })

const btns = (page: import('@playwright/test').Page) => page.locator('.top-rail .tr-layout')
const kinds = async (page: import('@playwright/test').Page) => btns(page).evaluateAll((els) => els.map((e) => e.getAttribute('data-layout-btn')))

test('the two other layouts are buttons in every layout, and a click switches', async ({ page, size: vp }) => {
  const narrow = vp.width < 1000 // no Split in a narrow window
  await expect(page.locator('.top-rail [aria-label="Layout"], .top-rail button[aria-label^="Layout"]')).toHaveCount(0) // the Layout menu is gone
  await setLayout(page, 'hidden')
  expect(await currentLayout(page)).toBe('hidden')
  expect(await kinds(page)).toEqual(narrow ? ['full'] : ['split', 'full']) // Chat only: Split, Full
  await expect(page.locator('.top-rail .stage-open')).toHaveCount(0) // no + in Chat only
  if (narrow) {
    await btns(page).first().click(); expect(await currentLayout(page)).toBe('full')
    expect(await kinds(page)).toEqual(['hidden'])
    await btns(page).first().click(); expect(await currentLayout(page)).toBe('hidden')
    return
  }
  await page.locator('.top-rail .tr-layout[data-layout-btn="split"]').click(); expect(await currentLayout(page)).toBe('split')
  expect(await kinds(page)).toEqual(['hidden', 'full']) // Split: Chat only, Full
  await page.locator('.top-rail .tr-layout[data-layout-btn="full"]').click(); expect(await currentLayout(page)).toBe('full')
  expect(await kinds(page)).toEqual(['hidden', 'split']) // Full: Chat only, Split
  await page.locator('.top-rail .tr-layout[data-layout-btn="split"]').click(); expect(await currentLayout(page)).toBe('split')
  await page.locator('.top-rail .tr-layout[data-layout-btn="hidden"]').click(); expect(await currentLayout(page)).toBe('hidden')
  // ⌘⇧B still cycles
  await page.locator('body').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press(`${MOD}+Shift+b`); expect(await currentLayout(page)).toBe('split')
  // a tooltip says the name and the key
  await page.locator('.top-rail .tr-layout[data-layout-btn="full"]').hover()
  await expect(page.getByRole('tooltip')).toContainText('Full')
  await expect(page.getByRole('tooltip')).toContainText(process.platform === 'darwin' ? '⌘⌥3' : 'Ctrl+Alt+3')
})

test('the Bot pill has no chevron; right-click and ArrowDown open its menu', async ({ page }) => {
  await expect(page.locator('.top-rail .chat-id').first()).toBeVisible()
  await expect(page.locator('.top-rail .chat-id-chev, [data-testid="chat-menu-chevron"]')).toHaveCount(0)
  const pill = page.locator('.top-rail .chat-id').first()
  await pill.click({ button: 'right' })
  const menu = page.getByRole('menu').first()
  for (const n of ['Start fresh', 'Bot settings', 'Details']) await expect(menu.getByRole('menuitem', { name: n })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await pill.focus(); await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('menu').first().getByRole('menuitem', { name: 'Start fresh' })).toBeVisible()
})

test('⌘B toggles the sidebar, from the app and from a web page; ⌘\\ is its alias', async ({ page, env, size: vp }) => {
  test.skip(vp.width < 1000, 'wide layouts')
  const html = page.locator('html')
  await page.locator('.rail').waitFor()
  await page.locator('body').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press(`${MOD}+b`); await expect(html).toHaveAttribute('data-rail-hidden', /.*/)
  await page.keyboard.press(`${MOD}+b`); await expect(html).not.toHaveAttribute('data-rail-hidden', /.*/)
  await page.keyboard.press(`${MOD}+Backslash`); await expect(html).toHaveAttribute('data-rail-hidden', /.*/)
  await page.keyboard.press(`${MOD}+Backslash`); await expect(html).not.toHaveAttribute('data-rail-hidden', /.*/)
  // with a page focused
  await page.keyboard.press(`${MOD}+t`)
  { const f = page.getByTestId('newtab').getByRole('combobox'); await f.fill('about:blank'); await f.press('Enter') }
  await gotoUrl(page, `${base}/`)
  await expect(page.locator('.bs-tab', { hasText: 'Keys' }).first()).toBeVisible()
  await expect.poll(() => env.app.evaluate(({ webContents }, n) => webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().includes(n))?.id ?? -1, base)).toBeGreaterThan(-1)
  const id = await env.app.evaluate(({ webContents }, n) => webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().includes(n))!.id, base)
  const send = () => env.app.evaluate(({ webContents }, i) => {
    const wc = webContents.fromId(i)!, modifiers = [process.platform === 'darwin' ? 'meta' : 'control']
    wc.focus(); wc.sendInputEvent({ type: 'keyDown', keyCode: 'b', modifiers } as never); wc.sendInputEvent({ type: 'keyUp', keyCode: 'b', modifiers } as never)
  }, id)
  await send(); await expect(html).toHaveAttribute('data-rail-hidden', /.*/)
  await send(); await expect(html).not.toHaveAttribute('data-rail-hidden', /.*/)
})

test('no gradient or mask on the right while the tabs fit', async ({ page, size: vp }) => {
  for (const l of vp.width < 1000 ? ['hidden', 'full'] as const : ['split', 'full', 'hidden'] as const) {
    await setLayout(page, l)
    const found = await page.evaluate(() => {
      const out: string[] = []
      for (const el of document.querySelectorAll('.top-rail, .top-rail *, .rail-scroll')) for (const pe of [null, '::before', '::after']) {
        const cs = getComputedStyle(el, pe), mi = cs.maskImage || (cs as unknown as { webkitMaskImage: string }).webkitMaskImage
        if (cs.backgroundImage.includes('gradient') || (mi && mi !== 'none')) out.push(`${(el as HTMLElement).className}${pe ?? ''}`)
      }
      return out
    })
    expect(found, `gradient or mask in ${l}`).toEqual([])
    // the strip fits: nothing to scroll, so no overflow hint either
    const over = await page.evaluate(() => { const s = document.querySelector('.top-rail .bs-scroll'); return s ? s.scrollWidth - s.clientWidth : 0 })
    expect(over).toBeLessThanOrEqual(0)
  }
})
