import { expect, test } from '../fixtures'
import { createServer, type Server } from 'node:http'
import { readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { showChat } from '../stage'
import { SHOWN_CHAT } from '../shownChat'

// The live page card in the chat (browser-mode PR 1.1): one card per Bot page that follows the page in place, with the states Driving, You're driving, Needs you and Done,
// Open (fronts the tab in the panel) and Take over. Local fixture pages and a mocked model only; the thumbnail is the Bot's own webview.
// The card is compact (one line as wide as its words, or 440px when open, never the width of the chat column), and an Idle page has no card at all.
const CARD_MAX = 440 // pagecard.css
const PAGE = (c: string, t: string) => `<!doctype html><title>${t}</title><body style="margin:0;min-height:100vh;background:${c};color:#fff;font:700 56px sans-serif"><h1 style="margin:24px">${t}</h1><button style="margin:24px;padding:12px 24px;font-size:28px">Add to cart</button>`
let srv: Server, port = 0
test.beforeAll(async () => {
  srv = createServer((req, res) => {
    res.setHeader('content-type', 'text/html')
    res.end((req.url ?? '/').startsWith('/two') ? PAGE('#1f4fbf', 'Lisbon hotels') : PAGE('#8a3b1f', 'Stay search'))
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })
let before = ''
test.beforeEach(async ({ env }) => { before = readFileSync(env.fakeScript, 'utf8') })
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

const step = (input: Record<string, unknown>, holdMs?: number) => ({ tool: 'boathouse_browser', input, ...(holdMs ? { holdMs } : {}) })

test('live page card: one compact card follows the page, Driving, Open, Take over, Needs you, Done; no card while Idle', async ({ page, env, theme, size: vp }, info) => {
  test.setTimeout(300_000)
  const tag = vp.width > 1000 ? 'large' : 'small'
  const shot = (name: string) => page.screenshot({ path: info.outputPath(`${name}.png`) }) // the run's own folder: packages/desktop/test-results/
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const call = async (m: string, p: string, body?: unknown) => { const r = await fetch(env.url + p, { method: m, headers: auth, body: body === undefined ? undefined : JSON.stringify(body) }); if (!r.ok) throw new Error(`${m} ${p} ${r.status} ${await r.text()}`); return r.json() as Promise<any> }
  const id = (await call('GET', '/api/agents')).find((b: { name: string }) => b.name === 'Bot 12').id
  await call('PUT', '/api/plugins/boathouse-browser/enabled', { enabled: true })
  const cur = await call('GET', '/api/settings')
  await call('PUT', '/api/settings', { ...cur, loop: { ...cur.loop, toolSearch: 'off' } }) // the scripted model calls the tool directly, not through tool_search
  const a = (await call('GET', '/api/agents')).find((b: { id: string }) => b.id === id)
  await call('PATCH', `/api/agents/${id}`, { plugins: [...new Set([...(a.plugins ?? []), 'boathouse-browser'])] })
  await call('POST', `/api/boathouse-browser/${id}/stop`).catch(() => {})
  const one = `http://127.0.0.1:${port}/`, two = `http://127.0.0.1:${port}/two`
  const put = (extra: Record<string, unknown>) => writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), ...extra }))
  put({
    'pc-open': { match: 'pc open', steps: [step({ action: 'tab_new', url: one }), step({ action: 'read_page' })] },
    'pc-nav': { match: 'pc nav', steps: [step({ action: 'navigate', url: two }), step({ action: 'read_page' })] },
    'pc-slow': { match: 'pc slow', steps: [step({ action: 'read_page' }), step({ action: 'read_page' }, 40_000)] },
  })
  await page.reload(); await page.locator('.rail').waitFor()
  const status = async () => (await call('GET', '/api/agents')).find((b: { id: string }) => b.id === id).status as string
  const approveAll = async () => { for (const ap of await call('GET', '/api/approvals')) await call('POST', `/api/approvals/${ap.approvalId}/resolve`, { resolution: 'allow-once', actionHash: ap.actionHash }).catch(() => {}) }
  const settle = async () => { for (let i = 0; i < 150; i++) { await approveAll(); if ((await status()) === 'idle' && i > 3) return; await new Promise((r) => setTimeout(r, 400)) } throw new Error('the run did not finish') }
  const start = (text: string) => call('POST', '/api/sendPrompt', { agentId: id, messageId: crypto.randomUUID(), text })
  const outputs = async (): Promise<string[]> => ((await call('GET', `/api/agents/${id}/transcript`)).entries as { body: { kind: string; name?: string; output?: string } }[]).filter((e) => e.body.kind === 'tool_call' && e.body.name === 'boathouse_browser').map((e) => e.body.output ?? '')
  const stageOn = async () => (await page.locator('.chat-stage').getAttribute('data-stage')) === 'on'

  await page.locator(`.rail [data-id="${id}"]`).first().click()
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
  if (await stageOn()) await page.keyboard.press('ControlOrMeta+u')
  const cards = page.getByTestId('page-card')
  const col = page.locator(`${SHOWN_CHAT} .transcript-col`)
  // Capped, on the Bot's (left) side, and inside the column however narrow the chat is.
  const compact = async () => {
    const c = (await cards.boundingBox())!, k = (await col.boundingBox())!
    expect(c.width).toBeLessThanOrEqual(CARD_MAX + 0.5)
    expect(Math.abs(c.x - k.x)).toBeLessThan(1)
    expect(c.x + c.width).toBeLessThanOrEqual(k.x + k.width + 0.5)
    if (k.width > 700) expect(c.width).toBeLessThan(k.width * 0.7) // a wide chat: the card does not span it
    return { card: c.width, col: k.width }
  }

  // The Bot opens a page and finishes: one card, folded to a line, Done.
  await start('pc open'); await settle()
  await expect(cards).toHaveCount(1, { timeout: 20_000 })
  await expect(cards).toHaveAttribute('data-state', 'done')
  await expect(cards).toContainText('Stay search')
  await expect(cards.locator('.pc-thumb')).toHaveCount(0) // collapsed to one line
  await expect(cards.getByRole('button', { name: 'Open' })).toBeVisible()
  await shot('done')
  const key = await cards.getAttribute('data-page')
  console.log(`[${tag}-${theme}] done card ${JSON.stringify(await compact())}`)
  expect(await cards.locator('.pc-title').evaluate((el) => getComputedStyle(el).textOverflow)).toBe('ellipsis')

  // Idle: Keep tab clears Done, so the page is Idle. Its card is gone with nothing left in its place; the tab and its page stay.
  const kids = () => col.evaluate((el) => el.children.length)
  const withCard = await kids()
  await cards.getByRole('button', { name: 'Open' }).click()
  await expect.poll(stageOn).toBe(true)
  const tabEl = page.locator(`.bs-tab[data-tab-id="botweb:${key}"]`)
  await page.getByRole('button', { name: 'Keep tab' }).click()
  await expect(page.getByRole('button', { name: 'Keep tab' })).toHaveCount(0)
  await expect(tabEl).toHaveCount(1) // hiding the card is display only (checked here: a narrow window unmounts the strip with the panel; Open fronts this same tab again below)
  await showChat(page)
  await expect(cards).toHaveCount(0)
  await expect(page.locator('.pc, .pc-list')).toHaveCount(0) // no hidden card, no empty wrapper
  expect(await kids()).toBe(withCard - 1) // the column lost exactly the card: nothing holds a gap open
  await shot('idle-hidden')
  if (await stageOn()) await page.keyboard.press('ControlOrMeta+u')
  await showChat(page)

  // The Bot navigates the same tab: the page is active again, so its card is back; the same card follows it, no second card.
  await start('pc nav'); await settle()
  await expect(cards).toHaveCount(1, { timeout: 20_000 })
  await expect(cards).toHaveAttribute('data-state', 'done')
  await expect(cards).toHaveAttribute('data-page', key!)
  await expect(cards).toContainText('Lisbon hotels', { timeout: 15_000 })
  expect(await cards.locator('.pc-title').innerText()).not.toContain('Stay search')

  // Driving: the card opens up with the live thumbnail of the Bot's own page.
  await start('pc slow')
  await expect(cards).toHaveAttribute('data-state', 'driving', { timeout: 30_000 })
  await expect(cards).toContainText('Bot 12 is driving')
  const img = cards.locator('.pc-thumb img')
  await expect(img).toBeVisible({ timeout: 15_000 })
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth), { timeout: 15_000 }).toBeGreaterThan(0)
  expect(await img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeLessThanOrEqual(480)
  const box = (await cards.locator('.pc-thumb').boundingBox())!
  expect(box.width).toBeLessThanOrEqual(240.5)
  expect(Math.abs(box.width / box.height - 1.6)).toBeLessThan(0.05) // 16:10
  expect(await cards.evaluate((el) => getComputedStyle(el).borderRadius)).toBe('10px') // --radius-md, the card radius
  const driving = await compact()
  console.log(`[${tag}-${theme}] driving card ${JSON.stringify(driving)}`)
  if (driving.col >= CARD_MAX) { // room for it: at the cap, the text beside the picture, whatever the step line says
    expect(driving.card).toBeGreaterThan(CARD_MAX - 1)
    expect((await cards.locator('.pc-side').boundingBox())!.x).toBeGreaterThanOrEqual(box.x + box.width)
  }
  for (const b of await cards.getByRole('button').all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(24) // the 24pt control height: still a usable target
  await shot('driving')
  // A narrow chat or side panel: the card shrinks with the column (the text and buttons wrap under the thumbnail) and nothing spills out of it.
  await col.evaluate((el: HTMLElement) => { el.style.width = '260px' })
  expect((await compact()).card).toBeLessThanOrEqual(260.5)
  expect(await cards.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  expect(await cards.locator('.pc-title').evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true) // the title is what gives way, with an ellipsis
  await expect(cards.getByRole('button', { name: 'Take over' })).toBeVisible()
  await shot('driving-narrow')
  await col.evaluate((el: HTMLElement) => { el.style.width = '' })

  // Open: the panel was hidden; Open shows it with this page in front.
  expect(await stageOn()).toBe(false)
  await cards.getByRole('button', { name: 'Open' }).click()
  await expect.poll(stageOn).toBe(true)
  await expect(page.locator(`.bs-tab[data-tab-id="botweb:${key}"] .bs-body`)).toHaveAttribute('aria-selected', 'true')
  await shot('open-fronted')

  // Take over: the existing hold. The card says You're driving and offers Give back; the page takes the owner's input.
  await showChat(page)
  await cards.getByRole('button', { name: 'Take over' }).click()
  await expect(cards).toHaveAttribute('data-state', 'yours', { timeout: 15_000 })
  await expect(cards).toContainText("You're driving")
  await expect(page.locator('.bw-view').first()).not.toHaveAttribute('inert', '')
  await shot('your-turn')
  await showChat(page) // at 900 px the panel took the window
  await cards.getByRole('button', { name: 'Give back' }).click()
  await expect(cards).toHaveAttribute('data-state', 'driving', { timeout: 15_000 })
  await call('POST', '/api/interrupt', { agentId: id })
  await settle()
  await page.waitForTimeout(11_000) // the Bot waits out the 10 s hand-back grace before it may act again

  // Needs you: a click on a page that is not on the allowed list asks first.
  const ref = (await outputs()).map((o) => /\[(\w+)\] button "Add to cart"/.exec(o)?.[1]).filter(Boolean).at(-1) // the newest read of the page: an older one names the first page's button
  expect(ref).toBeTruthy()
  put({ 'pc-ask': { match: 'pc ask', steps: [step({ action: 'read_page' }), step({ action: 'click', ref, snapshotId: '$snapshotId' })] } })
  await start('pc ask')
  await showChat(page)
  await expect(cards).toHaveAttribute('data-state', 'needs', { timeout: 40_000 })
  await expect(cards).toContainText('Needs you')
  await shot('needs-you')
  await settle() // approves it
  await expect(cards).toHaveAttribute('data-state', 'done', { timeout: 20_000 })
  await expect(cards.locator('.pc-thumb')).toHaveCount(0)
  await shot('done-after')
  await call('POST', `/api/boathouse-browser/${id}/stop`).catch(() => {})
})
