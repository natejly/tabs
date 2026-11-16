import { createServer, type Server } from 'node:http'
import { devOn } from '../devMode'
import { mkdirSync } from 'node:fs'
import { expect, test } from '../fixtures'
import type { Page } from '@playwright/test'

/**
 * Attach a Browser tab to a chat; drag a tab or a Bot into the workbench. Local fixture page only (never a real site).
 * Native HTML5 drag-and-drop cannot be driven by Playwright's mouse in Electron, so drags are replayed as DragEvents that share one DataTransfer (as feat-workbench-tabs).
 */
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/attach-and-drag'
const PAGE = `<!doctype html><title>Attach Fixture</title><body style="font-family:sans-serif;padding:24px">
<h1>ALPHA-VISIBLE-HEADING</h1><p>Visible paragraph the owner reads.</p>
<textarea>SECRET-FORM-VALUE</textarea><input value="SECRET-INPUT-VALUE">
<div style="display:none">HIDDEN-DIV-TEXT</div><p id="sel">Select this sentence.</p>`
let web: Server
let port = 0
test.beforeAll(async () => {
  web = createServer((_q, r) => { r.setHeader('content-type', 'text/html'); r.setHeader('set-cookie', 'sid=SECRET-COOKIE; Path=/'); r.end(PAGE) })
  await new Promise<void>((ok) => web.listen(0, '127.0.0.1', ok))
  port = (web.address() as { port: number }).port
})
test.afterAll(() => { web.close() })

/** Start a drag at `src`, hover the point (fx, fy) of `over`, and (when `drop`) drop there. The drag state stays on window.__dt between calls so a spec can look at the highlight first. */
async function drag(page: Page, src: string, over: string, at: { fx: number; fy: number }, drop = true) {
  await page.evaluate(([s, o, fx, fy, d]) => {
    const w = window as unknown as { __dt?: DataTransfer; __src?: Element }
    const box = document.querySelector(o as string)!.getBoundingClientRect()
    const x = box.left + box.width * (fx as number), y = box.top + box.height * (fy as number)
    const fire = (el: Element, type: string) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: w.__dt!, clientX: x, clientY: y }))
    if (!w.__dt) { w.__dt = new DataTransfer(); w.__src = document.querySelector(s as string)!; fire(w.__src, 'dragstart') }
    const under = document.elementFromPoint(x, y)!
    fire(under, 'dragenter'); fire(under, 'dragover')
    if (d) { fire(under, 'drop'); fire(w.__src!, 'dragend'); delete w.__dt; delete w.__src }
  }, [src, over, at.fx, at.fy, drop] as const)
}

test('attach a Browser tab to a chat, tile a web tab, and drag the main Bot in from the rail', async ({ page, env, theme, size: vp }) => {
  test.skip(vp.width < 1000, 'the stage is under 900px at this window size, so the workbench refuses splits (NARROW); the narrow refusal itself is asserted at the end of the large run')
  test.setTimeout(150_000)
  mkdirSync(SHOTS, { recursive: true })
  const size = vp.width > 1000 ? 'large' : 'small'
  const shot = (name: string) => page.screenshot({ path: `${SHOTS}/${size}-${name}-${theme}.png` })
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const call = async (m: string, p: string, body?: unknown) => { const r = await fetch(env.url + p, { method: m, headers: auth, body: body === undefined ? undefined : JSON.stringify(body) }); if (!r.ok) throw new Error(`${m} ${p} ${r.status} ${await r.text()}`); return r.json() as Promise<any> }
  const agents = await call('GET', '/api/agents')
  const main = agents.find((b: { isMain: boolean }) => b.isMain)
  const bot = agents.find((b: { name: string }) => b.name === 'Bot 02')
  const T = `.wb-pane[data-kind="main"][data-bot="${bot.id}"]` // the rail click opened Bot 02's chat (its one Main chat, a pane)
  const page_ = (tabPrefix: string) => `.wb-pane[data-tab^="${tabPrefix}"]`

  // A Browser tab on the local page, beside Bot 02's chat.
  await page.locator('.rail').getByRole('button', { name: 'Bot 02', exact: true }).click()
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
  await devOn(page) // the owner's Browser tab is Dev mode only
  await page.keyboard.press('ControlOrMeta+t')
  await page.getByRole('option', { name: /^Browser/ }).first().click()
  const addr = page.getByLabel('Address')
  await addr.fill(`http://127.0.0.1:${port}/`)
  await addr.press('Enter')
  await expect(page.locator('.wb-tab.on')).toContainText('Attach Fixture')
  const webTab = page.locator('.wb-tab[data-tab^="web:"]')
  const webId = (await webTab.getAttribute('data-tab'))!
  await expect(page.locator('.wb-tab[data-tab^="main:"]')).toHaveCount(0) // a rail click makes thread tabs; a Main pane (rail drag below) is not one

  // B: a web tab dragged from the strip to the right edge of a chat splits (the webview must not swallow the drag).
  await page.locator('.rail').getByRole('button', { name: 'Bot 02', exact: true }).click() // back to its chat
  const chat = page.locator(T)
  await expect(chat).toBeVisible()
  await drag(page, `[data-tab="${webId}"] .wb-tab-btn`, T, { fx: 0.95, fy: 0.5 }, false)
  await expect(page.locator('.tile-drop-preview')).toBeVisible() // the highlight shows during the drag
  await shot('web-edge-highlight')
  await drag(page, `[data-tab="${webId}"] .wb-tab-btn`, T, { fx: 0.95, fy: 0.5 })
  await expect(page.locator('.wb-pane')).toHaveCount(2)
  await expect(page.locator(page_(webId))).toBeVisible()
  await expect(page.locator(T).first()).toBeVisible()
  await page.locator(`${page_(webId)} .web-addr-show strong`).waitFor()

  // Select a sentence in the page so the chip carries it.
  const view = page.locator(`${page_(webId)} webview`)
  await expect.poll(() => view.evaluate((el: any) => el.getTitle?.() ?? '')).toBe('Attach Fixture')
  await view.evaluate((el: any) => el.executeJavaScript(`(() => { const r = document.createRange(); r.selectNodeContents(document.getElementById('sel')); const s = getSelection(); s.removeAllRanges(); s.addRange(r); return String(s) })()`))

  // A: drag the Browser tab onto the chat's composer: a page chip appears with the text count.
  await drag(page, `[data-tab="${webId}"] .wb-tab-btn`, `${T} .composer`, { fx: 0.5, fy: 0.5 }, false)
  await expect(page.locator('.tile-drop-preview[data-zone="attach"]')).toBeVisible()
  await shot('attach-highlight')
  await drag(page, `[data-tab="${webId}"] .wb-tab-btn`, `${T} .composer`, { fx: 0.5, fy: 0.5 })
  const chatBot = (await page.locator(T).first().getAttribute('data-bot'))!
  const chip = page.locator('.page-chip')
  await expect(chip).toContainText('Browser tab attached')
  await chip.locator('.page-chip-main').click() // the options live in a popover
  const pop = page.getByRole('dialog', { name: 'Attached page' })
  await expect(pop).toContainText('Attach Fixture')
  await expect(pop).toContainText('Your selection is included')
  await expect(pop.getByRole('checkbox', { name: /Include page text/ })).toBeChecked() // on by default
  const count = Number(/([\d,]+) characters/.exec(await pop.innerText())![1]!.replace(/,/g, ''))
  expect(count).toBeGreaterThan(20)
  expect(count).toBeLessThan(400) // the visible text only, not the HTML
  await shot('page-chip')
  await page.keyboard.press('Escape')

  // The "+" menu lists open pages too.
  await page.locator(T).first().getByRole('button', { name: 'Attach', exact: true }).click()
  await expect(page.getByRole('menuitem', { name: 'Attach files…' })).toBeVisible()
  await page.getByRole('menuitem', { name: 'Open pages' }).click()
  await expect(page.getByRole('menuitemcheckbox', { name: /Attach Fixture/ })).toBeVisible()
  await shot('plus-menu')
  await page.keyboard.press('Escape')

  // Sending uploads the text as an attachment marked as web content, and the message holds no page text.
  await page.locator(T).getByRole('textbox', { name: 'Message' }).fill('what does this page say?')
  await page.keyboard.press('Enter')
  await expect(chip).toHaveCount(0)
  let att: { id: string; web?: { title: string; url: string } }
  await expect.poll(async () => {
    const t = await call('GET', `/api/agents/${chatBot}/transcript?limit=50`)
    const um = (t.entries ?? t.items ?? []).map((e: any) => e.body ?? e).find((b: any) => b.kind === 'user_message' && b.attachments?.length)
    if (um) att = um.attachments[0]
    return !!um
  }, { timeout: 20_000 }).toBe(true)
  const row = await call('GET', `/api/attachments/${att!.id}`)
  expect(row.source).toBe('web')
  // The owner's bubble shows only what they typed plus a page chip; the page's title and address ride on the attachment, never in the message text.
  expect(att!).toMatchObject({ web: { title: 'Attach Fixture' } })
  const bubble = page.locator(`${T} .bubble.user`).last()
  await expect(bubble.locator('.page-chip')).toContainText('Browser tab attached')
  await expect(bubble).not.toContainText('About this page, quoted')
  expect(row.text).toContain('ALPHA-VISIBLE-HEADING')
  expect(row.text).toContain('Select this sentence')
  for (const secret of ['SECRET-FORM-VALUE', 'SECRET-INPUT-VALUE', 'SECRET-COOKIE', 'HIDDEN-DIV-TEXT', 'sid=']) expect(JSON.stringify(row)).not.toContain(secret)
  expect(row.text.length).toBeLessThanOrEqual(20_000 + 400)
  await shot('after-send')

  // B: the main Bot, dragged from the rail to the right edge of the chat, opens its Main chat as a tile.
  const panesBefore = await page.locator('.wb-pane').count()
  const mainTile = page.locator(`.rail [data-id="${main.id}"]`)
  await expect(mainTile).toHaveAttribute('draggable', 'true')
  await drag(page, `.rail [data-id="${main.id}"]`, T, { fx: 0.97, fy: 0.5 }, false)
  await expect(page.locator('.tile-drop-preview')).toBeVisible()
  await shot('rail-edge-highlight')
  await drag(page, `.rail [data-id="${main.id}"]`, T, { fx: 0.97, fy: 0.5 })
  await expect(page.locator(`.wb-pane[data-bot="${main.id}"][data-kind="main"]`)).toBeVisible()
  await expect(page.locator('.wb-pane')).toHaveCount(panesBefore + 1) // the rail drag adds one pane
  await shot('main-tiled')

  // A narrow window refuses a split and says why; an attach still works there.
  const resize = (w: number, h: number) => env.app.evaluate(({ BrowserWindow }, [cw, ch]) => { BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!.setContentSize(cw!, ch!) }, [w, h])
  await resize(800, 600)
  await expect(page.locator('.wb-pane')).toHaveCount(1)
  await drag(page, `[data-tab="${webId}"] .wb-tab-btn`, '.wb-pane', { fx: 0.97, fy: 0.5 }, false)
  await expect(page.locator('.wb-drop-note')).toContainText('900')
  await shot('narrow-note')
  await page.evaluate(() => { document.dispatchEvent(new DragEvent('dragend', { bubbles: true })); window.dispatchEvent(new DragEvent('dragend')) })
  await resize(vp.width, vp.height)
})
