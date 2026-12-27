import { createServer, type Server } from 'node:http'
import { readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import type { Locator, Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { gotoUrl, openNewTab, showChat } from '../stage'
import { SHOWN_CHAT, shownChat } from '../shownChat'

// Compact cards in the chat. A Done card is as wide as its words and an open one 440px (or the column), on the left, and it stays that size from step to step; an Idle page has no card;
// a page the owner holds keeps its card wherever the Bot went; long names and a waiting request's three buttons stay inside it. It and the UI card take their inset from the same token. The card's other states: feat-live-page-card.spec.ts.
// Local pages and a scripted model only.
const CAP = 440 // pagecard.css
const LONG_TITLE = 'Compare every refundable family room near the old town, breakfast included, from 3 to 9 May'
const PAGE = (title: string, body = '') => `<!doctype html><title>${title}</title><body style="margin:0;min-height:100vh;background:#1f4fbf;color:#fff;font:700 40px sans-serif"><h1 style="margin:24px">${title}</h1>${body}`
let srv: Server, port = 0
test.beforeAll(async () => {
  srv = createServer((req, res) => {
    const p = (req.url ?? '/').split('?')[0]!
    res.setHeader('content-type', 'text/html')
    if (p === '/owner-signs-in') res.setHeader('set-cookie', 'sid=1; Path=/')
    res.end(p === '/two' ? PAGE('Lisbon hotels') : p === '/sign-in' ? PAGE(LONG_TITLE, '<label>Password <input type="password" aria-label="Password"></label>') : p === '/owner-signs-in' ? PAGE('Owner session') : PAGE('Stay search'))
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })
let before = ''
test.beforeEach(async ({ env }) => { before = readFileSync(env.fakeScript, 'utf8') })
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

const step = (input: Record<string, unknown>, holdMs?: number) => ({ tool: 'boathouse_browser', input, ...(holdMs ? { holdMs } : {}) })

async function setup(page: Page, env: { url: string; token: string; fakeScript: string }, pick: (names: string[]) => string, script: Record<string, unknown>) {
  const call = async (m: string, p: string, body?: unknown): Promise<any> => { const r = await fetch(env.url + p, { method: m, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); if (!r.ok) throw new Error(`${m} ${p} ${r.status} ${await r.text()}`); return r.json() }
  const bots = (await call('GET', '/api/agents')) as { id: string; name: string; plugins?: string[] }[]
  const bot = bots.find((b) => b.name === pick(bots.map((x) => x.name)))!
  await call('PUT', '/api/plugins/boathouse-browser/enabled', { enabled: true })
  const cur = await call('GET', '/api/settings')
  await call('PUT', '/api/settings', { ...cur, loop: { ...cur.loop, toolSearch: 'off' } }) // the scripted model calls its tools directly, not through tool_search
  await call('PATCH', `/api/agents/${bot.id}`, { plugins: [...new Set([...(bot.plugins ?? []), 'boathouse-browser', 'genui'])] })
  await call('POST', `/api/boathouse-browser/${bot.id}/stop`).catch(() => {})
  writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), ...script }))
  await page.reload(); await page.locator('.rail').waitFor()
  const open = async () => { await page.locator(`.rail [data-id="${bot.id}"]`).first().click(); await showChat(page); await shownChat(page).box.waitFor() }
  await open()
  const start = (text: string) => call('POST', '/api/sendPrompt', { agentId: bot.id, messageId: crypto.randomUUID(), text })
  /** Approves the ordinary cards a run raises (a page on an unlisted site) until `until` says stop. */
  const approve = async (until: () => Promise<boolean>) => {
    for (let i = 0; i < 200; i++) {
      for (const ap of await call('GET', '/api/approvals')) await call('POST', `/api/approvals/${ap.approvalId}/resolve`, { resolution: 'allow-once', actionHash: ap.actionHash }).catch(() => {})
      if (i > 2 && await until()) return
      await new Promise((r) => setTimeout(r, 300))
    }
    throw new Error('the run did not get there')
  }
  const idle = () => approve(async () => (await call('GET', '/api/agents')).find((b: { id: string }) => b.id === bot.id).status === 'idle')
  return { call, bot, open, start, approve, idle }
}
const stageOn = async (page: Page) => (await page.locator('.chat-stage').getAttribute('data-stage')) === 'on'
/** The chat alone, so the column is as wide as the window allows. */
const hidePanel = async (page: Page) => { if (await stageOn(page)) { await page.keyboard.press('ControlOrMeta+u'); await expect.poll(() => stageOn(page)).toBe(false); await page.waitForTimeout(500) /* the panel slides out */ } await showChat(page) }

/** The card's shape: capped, on the left of its column, and nothing in it past its own edge. Open in a column with the room, it is at the cap with its text beside the picture. */
async function compact(page: Page, card: Locator) {
  const c = (await card.boundingBox())!, k = (await page.locator(`${SHOWN_CHAT} .transcript-col`).boundingBox())!
  expect(c.width).toBeLessThanOrEqual(CAP + 0.5)
  expect(Math.abs(c.x - k.x)).toBeLessThan(1)
  expect(c.x + c.width).toBeLessThanOrEqual(k.x + k.width + 0.5)
  expect(await card.evaluate((el) => { const r = el.getBoundingClientRect().right; return [...el.querySelectorAll('header > *, .pc-body > *, .pc-line, .pc-hint, button')].filter((x) => x.getBoundingClientRect().right > r + 0.5).map((x) => x.className) }), 'nothing spills out of the card').toEqual([])
  if (k.width >= CAP && (await card.locator('.pc-body').count())) {
    expect(c.width, 'an open card is as wide as it may be').toBeGreaterThan(CAP - 1)
    const pic = (await card.locator('.pc-thumb').boundingBox())!, side = (await card.locator('.pc-side').boundingBox())!
    expect(side.x, 'the text is beside the picture').toBeGreaterThanOrEqual(pic.x + pic.width)
    expect(Math.abs(side.y - pic.y)).toBeLessThan(1)
  }
  return { card: c, column: k }
}

test('an Idle page has no card, and a page you hold keeps its card when the Bot moves to another', async ({ page, env }, info) => {
  test.setTimeout(240_000)
  const url = `http://127.0.0.1:${port}`
  const { call, bot, start, idle, approve } = await setup(page, env, () => 'Bot 11', {
    'cc-one': { match: 'cc one', steps: [step({ action: 'tab_new', url: `${url}/` }), step({ action: 'read_page' })] },
    'cc-two': { match: 'cc two', steps: [step({ action: 'tab_new', url: `${url}/two` }), step({ action: 'read_page' }), step({ action: 'read_page' }, 60_000)] },
  })
  const cards = page.getByTestId('page-card'), col = page.locator(`${SHOWN_CHAT} .transcript-col`)

  // Done: one short line, only as wide as its words.
  await start('cc one'); await idle(); await hidePanel(page)
  await expect(cards).toHaveCount(1, { timeout: 20_000 })
  await expect(cards).toHaveAttribute('data-state', 'done')
  const done = await compact(page, cards)
  expect(done.card.height).toBeLessThanOrEqual(34.5) // the 32px head and its two hairlines
  expect(done.card.width).toBeLessThan(done.column.width - 100)
  await page.screenshot({ path: info.outputPath('done.png') })

  // Keep tab clears Done: the page is Idle, its card goes and leaves nothing behind; the tab stays.
  const key = await cards.getAttribute('data-page'), kids = await col.evaluate((el) => el.children.length)
  await cards.getByRole('button', { name: 'Open' }).click()
  await page.getByRole('button', { name: 'Keep tab' }).click()
  await expect(page.locator(`.bs-tab[data-tab-id="botweb:${key}"]`)).toHaveCount(1)
  await showChat(page)
  await expect(cards).toHaveCount(0)
  expect(await col.evaluate((el) => el.children.length)).toBe(kids - 1)
  await page.screenshot({ path: info.outputPath('idle.png') })

  // The owner holds that page (what Take over sends), then the Bot opens another one and works there: the held page still says so, and offers Give back.
  expect((await call('POST', `/api/boathouse-browser/${bot.id}/control`, { on: true })).held).toBe(true)
  await expect(cards).toHaveAttribute('data-state', 'yours')
  await start('cc two')
  const held = page.locator(`[data-testid="page-card"][data-page="${key}"]`), other = page.locator(`[data-testid="page-card"]:not([data-page="${key}"])`)
  await approve(async () => { await showChat(page); return (await other.count()) === 1 && (await other.getAttribute('data-state')) === 'driving' && !!(await other.textContent())?.includes('Lisbon') })
  await expect(held).toHaveAttribute('data-state', 'yours')
  await expect(held).toContainText("You're driving")
  await expect(held).toContainText('Bot 11 leaves this page alone until you give it back.') // it is busy elsewhere, not waiting
  await hidePanel(page)
  await compact(page, held); await compact(page, other)
  // One Bot's cards sit 8px apart.
  const [a, b] = [(await cards.first().boundingBox())!, (await cards.last().boundingBox())!]
  expect(Math.abs(b.y - (a.y + a.height) - 8)).toBeLessThan(1)
  await expect(held.locator('.pc-thumb img')).toBeVisible({ timeout: 15_000 })
  await page.screenshot({ path: info.outputPath('held-and-driving.png') })
  await other.locator('.pc-state').hover(); await page.waitForTimeout(700) // past a tooltip's delay
  await expect(page.getByRole('tooltip'), 'a state shown in full needs no tooltip').toHaveCount(0)
  await held.getByRole('button', { name: 'Give back' }).click()
  await expect(held).toHaveCount(0) // back to Idle: the Bot works on the other page
  await call('POST', '/api/interrupt', { agentId: bot.id }); await idle()
  await call('POST', `/api/boathouse-browser/${bot.id}/stop`).catch(() => {})
})

test('an open card keeps its size and its layout from step to step', async ({ page, env }) => {
  test.setTimeout(240_000)
  const { call, bot, start, idle } = await setup(page, env, () => 'Bot 13', {
    'cc-open': { match: 'cc open', steps: [step({ action: 'tab_new', url: `http://127.0.0.1:${port}/` }), step({ action: 'read_page' })] },
    'cc-steps': { match: 'cc steps', steps: [step({ action: 'read_page' }), step({ action: 'wait_for', text: 'words the page never shows', amount: 2 }), step({ action: 'scroll' }), step({ action: 'read_page' }, 2000)] },
  })
  await start('cc open'); await idle(); await hidePanel(page)
  await expect(page.getByTestId('page-card')).toHaveCount(1, { timeout: 20_000 })
  // Every frame of an ordinary run: what the card says, and its shape.
  await page.evaluate((col) => {
    const seen: Record<string, string> = {}
    ;(window as any).__pcSeen = seen
    const look = () => {
      const body = document.querySelector<HTMLElement>(`${col} [data-testid="page-card"] .pc-body`)
      if (body) {
        const card = body.parentElement!, pic = body.querySelector<HTMLElement>('.pc-thumb')!, side = body.querySelector<HTMLElement>('.pc-side')!
        seen[`${body.querySelector('.pc-line')!.textContent} | ${card.offsetWidth}x${card.offsetHeight} ${side.offsetTop === pic.offsetTop ? 'beside' : 'under'}`] ??= card.dataset.state!
      }
      requestAnimationFrame(look)
    }
    look()
  }, `${SHOWN_CHAT} .transcript-col`)
  await start('cc steps'); await idle()
  const seen = Object.keys(await page.evaluate(() => (window as any).__pcSeen as Record<string, string>))
  const lines = seen.map((s) => s.split(' | ')[0]!), shapes = new Set(seen.map((s) => s.split(' | ')[1]!))
  expect(lines).toEqual(expect.arrayContaining(['Waiting for the page', 'Bot 13 is working on this page'])) // a short line and a long one
  expect([...shapes], seen.join('\n')).toEqual([expect.stringMatching(/^440x\d+ beside$/)])
  await call('POST', `/api/boathouse-browser/${bot.id}/stop`).catch(() => {})
})

test('the card stays while the Bot stops for an approval', async ({ page, env }) => {
  test.setTimeout(240_000)
  const { call, bot, start, approve, idle } = await setup(page, env, () => 'Bot 12', {
    'cc-ask': { match: 'cc ask', steps: [step({ action: 'tab_new', url: `http://127.0.0.1:${port}/` }), step({ action: 'read_page' }, 6000), step({ action: 'navigate', url: `http://localhost:${port}/two` }), step({ action: 'read_page' })] }, // localhost: a site not allowed yet
  })
  const card = page.getByTestId('page-card')
  await page.route('**/api/approvals', async (r) => { await new Promise((ok) => setTimeout(ok, 400)); await r.continue() }) // a server further away: the Bot's status is here before its approval
  await start('cc ask'); await hidePanel(page)
  await approve(async () => { await showChat(page); return (await card.count()) === 1 && (await card.getAttribute('data-state')) === 'driving' })
  await page.evaluate((col) => {
    const w = window as any
    w.__pcGone = 0
    const look = () => { if (!document.querySelector(`${col} [data-testid="page-card"]`)) w.__pcGone++; requestAnimationFrame(look) }
    look()
  }, `${SHOWN_CHAT} .transcript-col`)
  await expect(card).toHaveAttribute('data-state', 'needs', { timeout: 30_000 })
  await page.waitForTimeout(800) // the list has loaded too
  await expect(card).toHaveAttribute('data-state', 'needs')
  expect(await page.evaluate(() => (window as any).__pcGone as number), 'frames without the card').toBe(0)
  await idle()
  await call('POST', `/api/boathouse-browser/${bot.id}/stop`).catch(() => {})
})

test('a waiting sign-in with a long Bot name, title and site stays inside the card, at 440px and in a narrow chat', async ({ page, env }, info) => {
  test.setTimeout(240_000)
  const url = `http://127.0.0.1:${port}`
  const { call, bot, open, start, approve, idle } = await setup(page, env, (names) => names.reduce((x, y) => (y.length > x.length ? y : x)), {
    'cc-login': { match: 'cc login', steps: [step({ action: 'navigate', url: `${url}/sign-in` }), step({ action: 'wait_for', url: `${url}/sign-in`, text: 'Password' }), step({ action: 'read_page' }, 6000), step({ action: 'handoff', reason: 'login' }), step({ action: 'get_text' })] },
  })
  expect(bot.name.length).toBeGreaterThan(60)
  // The owner is signed in to the site in their own tab, so the request offers that login too: three buttons.
  await openNewTab(page); await gotoUrl(page, `${url}/owner-signs-in`)
  await expect.poll(() => env.app.evaluate(({ webContents }) => webContents.getAllWebContents().some((w) => w.getURL().includes('/owner-signs-in') && !w.isLoading())), { timeout: 20_000 }).toBe(true)
  await open()
  const card = page.getByTestId('page-card')

  // Driving: the long name is in the state line. The title, the site and the state are all still there, and it is the name that is cut, not the word after it.
  await start('cc login')
  await approve(async () => { await showChat(page); return (await card.count()) === 1 && (await card.getAttribute('data-state')) === 'driving' && !!(await card.textContent())?.includes('Compare every') })
  await compact(page, card)
  for (const part of ['.pc-title', '.pc-state']) expect((await card.locator(part).boundingBox())!.width, part).toBeGreaterThanOrEqual(40)
  expect(await card.locator('.pc-site').evaluate((el) => el.scrollWidth <= el.clientWidth), 'the site is whole: the title and the name give way before it').toBe(true)
  /** The word is on screen in full: no box around it cuts it off. */
  const whole = (word: string) => card.locator('.pc-state').evaluate((el, w) => {
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const at = n.nodeValue!.indexOf(w)
      if (at < 0) continue
      const range = document.createRange(); range.setStart(n, at); range.setEnd(n, at + w.length)
      return range.getBoundingClientRect().right <= n.parentElement!.getBoundingClientRect().right + 0.5
    }
    return false
  }, word)
  await expect(card.locator('.pc-state')).toHaveText(`${bot.name} is driving`)
  expect(await whole('is driving'), 'the state is readable').toBe(true)
  await card.locator('.pc-state').hover()
  await expect(page.getByRole('tooltip')).toHaveText(bot.name) // the part that is cut
  await page.mouse.move(0, 0)
  await page.screenshot({ path: info.outputPath('long-name-driving.png') })

  // Needs you: Take over, the login and Skip are in one row under the picture.
  const use = card.getByRole('button', { name: /^Use my .* login$/ }), skip = card.getByRole('button', { name: 'Skip' }), take = card.getByRole('button', { name: 'Take over' })
  await approve(async () => { await showChat(page); return (await skip.count()) === 1 })
  await hidePanel(page)
  await expect(card).toHaveAttribute('data-state', 'needs')
  await expect(use).toBeVisible()
  await expect(card.getByText('never your password', { exact: false })).toBeVisible()
  await expect(page.locator(`${SHOWN_CHAT} .wg.active[data-card-id^="boathouse-browser-handoff"]`)).toBeHidden() // one waiting card, not two
  const wide = await compact(page, card)
  expect(wide.card.width).toBeGreaterThan(CAP - 1)
  const row = await Promise.all([take, use, skip].map(async (b) => (await b.boundingBox())!))
  expect(new Set(row.map((b) => Math.round(b.y))).size, 'the three buttons share a row').toBe(1)
  expect(row[0]!.y).toBeGreaterThanOrEqual(await card.locator('.pc-thumb').evaluate((el) => el.getBoundingClientRect().bottom))
  await expect(card.locator('.pc-thumb img')).toBeVisible({ timeout: 15_000 })
  await page.screenshot({ path: info.outputPath('needs-you.png') })
  await card.screenshot({ path: info.outputPath('needs-you-card.png') })

  // A site as long as they come, then a 260px chat: the button is cut inside its own edge and Skip is still there to press. (Only the shown words change; the request does not.)
  await use.locator('.ui-btn-label').evaluate((el) => { el.firstChild!.nodeValue = 'Use my accounts-and-identity.a-really-long-company-name-for-a-site.example login' })
  await compact(page, card)
  await card.screenshot({ path: info.outputPath('long-site-card.png') })
  const col = page.locator(`${SHOWN_CHAT} .transcript-col`)
  await col.evaluate((el: HTMLElement) => { el.style.width = '260px' })
  expect((await compact(page, card)).card.width).toBeLessThanOrEqual(260.5)
  for (const b of [take, skip]) await expect(b).toBeInViewport()
  await card.screenshot({ path: info.outputPath('narrow-card.png') })
  await col.evaluate((el: HTMLElement) => { el.style.width = '' })

  // Taken over, the same request asks for I'm done.
  await take.click(); await showChat(page)
  await expect(card).toHaveAttribute('data-state', 'yours')
  await compact(page, card)
  await page.screenshot({ path: info.outputPath('taken.png') })
  await skip.click(); await idle()
  await call('POST', `/api/boathouse-browser/${bot.id}/stop`).catch(() => {})
})

test('a UI card has the same thin frame as the page card', async ({ page, env }, info) => {
  const { start } = await setup(page, env, () => 'Bot 10', {
    'cc-ui': { match: 'cc draw', tool: 'ui_render', input: { title: 'Trip', spec: 'root = Card("Plan your trip", [Progress(2, 5, "Steps done"), Button("Book", @ToAssistant("Book"))])', data: {} } },
  })
  await start('cc draw')
  const card = page.locator(`${SHOWN_CHAT} .transcript .gu-card-chat:not([aria-busy])`)
  await expect(card.locator('.gu-card')).toBeVisible({ timeout: 30_000 })
  await showChat(page)
  const look = (l: Locator) => l.evaluate((el) => { const s = getComputedStyle(el); return { pad: s.padding, radius: s.borderRadius } })
  expect(await look(card)).toEqual({ pad: '8px', radius: '16px' })
  expect(await look(card.locator('.gu-card'))).toEqual({ pad: '8px 12px', radius: '8px' }) // one thin inset, and corners that follow the frame's
  await page.screenshot({ path: info.outputPath('ui-card.png') })
})
