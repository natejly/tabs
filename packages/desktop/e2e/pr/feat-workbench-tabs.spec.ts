import { createServer, type Server } from 'node:http'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { expect, test, deleteBotsItCreates, type Box } from '../fixtures'
import type { Page } from '@playwright/test'

/**
 * Workbench tabs: one strip for thread, canvas, file and preview tabs; tiling any tab; ⌘W precedence; persistence.
 * Native HTML5 drag-and-drop cannot be driven by Playwright's mouse in Electron, so drags are replayed with DragEvents that share one DataTransfer (as tiles.spec).
 */
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/workbench-tabs'
deleteBotsItCreates()

const TSX = `import { Section, Table } from 'boathouse/canvas'
export default function Canvas() {
  return <Section id="s1" title="Venue shortlist"><Table columns={['Venue', 'Capacity']} rows={[['Lakehouse', 40], ['Mill Hall', 60]]} /></Section>
}
`
let web: Server
let port = 0
test.beforeAll(async () => {
  web = createServer((_q, r) => { r.setHeader('content-type', 'text/html'); r.end('<!doctype html><title>Demo</title><body style="font-family:sans-serif"><h1>Local demo</h1><p>Served from this Mac.</p>') })
  await new Promise<void>((ok) => web.listen(0, '127.0.0.1', ok))
  port = (web.address() as { port: number }).port
})
test.afterAll(() => { web.close() })

const mod = process.platform === 'darwin' ? 'Meta' : 'Control'
const tab = (page: Page, name: RegExp | string) => page.locator('.wb-strip').getByRole('tab', { name })
const tabNames = (page: Page) => page.locator('.wb-strip [role="tab"]').evaluateAll((els) => els.map((e) => (e.getAttribute('title') ?? e.textContent ?? '').trim()))
const pane = (page: Page, name: string) => page.getByRole('group', { name: `${name} tile` })

async function dragTab(page: Page, id: string, to: Box, at: { fx: number; fy: number }) {
  await page.evaluate(([tabId, x, y]) => {
    const src = document.querySelector(`[data-tab="${CSS.escape(tabId as string)}"] .wb-tab-btn`)!
    const dt = new DataTransfer()
    const fire = (el: Element, type: string) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: x as number, clientY: y as number }))
    fire(src, 'dragstart')
    const over = document.elementFromPoint(x as number, y as number)!
    fire(over, 'dragenter'); fire(over, 'dragover'); fire(over, 'drop'); fire(src, 'dragend')
  }, [id, to.x + to.width * at.fx, to.y + to.height * at.fy] as const)
}

test('tabs: open every kind from +, reorder, pin, persist; ⌘W order; split with two threads of one Bot; ⌘1-9', async ({ page, env }, info) => {
  test.setTimeout(150_000)
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
    return r.status === 204 ? null : r.json() as Promise<any>
  }
  const shot = async (name: string) => { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/${name}-${info.project.name}.png` }) }
  const script = JSON.parse(readFileSync(env.fakeScript, 'utf8'))
  script['wb-canvas'] = { match: 'make the venue canvas', tool: 'canvas_create', input: { title: 'Venue shortlist', tsx: TSX } }
  writeFileSync(env.fakeScript, JSON.stringify(script, null, 2))
  const kite = await call('POST', '/api/agents', { name: 'Kite' })
  const pebble = await call('POST', '/api/agents', { name: 'Pebble' })
  await call('POST', '/api/files', { agentId: kite.id, name: 'plan.md', text: '# Plan\n\nFirst line.\n' })
  await call('POST', '/api/files', { agentId: kite.id, name: 'draft.txt', text: 'Plain draft.\n' })
  await call('POST', '/api/sendPrompt', { agentId: kite.id, messageId: 'wb-c1', text: 'make the venue canvas' })
  await expect.poll(async () => (await call('GET', `/api/canvases?agentId=${kite.id}`)).length, { timeout: 30_000 }).toBe(1)

  await page.reload()
  await page.locator('.rail').getByRole('button', { name: 'Kite', exact: true }).click()
  const strip = page.locator('.wb-strip')
  await expect(strip).toBeVisible()
  await expect(strip.getByRole('tab', { name: 'Kite', exact: true, selected: true })).toBeVisible() // a rail click opens the Bot's Main chat as a tab
  const base = await strip.getByRole('tab').count() // Main-chat tabs already open (the first Bot's and Kite's)
  await expect(page.locator('.chat-bar .thread-tabs')).toHaveCount(0) // the per-Bot header thread tabs are gone

  // "+" opens a blank tab; picking a file, canvas or local page turns it into that tab, in place
  const plus = strip.getByRole('button', { name: 'New tab' })
  const choices = page.getByRole('listbox', { name: 'New tab choices' })
  await plus.click()
  await expect(strip.getByRole('tab', { name: 'New tab', selected: true })).toBeVisible()
  await page.getByRole('combobox', { name: 'Search' }).fill('plan.md') // the launcher's Recent list is short: search for the file
  await choices.getByRole('option', { name: /plan\.md/ }).first().click()
  await expect(strip.getByRole('tab', { name: 'New tab' })).toHaveCount(0) // replaced, not a second tab
  await expect(tab(page, 'plan.md')).toHaveAttribute('aria-selected', 'true')
  await plus.click()
  await page.getByRole('combobox', { name: 'Search' }).fill('Venue shortlist')
  await choices.getByRole('option', { name: /Venue shortlist/ }).first().click()
  await expect(tab(page, /Venue shortlist/)).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('.wb-pane iframe').first()).toBeVisible({ timeout: 15_000 })
  await plus.click()
  await page.getByRole('combobox', { name: 'Search' }).fill(`localhost:${port}`)
  await page.keyboard.press('Enter')
  await expect(tab(page, new RegExp(`localhost:${port}`))).toHaveAttribute('aria-selected', 'true')
  await expect(strip.getByRole('tab')).toHaveCount(base + 3)
  // opening the same file again focuses its tab
  await tab(page, 'plan.md').click()
  await expect(strip.getByRole('tab')).toHaveCount(base + 3)
  await shot('01-four-kinds')

  // a new thread for another Bot adds a group with a gap and its own colour
  await plus.click()
  await choices.getByRole('option', { name: /^Pebble/ }).first().click()
  await expect(strip.getByRole('tab')).toHaveCount(base + 4)
  await expect.poll(async () => (await page.locator('.wb-tab.gap').count())).toBeGreaterThan(0)
  await expect(page.locator('.rail').getByRole('button', { name: 'Pebble', exact: true })).toHaveAttribute('aria-current', 'page')

  // reorder: Alt+Left moves the focused tab; pin leads the strip
  await tab(page, 'plan.md').click()
  const before = await tabNames(page)
  await tab(page, 'plan.md').press('Alt+ArrowLeft')
  const after = await tabNames(page)
  expect(after.indexOf('plan.md')).toBe(before.indexOf('plan.md') - 1)
  await tab(page, 'plan.md').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Pin' }).click()
  expect((await tabNames(page))[0]).toBe('plan.md')
  await expect(tab(page, 'plan.md').getByRole('img', { name: 'Pinned' })).toBeVisible()

  // a rail click focuses that Bot's Main chat tab, not its last tab, and makes no second one
  await page.locator('.rail').getByRole('button', { name: 'Kite', exact: true }).click()
  await expect(strip.getByRole('tab', { name: 'Kite', exact: true, selected: true })).toHaveCount(1)
  await expect(strip.getByRole('tab', { name: 'Kite', exact: true })).toHaveCount(1)

  // persistence: tabs survive a reload
  const names = await tabNames(page)
  await page.reload()
  await page.locator('.wb-strip').waitFor()
  await expect.poll(() => tabNames(page)).toEqual(names) // a Main chat tab reads its Bot's name once the thread list has loaded
  await shot('02-after-reload')

  // ⌘W: an unsaved file asks first
  await page.locator('.rail').getByRole('button', { name: 'Kite', exact: true }).click()
  await plus.click(); await page.getByRole('button', { name: 'Open file' }).click()
  await page.getByRole('option', { name: 'draft.txt' }).click()
  await page.locator('.wb-pane').getByRole('radio', { name: 'Edit' }).click()
  const editor = page.getByLabel('Edit draft.txt')
  await editor.click()
  await page.keyboard.type(' more')
  await expect(tab(page, 'draft.txt').getByRole('img', { name: 'Unsaved changes' })).toBeVisible({ timeout: 10_000 })
  await page.keyboard.press(`${mod}+w`)
  const ask = page.getByRole('dialog').filter({ hasText: 'unsaved' })
  await expect(ask).toBeVisible()
  await ask.getByRole('button', { name: 'Cancel' }).click()
  await expect(tab(page, 'draft.txt')).toBeVisible()

  // ⌘W: a side-thread tab archives its thread; Undo brings it back (the Main chat only closes its tab)
  await page.locator('.rail').getByRole('button', { name: 'Pebble', exact: true }).click()
  const box = page.locator('.wb-pane .composer textarea')
  await box.fill('hello there'); await box.press('Enter')
  await expect(page.locator('.transcript')).toContainText('hello there')
  const pebbleThread = (await call('POST', `/api/agents/${pebble.id}/threads`)) as { id: string } // a side thread next to Pebble's Main chat
  await expect.poll(async () => (await tabNames(page)).length).toBeGreaterThan(5)
  await page.locator('.wb-tab[data-tab="thread:' + pebbleThread.id + '"] .wb-tab-btn').click()
  await box.fill('side hello'); await box.press('Enter') // an empty thread would just vanish: give it a message so closing archives it
  await expect(page.locator('.transcript')).toContainText('side hello')
  await page.locator('.wb-tab[data-tab="thread:' + pebbleThread.id + '"] .wb-tab-btn').focus()
  await page.keyboard.press(`${mod}+w`)
  const busy = page.getByRole('button', { name: 'Close anyway' }) // a thread that is still replying asks first and keeps running
  if (await busy.isVisible({ timeout: 1500 }).catch(() => false)) await busy.click()
  await expect(page.locator(`[data-tab="thread:${pebbleThread.id}"]`)).toHaveCount(0)
  await expect.poll(async () => (await call('GET', `/api/agents/${pebble.id}/threads`)).some((t: any) => t.id === pebbleThread.id)).toBe(true)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.locator(`[data-tab="thread:${pebbleThread.id}"]`).first()).toBeVisible({ timeout: 10_000 })

  // split: drag a tab onto the pane's right edge; two threads of the same Bot side by side
  const two = await call('POST', `/api/agents/${kite.id}/threads`)
  const three = await call('POST', `/api/agents/${kite.id}/threads`)
  await page.locator('.rail').getByRole('button', { name: 'Kite', exact: true }).click()
  await expect(page.locator(`[data-tab="thread:${two.id}"]`).first()).toBeVisible({ timeout: 10_000 })
  await expect(page.locator(`[data-tab="thread:${three.id}"]`).first()).toBeVisible({ timeout: 10_000 })
  const stage = page.locator('.wb-stage')
  const sb = (await stage.boundingBox())!
  await page.locator(`[data-tab="thread:${two.id}"] .wb-tab-btn`).click()
  const dragged = `thread:${three.id}` // a second side thread
  await page.locator(`[data-tab="${dragged}"] .wb-tab-btn`).click()
  await page.locator(`[data-tab="thread:${two.id}"] .wb-tab-btn`).click()
  if (info.project.name.startsWith('small')) { // the 900px window is under the split threshold: one pane, drops are refused
    await dragTab(page, dragged, sb, { fx: 0.95, fy: 0.5 })
    await expect(page.locator('.tile')).toHaveCount(0)
  } else {
    await dragTab(page, dragged, sb, { fx: 0.95, fy: 0.5 })
    await expect(page.locator('.tile')).toHaveCount(2)
    const [l, r] = [await pane(page, 'Kite').first().boundingBox(), await pane(page, 'Kite').nth(1).boundingBox()]
    expect(l!.x).not.toBe(r!.x)
    await expect(page.locator('.tile.focused')).toHaveCount(1)
    await shot('03-split')

    // ⌘1 / ⌘2 focus panes; gutter resizes; Esc leaves split
    await page.keyboard.press(`${mod}+1`)
    const first = await page.locator('.tile.focused').getAttribute('data-tab')
    await page.keyboard.press(`${mod}+2`)
    expect(await page.locator('.tile.focused').getAttribute('data-tab')).not.toBe(first)
    const g = page.getByRole('separator', { name: 'Resize panes' })
    const w0 = (await page.locator('.tile').first().boundingBox())!.width
    await g.focus(); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight')
    await expect.poll(async () => (await page.locator('.tile').first().boundingBox())!.width).toBeGreaterThan(w0)
    await page.keyboard.press('Escape')
    await expect(page.locator('.tile')).toHaveCount(0)
    await expect(page.locator('.wb-pane.solo')).toHaveCount(1)
  }

  // Looks: dark and light at 1440 and 760 wide (760 is under the split threshold: one pane)
  const resize = (w: number, h: number) => env.app.evaluate(({ BrowserWindow }, [cw, ch]) => { BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!.setContentSize(cw!, ch!) }, [w, h])
  const settings = await call('GET', '/api/settings')
  for (const theme of ['dark', 'light']) {
    await call('PUT', '/api/settings', { ...settings, theme })
    for (const [w, h] of [[1440, 900], [760, 800]] as const) {
      await resize(w, h)
      await page.waitForTimeout(600)
      if (w === 1440) await dragTab(page, dragged, (await stage.boundingBox())!, { fx: 0.95, fy: 0.5 })
      await page.waitForTimeout(400)
      await shot(`look-${theme}-${w}`)
      if (w === 1440) { await page.keyboard.press('Escape'); await expect(page.locator('.tile')).toHaveCount(0) }
    }
  }
  await call('PUT', '/api/settings', settings)
  await resize(1600, 1000)
})
