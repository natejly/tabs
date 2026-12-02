import { expect, test } from '../fixtures'
import { createServer, type Server } from 'node:http'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { showChat } from '../stage'

// The live page card in the chat (browser-mode PR 1.1): one card per Bot page that follows the page in place, with the states Driving, Your turn, Needs you and Done,
// Open (fronts the tab in the panel) and Take over. Local fixture pages and a mocked model only; the thumbnail is the Bot's own webview.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/live-page-card'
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

test('live page card: one card follows the page, Driving, Open, Take over, Needs you, Done', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(300_000)
  mkdirSync(SHOTS, { recursive: true })
  const tag = vp.width > 1000 ? 'large' : 'small'
  const shot = (name: string) => page.screenshot({ path: `${SHOTS}/${tag}-${name}-${theme}.png` })
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const call = async (m: string, p: string, body?: unknown) => { const r = await fetch(env.url + p, { method: m, headers: auth, body: body === undefined ? undefined : JSON.stringify(body) }); if (!r.ok) throw new Error(`${m} ${p} ${r.status} ${await r.text()}`); return r.json() as Promise<any> }
  const id = (await call('GET', '/api/agents')).find((b: { name: string }) => b.name === 'Bot 12').id
  await call('PUT', '/api/plugins/boathouse-browser/enabled', { enabled: true })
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

  // The Bot opens a page and finishes: one card, folded to a line, Done.
  await start('pc open'); await settle()
  await expect(cards).toHaveCount(1, { timeout: 20_000 })
  await expect(cards).toHaveAttribute('data-state', 'done')
  await expect(cards).toContainText('Stay search')
  await expect(cards.locator('.pc-thumb')).toHaveCount(0) // collapsed to one line
  await expect(cards.getByRole('button', { name: 'Open' })).toBeVisible()
  await shot('done')
  const key = await cards.getAttribute('data-page')

  // The Bot navigates the same tab: the same card follows it, no second card.
  await start('pc nav'); await settle()
  await expect(cards).toHaveCount(1)
  await expect(cards).toHaveAttribute('data-page', key!)
  await expect(cards).toContainText('Lisbon hotels', { timeout: 15_000 })
  expect(await cards.locator('.pc-title').innerText()).not.toContain('Stay search')

  // Driving: the card opens up with the live thumbnail of the Bot's own page.
  await start('pc slow')
  await expect(cards).toHaveAttribute('data-state', 'driving', { timeout: 30_000 })
  await expect(cards).toContainText('Driving')
  const img = cards.locator('.pc-thumb img')
  await expect(img).toBeVisible({ timeout: 15_000 })
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth), { timeout: 15_000 }).toBeGreaterThan(0)
  expect(await img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeLessThanOrEqual(640)
  const box = (await cards.locator('.pc-thumb').boundingBox())!
  expect(box.width).toBeLessThanOrEqual(320.5)
  expect(Math.abs(box.width / box.height - 1.6)).toBeLessThan(0.05) // 16:10
  expect(await cards.evaluate((el) => getComputedStyle(el).borderRadius)).toBe('12px')
  await shot('driving')

  // Open: the panel was hidden; Open shows it with this page in front.
  expect(await stageOn()).toBe(false)
  await cards.getByRole('button', { name: 'Open' }).click()
  await expect.poll(stageOn).toBe(true)
  await expect(page.locator(`.bs-tab[data-tab-id="botweb:${key}"] .bs-body`)).toHaveAttribute('aria-selected', 'true')
  await shot('open-fronted')

  // Take over: the existing hold. The card says Your turn and offers Give back; the page takes the owner's input.
  await showChat(page)
  await cards.getByRole('button', { name: 'Take over' }).click()
  await expect(cards).toHaveAttribute('data-state', 'yours', { timeout: 15_000 })
  await expect(cards).toContainText('Your turn')
  await expect(page.locator('.bw-view').first()).not.toHaveAttribute('inert', '')
  await shot('your-turn')
  await showChat(page) // at 900 px the panel took the window
  await cards.getByRole('button', { name: 'Give back' }).click()
  await expect(cards).toHaveAttribute('data-state', 'driving', { timeout: 15_000 })
  await call('POST', '/api/interrupt', { agentId: id })
  await settle()
  await page.waitForTimeout(11_000) // the Bot waits out the 10 s hand-back grace before it may act again

  // Needs you: a click on a page that is not on the allowed list asks first.
  const ref = /\[(\w+)\] button "Add to cart"/.exec((await outputs()).at(-1) ?? (await outputs()).join('\n'))?.[1] ?? /\[(\w+)\] button "Add to cart"/.exec((await outputs()).join('\n'))?.[1]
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
