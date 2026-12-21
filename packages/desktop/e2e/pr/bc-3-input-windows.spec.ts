import { expect, test } from '../fixtures'
import { readFileSync, writeFileSync } from 'node:fs'

// BC-3: the Bot gets computer_window (list, focus, close, ...) and the computer tool's zoom. The scripted model lists windows and zooms; with no
// Docker screen in this test the tools answer in plain words, and the chat shows both calls and their results (nothing crashes, nothing asks).
let before = ''
test.beforeEach(async ({ env }) => { before = readFileSync(env.fakeScript, 'utf8') })
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

test('bot calls computer_window list and computer zoom; the chat shows both results', async ({ page, env }) => {
  test.setTimeout(180_000)
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const call = async (m: string, p: string, body?: unknown) => { const r = await fetch(env.url + p, { method: m, headers: auth, body: body === undefined ? undefined : JSON.stringify(body) }); if (!r.ok) throw new Error(`${m} ${p} ${r.status} ${await r.text()}`); return r.json() as Promise<any> }
  const bot = (await call('GET', '/api/agents')).find((b: { name: string }) => b.name === 'Bot 06')
  await call('PATCH', `/api/agents/${bot.id}`, { plugins: [...new Set([...(bot.plugins ?? []), 'computer'])] })
  const script = JSON.parse(readFileSync(env.fakeScript, 'utf8'))
  writeFileSync(env.fakeScript, JSON.stringify({
    ...script,
    'bc3-look': { match: 'bc3 look around', steps: [{ tool: 'computer_window', input: { action: 'list' } }, { tool: 'computer', input: { action: 'zoom', region: [10, 20, 300, 150], max_width: 400 } }], final: 'Looked at the windows and zoomed in.' },
  }))
  await page.locator(`.rail-bot[data-id="${bot.id}"]`).click()
  await call('POST', '/api/sendPrompt', { agentId: bot.id, messageId: 'bc3-1', text: 'bc3 look around' })
  const chat = page.locator('.chat:visible').first()
  await expect(chat.getByText('Looked at the windows and zoomed in.')).toBeVisible({ timeout: 60_000 })
  // Tool cards are folded away in the plain chat: read the two calls and their answers from the transcript.
  const calls = ((await call('GET', `/api/agents/${bot.id}/transcript`)).entries as { body: { kind: string; name?: string; output?: string } }[]).filter((e) => e.body.kind === 'tool_call' && (e.body.name === 'computer_window' || e.body.name === 'computer'))
  expect(calls.map((e) => e.body.name)).toEqual(['computer_window', 'computer'])
  // No Docker screen here: each tool answers in words (an error line), never a crash and never an approval card.
  for (const e of calls) expect(e.body.output ?? '').not.toBe('')
  expect(calls.every((e) => !/approval|waiting for approval/i.test(e.body.output ?? ''))).toBe(true)
})
