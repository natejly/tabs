import { expect, test } from '../fixtures'

// Reachable through the app: Stop all then Resume with a desktop relay connected (halted refusal must not wedge the relay or the owner's tabs), and the screen-control route after a hand-back. Replaced-socket, releaseAll-while-halted, idle-lapse and card-settling are unit-tested (relay.test.ts, handoff.test.ts).
test('Stop all and Resume leave the app usable, and the screen stays unheld', async ({ env, page }) => {
  const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const api = (m: string, p: string, b?: unknown) => fetch(env.url + p, { method: m, headers: h, body: b === undefined ? undefined : JSON.stringify(b) })
  const bot = ((await (await api('GET', '/api/agents')).json()) as { id: string; name: string }[])[0]!.id
  expect((await api('POST', '/api/stop-all')).status).toBe(200)
  expect((await api('POST', '/api/resume', {})).status).toBe(200)
  const d = await (await api('GET', `/api/agents/${bot}/display`)).json() as { control: boolean }
  expect(d.control).toBe(false)
  await expect(page.locator('body')).toBeVisible()
})
