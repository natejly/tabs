import type { Page } from '@playwright/test'

/** Prose is the default transcript now; the bubble surface (paper, column-wide bubbles, `.bub`) only exists with Message bubbles on. Turn them on for a spec that measures bubbles, reload, and return the undo. */
export async function bubblesOn(env: { url: string; token: string }, page: Page): Promise<() => Promise<void>> {
  const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const cur = await (await fetch(`${env.url}/api/settings`, { headers: h })).json() as Record<string, unknown>
  await fetch(`${env.url}/api/settings`, { method: 'PUT', headers: h, body: JSON.stringify({ ...cur, messageBubbles: 'on' }) })
  await page.reload()
  await page.locator('.rail').waitFor()
  return async () => { await fetch(`${env.url}/api/settings`, { method: 'PUT', headers: h, body: JSON.stringify({ ...(await (await fetch(`${env.url}/api/settings`, { headers: h })).json() as Record<string, unknown>), messageBubbles: cur.messageBubbles }) }) }
}
