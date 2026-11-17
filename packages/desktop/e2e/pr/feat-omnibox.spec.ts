import { createServer, type Server } from 'node:http'
import { mkdirSync } from 'node:fs'
import { expect, test, deleteBotsItCreates } from '../fixtures'

/** ⌘N open-anything box: Bot, file path, localhost page, external URL (row only, never launched), split, background, dedupe, Esc, footer. */
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/omnibox'
deleteBotsItCreates()

let web: Server
let port = 0
test.beforeAll(async () => {
  web = createServer((_q, r) => { r.setHeader('content-type', 'text/html'); r.end('<!doctype html><title>Demo</title><body style="font-family:sans-serif"><h1>Local demo</h1>') })
  await new Promise<void>((ok) => web.listen(0, '127.0.0.1', ok))
  port = (web.address() as { port: number }).port
})
test.afterAll(() => { web.close() })

test('⌘N: open anything', async ({ page, env }, info) => {
  test.setTimeout(120_000)
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
    return r.status === 204 ? null : r.json() as Promise<any>
  }
  const shot = async (name: string) => { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/${name}-${info.project.name}.png` }) }
  const kite = await call('POST', '/api/agents', { name: 'Kite' })
  await call('POST', '/api/agents', { name: 'Hexagon' })
  await call('POST', '/api/files', { agentId: kite.id, name: 'plan.md', text: '# Plan\n\nFirst line.\n' })
  await call('POST', '/api/files', { agentId: kite.id, name: 'draft.txt', text: 'Plain draft.\n' })

  await page.reload()
  await page.locator('.rail').getByRole('button', { name: 'Kite', exact: true }).click()
  const nOpen = async () => Number(/(\d+) open/.exec((await page.locator('.sw-btn').first().getAttribute('aria-label').catch(() => null)) ?? '')?.[1] ?? 0) // the switcher's count (only the shown items are in the DOM)
  const cur = (re: RegExp) => expect(page.locator('.sw-btn').first()).toHaveAttribute('aria-label', re) // the Stage's current item
  const showItem = async (title: string | RegExp) => { await page.locator('.sw-btn').first().click(); await page.getByRole('menu', { name: 'Open on the Stage' }).locator('.sw-pick', { hasText: title }).click() }
  const box = page.getByRole('dialog', { name: 'Open anything' })
  const input = box.getByRole('combobox')
  const press = async (k: string) => { await page.mouse.move(1, 1); await page.keyboard.press(`ControlOrMeta+${k}`) }
  const openBox = async () => { await press('n'); await expect(box).toBeVisible(); await expect(input).toBeFocused() }

  // opens with recents and no new-thread row; the footer points at > for commands
  await openBox()
  await expect(box.getByText(/new thread/i)).toHaveCount(0)
  await expect(box.locator('.omni-foot')).toContainText('for commands')
  await expect(box.getByText('beside')).toBeVisible()
  await shot('01-empty')

  // Esc closes, typed text is dropped on the next open
  await input.fill('zzz')
  await page.keyboard.press('Escape')
  await expect(box).toHaveCount(0)
  await openBox()
  await expect(input).toHaveValue('')

  // a Bot name opens that Bot's thread as a tab
  await input.fill('hexa')
  await expect(box.getByRole('option').first()).toContainText('Hexagon')
  await expect(box.getByRole('option').first()).toContainText(/Ready|Thinking|Working|Needs you/) // a plain status word (a new Bot may still be on its first turn)
  await expect(box.getByRole('option').last()).toContainText('Ask Kite: hexa')
  await shot('02-bot')
  await page.keyboard.press('Enter')
  await expect(box).toHaveCount(0)
  await expect(page.locator('.rail').getByRole('button', { name: 'Hexagon', exact: true })).toHaveAttribute('aria-current', 'page')
  const count = await nOpen()

  // a path opens the file on the Stage
  await page.locator('.rail').getByRole('button', { name: 'Kite', exact: true }).click()
  await openBox()
  await input.fill('/plan')
  await expect(box.getByRole('option').first()).toContainText('plan.md')
  await page.keyboard.press('Enter')
  await cur(/^plan\.md,/)
  const withFile = await nOpen()
  expect(withFile).toBe(count + 1)

  // localhost:PORT is a Preview tab
  await openBox()
  await input.fill(`localhost:${port}`)
  await expect(box.getByRole('option').first()).toContainText(`localhost:${port}`)
  await page.keyboard.press('Enter')
  await cur(new RegExp(`localhost:${port}`))
  const withPreview = await nOpen() // (a preview may replace the page it was opened from)

  // an external URL offers a browser page
  await openBox()
  await input.fill('https://example.com/docs')
  await expect(box.getByRole('option').first()).toHaveText(/Open in Browser tab/) // an external address opens as a page on the Stage; not opened here, so Esc leaves the item count alone
  await shot('03-external')
  await page.keyboard.press('Escape')
  await expect(box).toHaveCount(0)
  await expect.poll(nOpen).toBe(withPreview)

  // already open: focused, not duplicated
  await showItem('plan.md') // any other item first
  await showItem(new RegExp(`localhost:${port}`))
  await openBox()
  await input.fill('/plan')
  await page.keyboard.press('Enter')
  await cur(/^plan\.md,/)
  await expect.poll(nOpen).toBe(withPreview)

  // ⌥↵ opens in the background: the focused tab stays
  await openBox()
  await input.fill('/draft')
  await page.keyboard.press('Alt+Enter')
  await expect.poll(nOpen).toBe(withPreview + 1)
  await cur(/^plan\.md,/)

  // ⇧↵ opens beside
  await openBox()
  await input.fill('/draft')
  await expect(box.getByRole('option').first()).toContainText('draft.txt')
  await shot('04-before-split')
  await page.keyboard.press('Shift+Enter')
  await expect(page.locator('.stage-item.split')).toHaveCount(2) // beside: two items share the Stage, at 900px too (the chat is what steps aside)
  await expect(page.locator('.stage-item.split[data-kind="file"]')).toHaveCount(2)
  await cur(/^draft\.txt,/)
  await shot('05-split')

  // Tab changes the target: Canvases has nothing for "plan"
  await openBox()
  await input.fill('plan')
  await page.keyboard.press('Tab'); await page.keyboard.press('Tab'); await page.keyboard.press('Tab')
  await expect(box.getByRole('button', { name: 'Canvases', pressed: true })).toBeVisible()
  await expect(box.getByRole('option')).toHaveCount(1) // only the Ask row
  await page.keyboard.press('Escape')
})
