import { createServer, type Server } from 'node:http'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { gotoUrl, openBotChipMenu, showChat } from '../stage'

// A Bot opens and switches its own tabs, gets a tab context line each turn, and tabs change hands in both directions: the owner's very tab goes to the Bot
// (same webContents: what the owner typed is still there), and the Bot's page opens as an owner tab. 127.0.0.1 fixtures only, no real site, no Chrome.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/feat-bot-tabs-handoff'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
let srv: Server, port = 0
test.beforeAll(async () => {
  srv = createServer((req, res) => {
    const p = (req.url ?? '/').split('?')[0]!
    res.setHeader('content-type', 'text/html')
    res.end(p === '/form'
      ? '<title>Owner Form</title><body style="font:20px sans-serif"><h1>Owner form</h1><input id="note" aria-label="Note"><p id="echo">echo: </p><script>note.oninput=()=>{echo.textContent="echo: "+note.value}</script>'
      : `<title>Page ${p}</title><body style="font:20px sans-serif"><h1>Page ${p}</h1>`)
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })
let before = ''
test.beforeEach(async ({ env }) => { before = readFileSync(env.fakeScript, 'utf8') })
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

type Env = { url: string; token: string; fakeScript: string; app: import('@playwright/test').ElectronApplication }
const mkApi = (env: Env) => {
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  return async (m: string, p: string, body?: unknown): Promise<any> => { const r = await fetch(env.url + p, { method: m, headers: auth, body: body === undefined ? undefined : JSON.stringify(body) }); if (!r.ok) throw new Error(`${m} ${p} ${r.status} ${await r.text()}`); return r.json() }
}
const base = () => `http://127.0.0.1:${port}`
const step = (input: Record<string, unknown>) => ({ tool: 'boathouse_browser', input })
const script = (env: Env, extra: Record<string, unknown>) => writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), ...extra }))

/** The owner's webview showing `part` of a URL: its webContents id (what the app calls the guest). */
const guestOf = (env: Env, part: string) => env.app.evaluate(({ webContents }, p) => webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().includes(p))?.id ?? null, part)
const inGuest = <T,>(env: Env, id: number, js: string) => env.app.evaluate(({ webContents }, [i, code]) => webContents.fromId(i as number)!.executeJavaScript(code as string) as Promise<T>, [id, js] as const)

async function setup(page: Page, env: Env) {
  const api = mkApi(env)
  const bots = (await api('GET', '/api/agents')) as { id: string; name: string }[]
  const id = bots.find((b) => b.name === 'Bot 05')!.id
  const cards: string[] = [] // titles of every approval the run raised
  const run = async (text: string, botId = id) => {
    await api('POST', '/api/sendPrompt', { agentId: botId, messageId: crypto.randomUUID(), text })
    const t0 = Date.now()
    for (;;) {
      for (const ap of await api('GET', '/api/approvals')) { cards.push(String(ap.title)); await api('POST', `/api/approvals/${ap.approvalId}/resolve`, { resolution: 'allow-once', actionHash: ap.actionHash }).catch(() => {}) }
      const st = (await api('GET', '/api/agents')).find((x: { id: string }) => x.id === botId).status
      if (st === 'idle' && Date.now() - t0 > 1500) break
      if (Date.now() - t0 > 90_000) throw new Error('the run did not finish')
      await new Promise((r) => setTimeout(r, 400))
    }
  }
  const outputs = async (botId = id): Promise<string[]> => ((await api('GET', `/api/agents/${botId}/transcript`)).entries as { body: { kind: string; name?: string; output?: string } }[]).filter((e) => e.body.kind === 'tool_call' && e.body.name === 'boathouse_browser').map((e) => e.body.output ?? '')
  const openBot = async () => { await page.locator(`.rail .rail-bot[data-id="${id}"]`).click(); await showChat(page); await page.locator('.cs-chat').waitFor() }
  return { api, id, cards, run, outputs, openBot }
}
async function ownerTab(page: Page, env: Env, path: string) {
  await page.keyboard.press(`${MOD}+t`)
  await gotoUrl(page, `${base()}${path}`)
  await expect.poll(() => guestOf(env, path), { timeout: 20_000 }).not.toBeNull()
  return (await guestOf(env, path))!
}

test('a Bot opens two tabs and switches; its tab context line reaches the turn with titles and hosts only', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(240_000)
  mkdirSync(SHOTS, { recursive: true })
  const { id, run, outputs, openBot, api } = await setup(page, env)
  script(env, {
    'bt-two': { match: 'bth open two tabs', steps: [step({ action: 'tab_new', url: `${base()}/one` }), step({ action: 'tab_new', url: `${base()}/two` }), step({ action: 'tabs_list' })] },
    'bt-switch': { match: 'bth switch back', steps: [step({ action: 'tabs_list' })] },
  })
  await page.reload(); await page.locator('.rail').waitFor()
  await openBot()
  await ownerTab(page, env, '/form') // the owner has a tab of their own open
  await openBot()
  await run('bth open two tabs')
  const outs = await outputs()
  const list = outs.at(-1)!
  const [t1, t2] = [...list.matchAll(/tabId (t\d+)/g)].map((m) => m[1]!)
  expect(list).toContain('Page /one'); expect(list).toContain('Page /two')
  expect(list).toMatch(/\* tabId t\d+: "Page \/two"/) // the newest tab is the active one
  // a narrow window is Chat only, whose chip counts every tab of this Bot (its two pages plus the owner's /form); the wide layout counts the Bot's pages
  await expect(page.getByTestId('pages-chip')).toContainText(vp.width < 1000 ? '3 tabs' : '2 pages', { timeout: 20_000 })
  // switch to the first tab and list again: it is the active one now
  script(env, { 'bt-sw': { match: 'bth switch back', steps: [step({ action: 'tab_switch', tabId: t1 }), step({ action: 'tabs_list' })] } })
  await run('bth switch back')
  expect((await outputs()).at(-1)).toMatch(new RegExp(`\\* tabId ${t1}: "Page /one"`))
  expect(t2).toBeTruthy()
  // the line the next turn carries: both lists, hosts only, no page content
  await run('bth look at the tabs')
  const req = JSON.stringify(await api('GET', `/api/agents/${id}/ctxpanel/request?full=1`))
  expect(req).toContain('Your tabs (* = active)')
  expect(req).toContain("Owner's open tabs")
  expect(req).toContain('Owner Form'); expect(req).toContain('127.0.0.1')
  expect(req).not.toMatch(/echo: |\/form/)
  await page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? 'large' : 'small'}-two-tabs-${theme}.png` })
})

test('owner to Bot: the Bot is asked once, then drives the owner\'s very tab (what they typed is still there); Take back ends it', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(300_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = (n: string) => page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? 'large' : 'small'}-${n}-${theme}.png` })
  const { run, cards, outputs, openBot } = await setup(page, env)
  await page.reload(); await page.locator('.rail').waitFor()
  await openBot()
  const g = await ownerTab(page, env, '/form')
  await inGuest(env, g, `(()=>{const n=document.querySelector('#note');n.value='typed by the owner';n.dispatchEvent(new Event('input',{bubbles:true}))})()`)
  script(env, {
    'bt-take': { match: 'bth take my tab', steps: [step({ action: 'take_owner_tab', tabId: `o${g}` }), step({ action: 'get_text' }), step({ action: 'tabs_list' })] },
    'bt-after': { match: 'bth read after take back', steps: [step({ action: 'get_text', tabId: `t${g}` })] },
  })
  const before0 = await env.app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((w) => w.getType() === 'webview').length)
  await run('bth take my tab')
  expect(cards.filter((c) => /Take over your 127\.0\.0\.1 tab/.test(c))).toHaveLength(1) // asked once, naming the site
  const outs = await outputs()
  const got = outs.slice(-3)
  expect(got[0]).toContain(`Took over the owner's tab t${g}`)
  expect(got[1]).toContain('echo: typed by the owner') // the same live page: its state is the owner's, not a fresh copy
  expect(got[2]).toContain(`tabId t${g} (the owner's tab, handed to you)`)
  expect(await env.app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((w) => w.getType() === 'webview').length)).toBe(before0) // no new tab: the same one
  expect(await inGuest<string>(env, g, 'document.querySelector("#note").value')).toBe('typed by the owner')
  await shot('bot-took-tab')
  // the run ended, so the tab is the owner's again (the grant lasts for the run). Hand it over by hand: the banner shows and Take back ends it.
  await expect(page.locator('.wtb-drive')).toHaveCount(0)
  await page.evaluate(([bot, guest]) => window.desktop.botweb!.handTab(bot as string, guest as number), [(await mkApi(env)('GET', '/api/agents')).find((b: { name: string }) => b.name === 'Bot 05').id, g] as const)
  const banner = page.locator('.wtb-drive')
  await expect(banner).toContainText('Bot 05 is driving')
  await expect(page.locator('.web-view').first()).not.toHaveAttribute('inert', '') // the owner can use the tab while the Bot drives (feat-browser-co-drive)
  await shot('driving-banner')
  await banner.getByRole('button', { name: 'Take back' }).click()
  await expect(banner).toHaveCount(0)
  await expect(page.locator('.web-view').first()).not.toHaveAttribute('inert', '')
  await run('bth read after take back')
  expect((await outputs()).at(-1)).toMatch(/No such tab|not handed to you|no open tab/)
  expect(await inGuest<string>(env, g, 'document.querySelector("#note").value')).toBe('typed by the owner')
})

test('owner to Bot through the hand-off sheet: the Bot reads the owner\'s own tab in its run', async ({ page, env }) => {
  test.setTimeout(300_000)
  const { run, outputs, openBot, id } = await setup(page, env)
  script(env, { 'bt-sheet': { match: 'bth finish the form', steps: [step({ action: 'get_text' })] } })
  await page.reload(); await page.locator('.rail').waitFor()
  await openBot()
  const g = await ownerTab(page, env, '/form')
  await inGuest(env, g, `(()=>{const n=document.querySelector('#note');n.value='sheet value';n.dispatchEvent(new Event('input',{bubbles:true}))})()`)
  await openBotChipMenu(page); await page.getByRole('menuitem', { name: /^Hand this tab to / }).click()
  const sheet = page.getByRole('dialog', { name: /^Hand this page to .*\?$/ })
  await sheet.getByLabel(/^What should .* do\?$/).fill('bth finish the form')
  await sheet.getByRole('checkbox', { name: /^Share my login for / }).uncheck()
  await sheet.getByRole('button', { name: 'Hand off' }).click()
  await expect(sheet).toHaveCount(0)
  const t0 = Date.now()
  while (Date.now() - t0 < 60_000 && !(await outputs()).some((o) => o.includes('echo: sheet value'))) { await new Promise((r) => setTimeout(r, 500)); for (const ap of await mkApi(env)('GET', '/api/approvals')) await mkApi(env)('POST', `/api/approvals/${ap.approvalId}/resolve`, { resolution: 'allow-once', actionHash: ap.actionHash }).catch(() => {}) }
  expect((await outputs()).some((o) => o.includes('echo: sheet value'))).toBe(true) // the Bot read the owner's live tab
  expect(id).toBeTruthy()
})

test('Bot to owner: giving its page back asks once, opens it as an owner tab and closes the Bot tab', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(300_000)
  mkdirSync(SHOTS, { recursive: true })
  const { run, cards, outputs, openBot } = await setup(page, env)
  script(env, { 'bt-give': { match: 'bth give it back', steps: [step({ action: 'tab_new', url: `${base()}/back` }), step({ action: 'give_tab' }), step({ action: 'tabs_list' })] } })
  await page.reload(); await page.locator('.rail').waitFor()
  await openBot()
  await run('bth give it back')
  expect(cards.filter((c) => /Open 127\.0\.0\.1 for you\?/.test(c))).toHaveLength(1)
  const outs = (await outputs()).slice(-3)
  expect(outs[1]).toMatch(/nothing was copied/)
  expect(outs[2]).toContain('No tabs open') // the Bot's own tab is gone
  await expect.poll(() => guestOf(env, '/back'), { timeout: 20_000 }).not.toBeNull() // an owner tab loaded it fresh
  await expect(page.locator('.bs-tab', { hasText: 'Page /back' })).toBeVisible({ timeout: 20_000 })
  await page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? 'large' : 'small'}-given-to-owner-${theme}.png` })
})
