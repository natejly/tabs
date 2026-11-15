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
  const strip = page.locator('.wb-strip')
  await expect(strip).toBeVisible()
  const box = page.getByRole('dialog', { name: 'Open anything' })
  const input = box.getByRole('combobox')
  const press = async (k: string) => { await page.mouse.move(1, 1); await page.keyboard.press(`ControlOrMeta+${k}`) }
  const openBox = async () => { await press('n'); await expect(box).toBeVisible(); await expect(input).toBeFocused() }
  const tab = (name: RegExp | string) => strip.getByRole('tab', { name })

  // opens with New thread first, then recents; the footer points at > for commands
  await openBox()
  await expect(box.getByRole('option').first()).toContainText('New thread with Kite')
  await expect(box.locator('.omni-foot')).toContainText('for commands')
  await expect(box.getByText('split right')).toBeVisible()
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
  const count = await strip.getByRole('tab').count()

  // a path opens the file as a tab
  await page.locator('.rail').getByRole('button', { name: 'Kite', exact: true }).click()
  await openBox()
  await input.fill('/plan')
  await expect(box.getByRole('option').first()).toContainText('plan.md')
  await page.keyboard.press('Enter')
  await expect(tab('plan.md')).toHaveAttribute('aria-selected', 'true')
  const withFile = await strip.getByRole('tab').count()
  expect(withFile).toBe(count + 1)

  // localhost:PORT is a Preview tab
  await openBox()
  await input.fill(`localhost:${port}`)
  await expect(box.getByRole('option').first()).toContainText(`localhost:${port}`)
  await page.keyboard.press('Enter')
  await expect(tab(new RegExp(`localhost:${port}`))).toHaveAttribute('aria-selected', 'true')

  // an external URL offers the in-app Browser tab first (web tab, #811+), then the owner's own browser; Escape opens nothing
  await openBox()
  await input.fill('https://example.com/docs')
  await expect(box.getByRole('option').first()).toHaveText(/Open in Browser tab/)
  await expect(box.getByRole('option', { name: /Open in your browser/ })).toBeVisible()
  await shot('03-external')
  await page.keyboard.press('Escape')
  await expect(box).toHaveCount(0)
  await expect(strip.getByRole('tab')).toHaveCount(withFile + 1)

  // already open: focused, not duplicated
  await tab('plan.md').click() // any other tab first
  await tab(new RegExp(`localhost:${port}`)).click()
  await openBox()
  await input.fill('/plan')
  await page.keyboard.press('Enter')
  await expect(tab('plan.md')).toHaveAttribute('aria-selected', 'true')
  await expect(strip.getByRole('tab')).toHaveCount(withFile + 1)

  // ⌥↵ opens in the background: the focused tab stays
  await openBox()
  await input.fill('/draft')
  await page.keyboard.press('Alt+Enter')
  await expect(tab('draft.txt')).toHaveAttribute('aria-selected', 'false')
  await expect(tab('plan.md')).toHaveAttribute('aria-selected', 'true')

  // ⇧↵ opens split right
  await openBox()
  await input.fill('/draft')
  await expect(box.getByRole('option').first()).toContainText('draft.txt')
  await shot('04-before-split')
  await page.keyboard.press('Shift+Enter')
  if (info.project.name.startsWith('small')) await expect(page.locator('.tile')).toHaveCount(0) // 900px is under the split threshold: one pane, the new tab takes focus
  else { await expect(page.locator('.tile')).toHaveCount(2); await expect(page.locator('.tile[data-tab^="file:"]')).toHaveCount(2) }
  await expect(tab('draft.txt')).toHaveAttribute('aria-selected', 'true')
  await shot('05-split')

  // Tab changes the target: Canvases has nothing for "plan"
  await openBox()
  await input.fill('plan')
  await page.keyboard.press('Tab'); await page.keyboard.press('Tab'); await page.keyboard.press('Tab')
  await expect(box.getByRole('button', { name: 'Canvases', pressed: true })).toBeVisible()
  await expect(box.getByRole('option')).toHaveCount(1) // only the Ask row
  await page.keyboard.press('Escape')
})
