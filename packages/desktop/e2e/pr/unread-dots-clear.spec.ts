import { expect, test } from '../fixtures'

/** Red unread dots must go once the owner has the chat in front of them. Two real causes: a server-set markedUnread that lands while the chat is already open, and a split-screen tile that is visible but not the focused one. */
/** Wide rows wear .unread-dot; the narrow rail's tiles wear the count bubble in its plain-dot form. */
const rail = (page: import('@playwright/test').Page, id: string) => page.locator(`.rail [data-id="${id}"]`).locator('.unread-dot, .rail-count.dot')

test('markedUnread set while the chat is already open clears, so no dot appears after leaving', async ({ page, env }) => {
  const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const bots = (await (await fetch(`${env.url}/api/agents`, { headers: h })).json()) as { id: string; name: string; markedUnread?: boolean }[]
  const a = bots.find((b) => b.name === 'Bot 01')!, b = bots.find((x) => x.name === 'Bot 02')!
  await page.locator(`.rail [data-id="${a.id}"]`).click()
  await expect(page.locator('.composer textarea')).toBeVisible()
  // The server flags it (an error landing, a health note, the phone's "mark unread") while the owner is looking at it.
  await fetch(`${env.url}/api/agents/${a.id}`, { method: 'PATCH', headers: h, body: JSON.stringify({ markedUnread: true }) })
  await expect.poll(async () => ((await (await fetch(`${env.url}/api/agents`, { headers: h })).json()) as typeof bots).find((x) => x.id === a.id)!.markedUnread ?? false, { message: 'the open chat is marked read on the server' }).toBe(false)
  await page.locator(`.rail [data-id="${b.id}"]`).click()
  await expect(rail(page, a.id)).toHaveCount(0)
})

test('a reply in a visible split-screen tile that is not focused raises no dot', async ({ page, env }) => {
  const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const bots = (await (await fetch(`${env.url}/api/agents`, { headers: h })).json()) as { id: string; name: string }[]
  const a = bots.find((b) => b.name === 'Bot 01')!, b = bots.find((x) => x.name === 'Bot 02')!
  await page.locator(`.rail [data-id="${a.id}"]`).click()
  await expect(page.getByRole('region', { name: 'Chat with Bot 01' })).toBeVisible()
  // split Bot 02 to the right from the ⌘N box (the old tiles.layout storage this seeded is gone with the workbench); Bot 01 keeps focus
  await page.keyboard.press('ControlOrMeta+n')
  await page.locator('.palette input').fill('Bot 02')
  await expect(page.locator('.palette').getByRole('option').first()).toHaveText(/Bot 02[\s\S]*Open/)
  await page.keyboard.press('Shift+Enter')
  const tileB = page.getByRole('region', { name: 'Chat with Bot 02' })
  await expect(tileB).toBeVisible()
  await page.getByRole('region', { name: 'Chat with Bot 01' }).getByRole('textbox', { name: 'Message' }).click()
  await fetch(`${env.url}/api/sendPrompt`, { method: 'POST', headers: h, body: JSON.stringify({ agentId: b.id, text: 'unread-tile-probe', messageId: crypto.randomUUID() }) })
  await expect(tileB.locator('.assistant .md').filter({ hasText: 'unread-tile-probe' })).toBeVisible({ timeout: 30_000 })
  await expect(rail(page, b.id)).toHaveCount(0)
})

/** Crew thread entries are filed under the crew id (members' turns post there), so a crew reply flags the crew, never a member Bot. */
async function crewSetup(page: import('@playwright/test').Page, env: { url: string; token: string }, devMode: boolean) {
  const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  if (devMode) { await page.keyboard.press('ControlOrMeta+Shift+t'); await expect(page.getByText('Dev mode on')).toBeVisible() } // crews show in the rail in Dev mode only
  const { crews } = (await (await fetch(`${env.url}/api/crews`, { headers: h })).json()) as { crews: { id: string; name: string; memberIds: string[] }[] }
  const crew = crews.find((c) => c.name === 'Crew')!
  const other = ((await (await fetch(`${env.url}/api/agents`, { headers: h })).json()) as { id: string; name: string }[]).find((b) => b.name === 'Bot 01')!
  await page.locator(`.rail [data-id="${other.id}"]`).click()
  await expect(page.locator('.composer textarea')).toBeVisible()
  const send = (agentId: string, text: string) => fetch(`${env.url}/api/sendPrompt`, { method: 'POST', headers: h, body: JSON.stringify({ agentId, text, messageId: crypto.randomUUID() }) })
  return { crew, other, send }
}

test('a crew reply raises the crew dot while another chat is open; opening the crew clears it', async ({ page, env }) => {
  const { crew, other, send } = await crewSetup(page, env, true)
  await send(crew.id, 'crew-unread-probe')
  await expect(rail(page, crew.id)).toHaveCount(1, { timeout: 30_000 })
  await page.locator(`.rail [data-id="${crew.id}"]`).click()
  await expect(rail(page, crew.id)).toHaveCount(0)
  await page.locator(`.rail [data-id="${other.id}"]`).click()
  await expect(rail(page, crew.id)).toHaveCount(0)
})

test('a crew reply raises no dot on its member Bots', async ({ page, env }) => {
  const { crew, send } = await crewSetup(page, env, false) // without Dev mode the members show in the rail as plain Bots
  await expect(page.locator(`.rail [data-id="${crew.memberIds[0]}"]`)).toBeVisible()
  await send(crew.id, 'crew-member-probe')
  await page.waitForTimeout(6_000) // let the floor reply land
  for (const id of crew.memberIds) await expect(rail(page, id)).toHaveCount(0)
})

test('a member Bot direct reply still raises that member dot', async ({ page, env }) => {
  const { crew, other, send } = await crewSetup(page, env, false)
  const m = crew.memberIds[0]!
  await send(m, 'member-unread-probe')
  await expect(rail(page, m)).toHaveCount(1, { timeout: 30_000 })
  await page.locator(`.rail [data-id="${m}"]`).click()
  await page.locator(`.rail [data-id="${other.id}"]`).click()
  await expect(rail(page, m)).toHaveCount(0)
})
