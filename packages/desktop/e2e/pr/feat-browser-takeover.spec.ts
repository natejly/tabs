import { createServer, type Server } from 'node:http'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { expect, test } from '../fixtures'
import { shotPath } from '../shot'
import { showChat } from '../stage'

// A Bot waiting on the owner in its browser: one card with what it needs, Take over, I'm done and Skip, and the same three words in the card, the tab's bar and the strip.
// A 127.0.0.1 fixture page and a scripted model. No real site, no real bot check.
let srv: Server, port = 0
test.beforeAll(async () => {
  srv = createServer((_req, res) => {
    res.setHeader('content-type', 'text/html')
    res.end('<!doctype html><title>Ticket desk</title><body style="font:20px sans-serif;margin:32px"><h1>Ticket desk</h1><p>One step here is for a person.</p><button>I am a person</button>')
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })
let before = ''
test.beforeEach(async ({ env }) => { before = readFileSync(env.fakeScript, 'utf8') })
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

const step = (input: Record<string, unknown>) => ({ tool: 'boathouse_browser', input })
const load = { tool: 'tool_search', input: { query: 'boathouse_browser' } }

test('a waiting Bot: one card, Take over then I\'m done; Skip is final for the turn', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(240_000)
  const shot = (n: string) => shotPath('browser-takeover', `${vp.width > 1000 ? 'large' : 'small'}-${n}-${theme}.png`)
  mkdirSync(shotPath('browser-takeover'), { recursive: true })
  const call = async (m: string, p: string, body?: unknown): Promise<any> => {
    const r = await fetch(env.url + p, { method: m, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error(`${m} ${p} ${r.status} ${await r.text()}`)
    return r.json()
  }
  const id = ((await call('GET', '/api/agents')) as { id: string; name: string }[]).find((b) => b.name === 'Bot 05')!.id
  const url = `http://127.0.0.1:${port}/`
  writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before),
    'tk-done': { match: 'tk buy a ticket', steps: [load, step({ action: 'tab_new', url }), step({ action: 'handoff', reason: 'captcha' }), step({ action: 'get_text' })] },
    'tk-skip': { match: 'tk try again', steps: [load, step({ action: 'handoff', reason: 'captcha' }), step({ action: 'handoff', reason: 'captcha' })] },
  }))
  const approving = setInterval(() => { void call('GET', '/api/approvals').then((l: { approvalId: string; actionHash: string }[]) => l.forEach((ap) => call('POST', `/api/approvals/${ap.approvalId}/resolve`, { resolution: 'allow-once', actionHash: ap.actionHash }).catch(() => {}))).catch(() => {}) }, 400)
  const outputs = async (): Promise<string[]> => ((await call('GET', `/api/agents/${id}/transcript?limit=200`)).entries as { body: { kind: string; name?: string; output?: string } }[]).filter((e) => e.body.kind === 'tool_call' && e.body.name === 'boathouse_browser').map((e) => e.body.output ?? '')
  const idle = () => expect.poll(async () => (await call('GET', '/api/agents')).find((b: { id: string }) => b.id === id).status, { timeout: 60_000 }).toBe('idle')
  const start = (text: string) => call('POST', '/api/sendPrompt', { agentId: id, messageId: crypto.randomUUID(), text })

  await call('PUT', '/api/plugins/boathouse-browser/enabled', { enabled: true })
  const me = ((await call('GET', '/api/agents')) as { id: string; plugins?: string[] }[]).find((b) => b.id === id)!
  await call('PATCH', `/api/agents/${id}`, { plugins: [...new Set([...(me.plugins ?? []), 'boathouse-browser'])] })
  try {
    await page.reload(); await page.locator('.rail').waitFor()
    await page.locator(`.rail .rail-bot[data-id="${id}"]`).click(); await showChat(page)
    await start('tk buy a ticket')

    // Waiting: the card says what and where, and is the only waiting card.
    const card = page.locator('.pc[data-ask]')
    await expect(async () => { await showChat(page); await expect(card).toBeVisible({ timeout: 1000 }) }).toPass({ timeout: 45_000 })
    await expect(card).toHaveAttribute('data-state', 'needs')
    await expect(card.getByRole('status')).toHaveText('Needs you')
    await expect(card).toContainText('Answer the bot check on 127.0.0.1.')
    await expect(card.getByRole('button', { name: 'Take over' })).toBeEnabled()
    await expect(card.getByRole('button', { name: 'Skip' })).toBeVisible()
    await expect(card.getByRole('button', { name: "I'm done" })).toHaveCount(0)
    await expect(page.getByText('Needs you: Answer the bot check on 127.0.0.1')).toBeHidden()
    const tab = page.locator('.bs-tab[data-kind="botweb"]')
    await expect(tab).toHaveAttribute('data-needs', 'true')
    await expect(tab).not.toHaveAttribute('data-driving', 'true')
    await page.screenshot({ path: shot('1-waiting') })

    // Take over: the page is the owner's, in the same words on the tab's bar.
    await card.getByRole('button', { name: 'Take over' }).click()
    const bar = page.locator('.bt-ctl')
    await expect(bar).toContainText("You're driving")
    await expect(bar.getByRole('button', { name: "I'm done" })).toBeVisible()
    await expect(page.getByTestId('held-bar')).toContainText("Answer the bot check on 127.0.0.1, then press I'm done.")
    await page.screenshot({ path: shot('2-driving') })
    await showChat(page)
    await expect(card.getByRole('status')).toHaveText("You're driving")
    await page.screenshot({ path: shot('3-driving-card') })

    // I'm done, pressed twice: the Bot carries on at once and is told.
    await card.getByRole('button', { name: "I'm done" }).dblclick()
    await idle()
    let outs = await outputs()
    expect(outs.at(-2)).toContain("The owner handed the browser back. Their note: I'm done.")
    expect(outs.at(-1)).toContain('One step here is for a person.')
    await expect(page.locator('.pc[data-ask]')).toHaveCount(0)

    // Skip: the Bot is told, and the same ask in the same turn raises no second card.
    await start('tk try again')
    await expect(async () => { await showChat(page); await expect(card).toBeVisible({ timeout: 1000 }) }).toPass({ timeout: 45_000 })
    await card.getByRole('button', { name: 'Skip' }).click()
    await idle()
    outs = (await outputs()).slice(-2)
    for (const o of outs) expect(o).toContain('The owner skipped this')
    await expect(page.locator('.pc[data-ask]')).toHaveCount(0)
    await showChat(page)
    await page.screenshot({ path: shot('4-after-skip') })
  } finally {
    clearInterval(approving)
    await call('POST', '/api/interrupt', { agentId: id }).catch(() => {})
    await call('POST', `/api/boathouse-browser/${id}/stop`).catch(() => {})
  }
})
