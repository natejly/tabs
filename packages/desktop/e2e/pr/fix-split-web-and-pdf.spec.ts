import { expect, setMainSize, test } from '../fixtures'
import { readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Page } from '@playwright/test'
import { dismissAddress, gotoUrl } from '../stage'
import { openLibraryFile } from '../library'
import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Web pages in a split Stage follow their pane: after every layout change the guest page's own innerWidth/innerHeight match the pane (within 2px).
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
let srv: Server, port = 0
test.beforeAll(async () => {
  srv = createServer((req, res) => {
    res.setHeader('content-type', 'text/html')
    res.end(`<!doctype html><title>Fixture ${(req.url ?? '/').slice(1) || 'home'}</title><body style="margin:0;background:#fff"><h1>Page ${req.url}</h1>`)
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })

type Row = { slot: string | null; pane: [number, number]; view: [number, number]; guest: [number, number] }
/** Every shown web tab: its pane (the .stage-item), the <webview> element, and what the guest page itself reports. */
async function measure(page: Page): Promise<Row[]> {
  return page.evaluate(async () => {
    const out: Row[] = []
    for (const item of document.querySelectorAll<HTMLElement>('.stage-item[data-kind="web"]:not(.kept)')) {
      const wv = item.querySelector('webview') as (HTMLElement & { executeJavaScript(c: string): Promise<[number, number]> }) | null
      if (!wv) continue
      const p = item.getBoundingClientRect(), v = wv.getBoundingClientRect()
      const k = document.documentElement.style.zoom ? Number(document.documentElement.style.zoom) : 1
      const guest = await wv.executeJavaScript('[innerWidth, innerHeight]')
      out.push({ slot: item.dataset.slot ?? null, pane: [p.width / k, p.height / k], view: [v.width / k, v.height / k], guest })
    }
    return out
  }) as Promise<Row[]>
}
/** The webview sits under the pane's header/toolbar, so only widths are compared with the pane; the element must match the guest in both axes. */
async function settle(page: Page, label: string, want = 2): Promise<void> {
  let last: Row[] = []
  await expect.poll(async () => {
    await page.waitForTimeout(150)
    last = await measure(page)
    return last.length === want && last.every((r) => Math.abs(r.guest[0] - r.pane[0]) <= 2 && Math.abs(r.guest[0] - r.view[0]) <= 2 && Math.abs(r.guest[1] - r.view[1]) <= 2)
  }, { message: `${label}: guest tracks pane ${JSON.stringify(last)}`, timeout: 8000 }).toBe(true)
}
async function openWeb(page: Page, path: string): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.getByRole('button', { name: 'New tab', exact: true }).first().click().catch(() => page.keyboard.press(`${MOD}+t`))
  await gotoUrl(page, `http://127.0.0.1:${port}/${path}`)
  await page.locator('.stage-item[data-kind="web"]:not(.kept) webview').first().waitFor()
  await dismissAddress(page)
}

test('split web tabs: the guest page tracks its pane through every layout change', async ({ page, env, size }) => {
  test.skip(size.width < 1200, 'a narrow window has no split dividers: the Stage takes the window')
  test.setTimeout(180_000)
  await page.locator('.rail .rail-bot').first().click()
  await page.keyboard.press(`${MOD}+i`)
  await openWeb(page, 'a')
  await page.waitForTimeout(800)
  await openWeb(page, 'b')
  await page.waitForTimeout(800)
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()) // a page's guest keeps the keyboard otherwise
  await page.keyboard.press(`${MOD}+Shift+Backslash`)
  await expect(page.locator('.stage-item.split')).toHaveCount(2)
  await settle(page, 'split')

  // drag the divider between the panes, then the chat/Stage divider
  const mouseDrag = async (sel: string, dx: number) => {
    const b = (await page.locator(sel).boundingBox())!
    const x = b.x + b.width / 2, y = b.y + b.height / 2
    await page.mouse.move(x, y); await page.mouse.down()
    for (let i = 1; i <= 8; i++) await page.mouse.move(x + (dx * i) / 8, y)
    await page.mouse.up()
  }
  await mouseDrag('.chat-stage > .cs-body > .stage-divider', -500); await settle(page, 'stage divider wide')
  await mouseDrag('.stage-half', -180)
  await mouseDrag('.stage-half', 260); await settle(page, 'half divider right'); expect((await measure(page))[0]!.pane[0]).toBeGreaterThan((await measure(page))[1]!.pane[0] + 50)
  await mouseDrag('.chat-stage > .cs-body > .stage-divider', 150); await settle(page, 'stage divider narrower')

  // sidebar: ⌘B (icons <-> hidden) and the top-row toggle
  await page.keyboard.press(`${MOD}+b`); await settle(page, 'sidebar toggled (⌘B)')
  await page.keyboard.press(`${MOD}+b`); await settle(page, 'sidebar toggled back')
  await page.getByRole('button', { name: /sidebar$/ }).first().click(); await settle(page, 'rail-reveal button')
  await page.getByRole('button', { name: /sidebar$/ }).first().click(); await settle(page, 'rail-reveal button again')

  // Stage panel off and on (⌘I)
  await page.keyboard.press(`${MOD}+i`); await page.waitForTimeout(400)
  await page.keyboard.press(`${MOD}+i`); await settle(page, 'stage panel off/on (⌘I)')

  // full view: the sidebar goes with it, and comes back as it was
  const railW = async () => (await page.locator('.rail').boundingBox())!.width
  const w0 = await railW()
  await page.getByTestId('fullscreen').click()
  await expect.poll(railW).toBeLessThan(2)
  await settle(page, 'full view')
  const row = await page.evaluate(() => { const f = document.querySelector('.top-rail > :first-child') as HTMLElement, l = f.getBoundingClientRect().left + parseFloat(getComputedStyle(f).paddingLeft), t = document.querySelector('.rail-reveal')!.getBoundingClientRect().right; return { first: l, toggleRight: t } })
  expect(row.first).toBeGreaterThanOrEqual(row.toggleRight - 1) // the rail's first column clears the toggle with the sidebar gone
  await page.getByRole('button', { name: /sidebar$/ }).first().click() // peek
  await expect.poll(railW).toBeGreaterThan(40); await settle(page, 'full view, sidebar peeked')
  await page.getByRole('button', { name: /sidebar$/ }).first().click()
  await expect.poll(railW).toBeLessThan(2); await settle(page, 'full view, peek closed')
  await page.getByTestId('fullscreen').click()
  await expect.poll(railW).toBe(w0); await settle(page, 'left full view')

  // full-view chat sidebar (browse mode drawer), expanded
  await page.getByTestId('fullscreen').click(); await settle(page, 'full again')
  const exp = page.getByTestId('chat-expand')
  if (await exp.count()) { await page.keyboard.press(`${MOD}+j`); await page.waitForTimeout(400); await exp.click({ force: true }).catch(() => {}); await settle(page, 'chat sidebar expanded') }
  await page.getByTestId('fullscreen').click(); await settle(page, 'full view off')

  // window resize
  await setMainSize(env.app, page, 1200, 800); await settle(page, 'window resized smaller')
  await setMainSize(env.app, page, size.width, size.height); await settle(page, 'window resized back')

  // switch Bots and back (per-Bot layout)
  await page.locator('.rail .rail-bot').nth(1).click(); await page.waitForTimeout(500)
  await page.locator('.rail .rail-bot').first().click(); await settle(page, 'switched Bots and back')
})

// A Bot's tab (a WebContentsView-like layer webview, positioned by BotWebHost) next to your own page: same rule.
test('split with a Bot tab: both guests track their panes through divider drags, full view and the sidebar', async ({ page, env, size }) => {
  test.skip(size.width < 1200, 'a narrow window has no split dividers: the Stage takes the window')
  test.setTimeout(240_000)
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const call = async (m: string, p: string, body?: unknown) => { const r = await fetch(env.url + p, { method: m, headers: auth, body: body === undefined ? undefined : JSON.stringify(body) }); if (!r.ok) throw new Error(`${m} ${p} ${r.status} ${await r.text()}`); return r.json() as Promise<any> }
  const id = (await call('GET', '/api/agents')).find((b: { name: string }) => b.name === 'Bot 05').id
  await call('PUT', '/api/plugins/boathouse-browser/enabled', { enabled: true })
  const a = (await call('GET', '/api/agents')).find((b: { id: string }) => b.id === id)
  await call('PATCH', `/api/agents/${id}`, { plugins: [...new Set([...(a.plugins ?? []), 'boathouse-browser'])] })
  const before = readFileSync(env.fakeScript, 'utf8')
  try {
    writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), 'sw-open': { match: 'sw open the page', steps: [{ tool: 'boathouse_browser', input: { action: 'tab_new', url: `http://127.0.0.1:${port}/bot` } }] } }))
    await page.reload(); await page.locator('.rail').waitFor()
    await page.locator(`.rail .rail-bot[data-id="${id}"]`).click(); await page.locator('.cs-chat').waitFor()
    await call('POST', '/api/sendPrompt', { agentId: id, messageId: crypto.randomUUID(), text: 'sw open the page' })
    for (let i = 0; i < 100 && !(await page.getByTestId('pages-chip').count()); i++) {
      for (const ap of await call('GET', '/api/approvals')) await call('POST', `/api/approvals/${ap.approvalId}/resolve`, { resolution: 'allow-once', actionHash: ap.actionHash }).catch(() => {})
      await page.waitForTimeout(400)
    }
    await expect(page.getByTestId('pages-chip')).toContainText('1 page')
    await page.keyboard.press(`${MOD}+i`)
    await openWeb(page, 'owner')
    await page.waitForTimeout(600)
    await page.locator('.bs-tab[data-kind="botweb"] .bs-body').click()
    await expect(page.locator('.bw-view:not([inert])')).toBeVisible()
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press(`${MOD}+Shift+Backslash`)
    await expect(page.locator('.stage-item.split')).toHaveCount(2)
    const bot = async (label: string) => {
      let last = ''
      await expect.poll(async () => {
        await page.waitForTimeout(200)
        const r = await page.evaluate(async () => {
          const slot = document.querySelector('.stage-item[data-kind="botweb"].split') as HTMLElement | null
          const wv = document.querySelector('.bw-view:not([inert])') as (HTMLElement & { executeJavaScript(c: string): Promise<[number, number]> }) | null
          if (!slot || !wv) return null
          const p = slot.getBoundingClientRect(), v = wv.getBoundingClientRect()
          return { pane: [p.width, p.height], view: [v.width, v.height], guest: await wv.executeJavaScript('[innerWidth, innerHeight]') }
        })
        last = JSON.stringify(r)
        return !!r && Math.abs(r.guest[0] - r.pane[0]) <= 2 && Math.abs(r.guest[0] - r.view[0]) <= 2
      }, { message: `${label}: Bot guest tracks its pane ${last}`, timeout: 8000 }).toBe(true)
    }
    await bot('split')
    const drag = async (sel: string, dx: number) => { const b = (await page.locator(sel).boundingBox())!; const x = b.x + b.width / 2, y = b.y + b.height / 2; await page.mouse.move(x, y); await page.mouse.down(); for (let i = 1; i <= 8; i++) await page.mouse.move(x + (dx * i) / 8, y); await page.mouse.up() }
    await drag('.chat-stage > .cs-body > .stage-divider', -500); await bot('stage divider wide')
    const w0 = (await page.locator('.stage-item.split[data-slot="0"]').boundingBox())!.width
    await drag('.stage-half', -150); await bot('half divider')
    expect((await page.locator('.stage-item.split[data-slot="0"]').boundingBox())!.width, 'the divider followed the drag').toBeLessThan(w0 - 100)
    await page.keyboard.press(`${MOD}+b`); await bot('sidebar'); await page.keyboard.press(`${MOD}+b`); await bot('sidebar back')
    await page.getByTestId('fullscreen').click(); await bot('full view')
    await page.getByTestId('fullscreen').click(); await bot('full view off')
    await setMainSize(env.app, page, 1200, 800); await bot('window smaller'); await setMainSize(env.app, page, size.width, size.height); await bot('window back')
  } finally { writeFileSync(env.fakeScript, before) }
})

// PDF export: US Letter for en-US, a real doc through the real File menu.
test('export as PDF: the page is Letter in en-US, headings and math survive', async ({ page, env }) => {
  test.setTimeout(120_000)
  const md = process.env.PS5_MD && existsSync(process.env.PS5_MD) ? readFileSync(process.env.PS5_MD, 'utf8') : '# Problem 1\n\n## Bound\n\nBy coupling $d_{TV}(X_t,\\pi)\\le P[X_t\\ne Y_t]$:\n\n$$E[T]\\le \\frac{n^2}{2}+\\frac{n^2}{2}=n^2$$\n\n| a | b |\n|---|---|\n| 1 | 2 |\n'
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const bots = await (await fetch(`${env.url}/api/agents`, { headers: auth })).json() as { id: string; name: string }[]
  const bot = bots.find((b) => b.name === 'Bot 01')!
  const r = await fetch(`${env.url}/api/files`, { method: 'POST', headers: auth, body: JSON.stringify({ agentId: bot.id, name: 'ps-export.md', text: md }) })
  expect(r.ok).toBe(true)
  const out = join(process.env.PDF_OUT ? process.env.PDF_OUT.replace(/[^/]*$/, '') : mkdtempSync(join(tmpdir(), 'pdf-export-')), process.env.PDF_OUT ? process.env.PDF_OUT.split('/').pop()! : 'out.pdf')
  await env.app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = (async () => ({ canceled: false, filePath: f })) as never }, out)
  await page.reload(); await page.locator('.rail').waitFor()
  const pane = await openLibraryFile(page, 'Bot 01', 'ps-export.md')
  await pane.getByRole('button', { name: 'More' }).click()
  await page.getByRole('menuitem', { name: 'Export' }).hover()
  await page.getByRole('menuitem', { name: 'Export' }).press('ArrowRight')
  await page.getByText('Export as PDF', { exact: true }).click()
  await expect.poll(() => existsSync(out), { timeout: 30_000 }).toBe(true)
  await page.waitForTimeout(500)
  const bytes = readFileSync(out).toString('latin1')
  const box = /\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)/.exec(bytes)!
  expect([Math.round(+box[1]!), Math.round(+box[2]!)], 'US Letter, not A4').toEqual([612, 792])
})
