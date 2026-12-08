import { createServer, type Server } from 'node:http'
import { readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { gotoUrl, openNewTab, showChat } from '../stage'

// Handing a tab to a Bot transfers the SAME live tab: same webContents, no reload, what the owner typed / scrolled / pushed into history / stored in
// sessionStorage is still there, the Bot reads it, the chip moves into the Bot's group of the strip, and Take back returns it the same way. 127.0.0.1 fixtures only.
let srv: Server, port = 0, loads = 0
test.beforeAll(async () => {
  srv = createServer((req, res) => {
    const p = (req.url ?? '/').split('?')[0]!
    res.setHeader('content-type', 'text/html')
    if (p === '/form') loads++ // every real page load of the form counts: a reload or a re-open would make it 2
    res.end(p === '/form'
      ? '<title>Owner Form</title><body style="font:20px sans-serif;margin:0"><h1>Owner form</h1><input id="note" aria-label="Note"><p id="echo">echo: </p><div style="height:4000px">tall</div><script>note.oninput=()=>{echo.textContent="echo: "+note.value}</script>'
      : '<title>Other</title><body>other')
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })
let before = ''
test.beforeEach(async ({ env }) => { before = readFileSync(env.fakeScript, 'utf8'); loads = 0 })
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

type Env = { url: string; token: string; fakeScript: string; app: import('@playwright/test').ElectronApplication }
const mkApi = (env: Env) => {
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  return async (m: string, p: string, body?: unknown): Promise<any> => { const r = await fetch(env.url + p, { method: m, headers: auth, body: body === undefined ? undefined : JSON.stringify(body) }); if (!r.ok) throw new Error(`${m} ${p} ${r.status} ${await r.text()}`); return r.json() }
}
const guestOf = (env: Env, part: string) => env.app.evaluate(({ webContents }, p) => webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().includes(p))?.id ?? null, part)
const inGuest = <T,>(env: Env, id: number, js: string) => env.app.evaluate(({ webContents }, [i, code]) => webContents.fromId(i as number)!.executeJavaScript(code as string) as Promise<T>, [id, js] as const)
const state = (env: Env, g: number) => inGuest<{ note: string; echo: string; y: number; ss: string | null; hist: number; href: string; navs: number }>(env, g, `({ note: document.querySelector('#note').value, echo: document.querySelector('#echo').textContent, y: Math.round(window.scrollY), ss: sessionStorage.getItem('draft'), hist: history.length, href: location.pathname + location.search, navs: performance.getEntriesByType('navigation').length })`)

async function ownerTab(page: Page, env: Env, path: string) {
  await openNewTab(page)
  await gotoUrl(page, `http://127.0.0.1:${port}${path}`)
  await expect.poll(() => guestOf(env, path), { timeout: 20_000 }).not.toBeNull()
  return (await guestOf(env, path))!
}

test('handing a tab transfers the same live page: no reload, state intact, moves to the Bot group and back; no saved-password fill while handed', async ({ page, env }) => {
  test.setTimeout(300_000)
  const api = mkApi(env)
  const bots = (await api('GET', '/api/agents')) as { id: string; name: string }[]
  const bot = bots.find((b) => b.name === 'Bot 05')!
  writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), 'lt-read': { match: 'lt read the form', steps: [{ tool: 'tool_search', input: { query: 'browser' } }, { tool: 'boathouse_browser', input: { action: 'get_text' } }] } }))
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator(`.rail .rail-bot[data-id="${bot.id}"]`).click(); await showChat(page); await page.locator('.cs-chat').waitFor()

  await ownerTab(page, env, '/other') // another owner tab first, to compare placement and width with
  const g = await ownerTab(page, env, '/form')
  expect(loads).toBe(1)
  // The owner is partly through a form: typed text, scrolled, a history entry, sessionStorage.
  await inGuest(env, g, `(()=>{const n=document.querySelector('#note');n.value='half-filled by the owner';n.dispatchEvent(new Event('input',{bubbles:true}));sessionStorage.setItem('draft','step-1');history.pushState({s:2},'','/form?step=2');window.scrollTo(0,700)})()`)
  const was = await state(env, g)
  expect(was).toMatchObject({ note: 'half-filled by the owner', echo: 'echo: half-filled by the owner', y: 700, ss: 'step-1', href: '/form?step=2' })
  const webviews = () => env.app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((w) => w.getType() === 'webview').map((w) => w.id).sort())
  const ids0 = await webviews()

  const chip = page.locator('.bs-tab', { hasText: 'Owner Form' })
  await expect(page.locator('.bs-list .bs-tab', { hasText: 'Owner Form' })).toHaveCount(1) // in the owner's list
  await expect(page.locator('[data-testid="bot-tabs"] .bs-tab', { hasText: 'Owner Form' })).toHaveCount(0)

  // Hand it over (the same IPC the hand-off sheet uses).
  await page.evaluate(([b, id]) => window.desktop.botweb!.handTab(b as string, id as number), [bot.id, g] as const)
  const banner = page.locator('.wtb-drive')
  await expect(banner).toContainText('Bot 05 is driving')
  await expect(page.locator('[data-testid="bot-tabs"] .bs-tab', { hasText: 'Owner Form' })).toHaveCount(1) // now under the Bot's section
  await expect(page.locator('.bs-list .bs-tab', { hasText: 'Owner Form' })).toHaveCount(0) // and not in the owner's list
  await expect(chip).toHaveClass(/\bon\b/) // still the one in front: the owner can watch
  expect(await webviews()).toEqual(ids0) // same webviews, none created
  // Strip layout: the owner's tabs come first, the Bot's tab has the owner's width, the divider is plain (named only for assistive tech), and the Bot is on the tab itself.
  const mine = (await page.locator('.bs-list .bs-tab').first().boundingBox())!, theirs = (await chip.boundingBox())!
  expect(mine.x).toBeLessThan(theirs.x)
  expect(Math.abs(mine.width - theirs.width)).toBeLessThanOrEqual(1)
  const sep = page.getByTestId('bot-tabs-sep')
  await expect(sep).toHaveAttribute('aria-label', "Bot 05's browser")
  await expect(sep).toHaveText('')
  await expect(page.locator('.bs-glabel')).toHaveCount(0)
  await expect(chip.locator('.bs-body')).toHaveAttribute('title', /Bot 05's browser/)
  await expect(chip.locator('.bs-ico img, .bs-ico svg').first()).toBeVisible() // the Bot's face
  expect(await guestOf(env, '/form')).toBe(g) // the same webContents id
  expect(await state(env, g)).toEqual(was) // no reload: values, scroll, sessionStorage, history all as they were
  expect(loads).toBe(1)

  // Saved-password fill is unavailable while handed (it fills only on the owner's own click, in main).
  const fill = await page.evaluate((id) => window.desktop.chromeOwner!.autofill.fill(id as number, 'any'), g)
  expect(fill).toMatchObject({ ok: false, error: expect.stringMatching(/not available while a Bot is driving/) })
  expect(await page.evaluate((id) => window.desktop.chromeOwner!.autofill.list(id as number), g)).toEqual([])

  // The Bot reads the very same page.
  const sent = await api('POST', '/api/sendPrompt', { agentId: bot.id, messageId: crypto.randomUUID(), text: 'lt read the form' })
  expect(sent).toBeTruthy()
  const t0 = Date.now(); let read = ''
  while (Date.now() - t0 < 60_000 && !read.includes('half-filled by the owner')) {
    await new Promise((r) => setTimeout(r, 500))
    for (const ap of await api('GET', '/api/approvals')) await api('POST', `/api/approvals/${ap.approvalId}/resolve`, { resolution: 'allow-once', actionHash: ap.actionHash }).catch(() => {})
    read = ((await api('GET', `/api/agents/${bot.id}/transcript`)).entries as { body: { kind: string; name?: string; output?: string } }[]).filter((e) => e.body.kind === 'tool_call' && e.body.name === 'boathouse_browser').map((e) => e.body.output ?? '').join('\n')
  }
  expect(read).toContain('echo: half-filled by the owner')
  // A tab the Bot ends up on another site with is still the owner's session: navigation is free (owner's choice), but never to a bank.
  expect(loads).toBe(1)

  // The run ending (or Take back) hands it back: same page again, back in the owner's list.
  await expect(banner).toHaveCount(0)
  await expect(page.locator('.bs-list .bs-tab', { hasText: 'Owner Form' })).toHaveCount(1)
  await expect(page.locator('[data-testid="bot-tabs"] .bs-tab', { hasText: 'Owner Form' })).toHaveCount(0)
  expect(await guestOf(env, '/form')).toBe(g)
  expect(await state(env, g)).toEqual(was)
  expect(loads).toBe(1)
  expect(await webviews()).toEqual(ids0)

  // Again, and this time the owner clicks Take back: the same result, still no reload.
  await page.evaluate(([b, id]) => window.desktop.botweb!.handTab(b as string, id as number), [bot.id, g] as const)
  await expect(banner).toContainText('is driving')
  await expect(page.locator('[data-testid="bot-tabs"] .bs-tab', { hasText: 'Owner Form' })).toHaveCount(1)
  await banner.getByRole('button', { name: 'Take back' }).click()
  await expect(banner).toHaveCount(0)
  await expect(page.locator('.bs-list .bs-tab', { hasText: 'Owner Form' })).toHaveCount(1)
  await expect(page.locator('[data-testid="bot-tabs"] .bs-tab', { hasText: 'Owner Form' })).toHaveCount(0)
  expect(await guestOf(env, '/form')).toBe(g)
  expect(await state(env, g)).toEqual(was)
  expect(loads).toBe(1)
})
