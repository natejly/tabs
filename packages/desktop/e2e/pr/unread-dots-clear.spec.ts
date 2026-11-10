import { expect, test } from '../fixtures'

/** Red unread dots must go once the owner has the chat in front of them. Two real causes: a server-set markedUnread that lands while the chat is already open, and a split-screen tile that is visible but not the focused one. */
const rail = (page: import('@playwright/test').Page, id: string) => page.locator(`.rail [data-id="${id}"] .unread-dot`)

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
  await page.evaluate(([x, y]) => { localStorage.setItem('tiles.layout', JSON.stringify({ dir: 'row', a: { bot: x }, b: { bot: y }, ratio: 0.5 })); localStorage.setItem('tiles.focus', x!) }, [a.id, b.id])
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail [data-id="${a.id}"]`).click()
  await expect(page.locator(`.tile[data-bot="${b.id}"]`)).toBeVisible()
  await fetch(`${env.url}/api/sendPrompt`, { method: 'POST', headers: h, body: JSON.stringify({ agentId: b.id, text: 'unread-tile-probe', messageId: crypto.randomUUID() }) })
  await expect(page.locator(`.tile[data-bot="${b.id}"] .assistant .md`).filter({ hasText: 'unread-tile-probe' })).toBeVisible({ timeout: 30_000 })
  await expect(rail(page, b.id)).toHaveCount(0)
  await page.evaluate(() => { localStorage.removeItem('tiles.layout'); localStorage.removeItem('tiles.focus') })
})
