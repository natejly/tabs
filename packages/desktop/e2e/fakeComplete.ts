// A fake POST /api/complete for e2e, on top of stubApi (page.route does not reach this Electron's fetches). No server change, no model.
import type { Page } from '@playwright/test'
import { stubApi } from './fixtures'

export type CompleteReply = { text: string } | { status: 204 } | { status: 429; paused: 'off' | 'slow' | 'cap' | 'budget'; until?: number }
export interface CompleteScript {
  /** Picks the reply for the n-th request (0-based) from its body. */
  reply(n: number, body: Record<string, unknown>): CompleteReply
  /** Resolves before the reply is sent, to hold a request open (abort tests). */
  hold?: () => Promise<void>
}

export interface FakeComplete { bodies: Record<string, unknown>[]; count(): number }

export async function fakeComplete(page: Page, script: CompleteScript): Promise<FakeComplete> {
  const bodies: Record<string, unknown>[] = []
  await stubApi(page, /^\/api\/complete$/, async ({ method, body }) => {
    if (method !== 'POST') return undefined
    const n = bodies.length
    bodies.push(body)
    await script.hold?.()
    const r = script.reply(n, body)
    if ('text' in r) return { json: { text: r.text, model: 'fake', strategy: 'chat', ms: 1 } }
    if (r.status === 204) return { status: 204, json: undefined }
    return { status: 429, json: { paused: r.paused, ...(r.until ? { until: r.until } : {}) } }
  })
  return { bodies, count: () => bodies.length }
}
