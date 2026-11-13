import { mkdirSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, stubApi, test } from '../fixtures'

const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/crew-floor'
mkdirSync(SHOTS, { recursive: true })

type Env = { url: string; token: string }
const call = async (env: Env, method: string, path: string, body?: unknown): Promise<any> => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json()
}
const turnOnDevMode = async (page: Page) => {
  await page.keyboard.press('ControlOrMeta+Shift+t') // crews are Dev mode only; the fixture resets it per test
  await expect(page.getByText('Dev mode on')).toBeVisible()
}
const openCrew = async (page: Page) => {
  await page.locator('.rail-folder').first().click()
  await expect(page.getByRole('region', { name: /^Crew/ })).toBeVisible()
}
async function crewOf(env: Env) {
  const { crews } = await call(env, 'GET', '/api/crews')
  const crew = crews.find((c: { name: string }) => c.name === 'Crew')
  const agents = await call(env, 'GET', '/api/agents')
  return { crew, members: crew.memberIds.map((id: string) => agents.find((a: { id: string }) => a.id === id)) as { id: string; name: string }[] }
}

test('floor manager UI: style, chips, lead, participation, Test the floor and a real reply, with no crash', async ({ page, env }) => {
  const { crew, members } = await crewOf(env)
  expect(crew.leadId).toBe(crew.memberIds[0]) // migration default: first member leads
  expect(crew.style).toBe('one-voice')
  await turnOnDevMode(page)
  await openCrew(page)

  // header: style select, members strip with the lead star
  const style = page.getByLabel('Speaking style').first()
  await expect(style).toBeVisible()
  await expect(page.locator('.floor-mate').first()).toBeVisible()
  await style.selectOption('discuss')
  await expect.poll(async () => (await call(env, 'GET', '/api/crews')).crews.find((c: { id: string }) => c.id === crew.id).style).toBe('discuss')
  await style.selectOption('one-voice')

  // arm Ask everyone, send, the fake provider answers with the lead's mock reply and the chip resets
  const everyone = page.getByRole('button', { name: /^Ask everyone/ })
  await everyone.click()
  await expect(everyone).toHaveAttribute('aria-pressed', 'true')
  const box = page.locator('.composer textarea')
  await box.fill('hello crew, quick status?')
  await box.press('Enter')
  await expect(page.locator('.sender-run .sender-name').first()).toBeVisible({ timeout: 30_000 })
  await expect(everyone).toHaveAttribute('aria-pressed', 'false', { timeout: 15_000 })

  // settings: lead select and participation persist; muted member dims in the strip
  await page.getByRole('button', { name: 'Crew settings' }).click()
  const lead = page.getByLabel('Lead Bot', { exact: true })
  await lead.selectOption(members[1]!.id)
  await expect.poll(async () => (await call(env, 'GET', '/api/crews')).crews.find((c: { id: string }) => c.id === crew.id).leadId).toBe(members[1]!.id)
  await page.getByRole('switch', { name: `${members[2]!.name} takes part` }).click()
  await expect.poll(async () => (await call(env, 'GET', '/api/crews')).crews.find((c: { id: string }) => c.id === crew.id).participation[members[2]!.id]).toBe('muted')

  // Test the floor: one call, nothing posted (the fake provider cannot rank, so the lead would answer)
  const before = (await call(env, 'GET', `/api/agents/${crew.id}/transcript`)).entries.length
  await page.getByLabel('Sample message', { exact: true }).fill('what is the cheapest flight?')
  await page.getByRole('button', { name: 'Test the floor' }).click()
  await expect(page.locator('.floor-plan')).toContainText(/Lead answers|No one is taking part|One voice/, { timeout: 15_000 })
  expect((await call(env, 'GET', `/api/agents/${crew.id}/transcript`)).entries.length).toBe(before)
  await call(env, 'PATCH', `/api/crews/${crew.id}`, { leadId: members[0]!.id, participation: {} }) // leave the seeded crew as found
})

test('floor manager screenshots: next-up line, overlays, reactions, clarify card, chips, Test the floor', async ({ page, env, theme }) => {
  const { crew, members } = await crewOf(env)
  const [m0, m1, m2, m3] = members as [{ id: string; name: string }, { id: string; name: string }, { id: string; name: string }, { id: string; name: string }]
  const now = Date.now()
  let seq = 0
  const e = (body: object, author?: string) => ({ seq: ++seq, updatedSeq: seq, entryId: `fx${seq}`, agentId: crew.id, sessionId: crew.threadSessionId, ...(author ? { authorAgentId: author } : {}), createdAt: now - (30 - seq) * 60_000, body })
  const entries = [
    e({ kind: 'user_message', text: 'We are doing a long weekend in Lisbon, Nov 21 to 24. Flights under $600, and check I am free.', initiator: 'user' }),
    e({ kind: 'assistant_text', text: 'Two nonstop options fit. TAP at $548 leaves at 9:40 PM, and the Delta codeshare is $587 but lands earlier.', streaming: false, focus: 'finding flights' }, m1.id),
    e({ kind: 'crew_event', type: 'agreed', botId: m0.id, text: `${m0.name} agreed` }, m0.id),
    e({ kind: 'assistant_text', text: 'Nov 21 to 24 is clear. You have a 9:00 AM standup on the 21st, so the evening flight works and the morning one does not.', streaming: false, focus: 'checking your calendar' }, m2.id),
    e({ kind: 'crew_event', type: 'passed', botId: m3.id, text: `${m3.name} passed` }, m3.id),
    e({ kind: 'user_message', text: 'Can you sort out the Lisbon thing before Friday?', initiator: 'user' }),
    e({ kind: 'widget', pluginId: 'crew', type: 'crew.clarify', state: 'active', fallback: 'Who should take this?', data: { title: 'Who should take this?', body: `That could be ${m1.name}, ${m2.name} or ${m3.name}. I am not sure which you mean.`, options: [{ id: m1.id, label: m1.name, sub: 'flights and hotels' }, { id: m2.id, label: m2.name, sub: 'calendar' }, { id: m3.id, label: m3.name, sub: 'inbox' }, { id: 'everyone', label: 'Everyone', sub: '' }, { id: 'never', label: 'Never mind', sub: '' }] } }, m0.id),
  ]
  const floor = { crewId: crew.id, running: true, thinking: [m2.id], lead: m0.id, how: 'manager', next: [{ id: m2.id, focus: 'adding the trip to your calendar', reason: `You asked to put the trip on your calendar. ${m2.name} owns Calendar and ${m1.name} already answered the flights part.`, confidence: 0.92 }], passed: [m3.id] }
  await stubApi(page, new RegExp(`/api/agents/${crew.id}/transcript`), () => ({ json: { entries } }))
  await stubApi(page, new RegExp(`/api/crews/${crew.id}/floor$`), (r) => (r.method === 'GET' ? { json: floor } : undefined))
  await stubApi(page, new RegExp(`/api/crews/${crew.id}/floor/test`), () => ({ json: { plan: 'speak', lead: m0.id, line: 0.5, calls: 1, inputTokens: 1400, outputTokens: 60, usd: 0.0004, rows: [
    { id: m1.id, name: m1.name, confidence: 0.91, reason: 'Flight prices are the flight Bot’s role.', focus: 'finding flights', picked: true, takesPart: true },
    { id: m2.id, name: m2.name, confidence: 0.82, reason: 'Asks whether you are free.', focus: 'checking your calendar', picked: true, takesPart: true },
    { id: m0.id, name: m0.name, confidence: 0.24, reason: 'Could sum up, but the two focuses are disjoint.', focus: '', picked: false, takesPart: true },
    { id: m3.id, name: m3.name, confidence: 0.07, reason: 'Nothing about mail.', focus: '', picked: false, takesPart: true },
  ] } }))
  await page.reload()
  await page.locator('.rail').waitFor()
  await turnOnDevMode(page)
  await openCrew(page)
  await expect(page.getByText('Who should take this?').first()).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText(/Next up/)).toBeVisible()
  await page.getByRole('button', { name: 'Why this pick' }).click()
  await page.screenshot({ path: `${SHOTS}/${theme}-1-crew-chat.png` })
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Crew settings' }).click()
  await page.getByLabel('Sample message', { exact: true }).fill('Am I free Nov 21 to 24, and can you find flights?')
  await page.getByRole('button', { name: 'Test the floor' }).click()
  await expect(page.getByText('finding flights').first()).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/${theme}-2-settings-top.png` })
  await page.locator('.floor-result').scrollIntoViewIfNeeded()
  await page.locator('.floor-rows').scrollIntoViewIfNeeded()
  await page.screenshot({ path: `${SHOTS}/${theme}-3-test-the-floor.png` })
})
