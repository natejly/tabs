import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { take } from './control.js'
import * as B from './session.js'
import { browserTool, prepareBrowser } from './tool.js'

const cleanups: (() => unknown)[] = []
afterEach(() => { for (const c of cleanups.splice(0)) c() })

const bot = 'bot1'
function setup() {
  const m = makeCtx(new FakeClaude([]))
  cleanups.push(m.cleanup)
  const ctx = m.ctx
  ctx.settings.put({ trustedDomains: ['allowed.example'] }, 'owner')
  const calls: { method: string; sid?: string }[] = []
  const cdp = {
    async send(method: string, params: any, sid?: string) {
      calls.push({ method, sid })
      switch (method) {
        case 'Target.getTargets': return { targetInfos: [
          { targetId: 'tA', type: 'page', url: 'https://bank.example/', title: 'A' },
          { targetId: 'tB', type: 'page', url: 'https://allowed.example/', title: 'B' }] }
        case 'Target.attachToTarget': return { sessionId: 'sid-' + params.targetId }
        case 'DOM.resolveNode': return { object: { objectId: 'o1' } }
        case 'Runtime.callFunctionOn': case 'Runtime.evaluate': return { result: { value: { text: 'Pay' } } }
        case 'DOM.getContentQuads': return { quads: [[0, 0, 10, 0, 10, 10, 0, 10]] }
        default: return {}
      }
    },
  } as any
  const s: B.Session = {
    agentId: bot, l: { desktop: false, close() {}, onExit() {}, cdp } as any, cdp, lastUsed: Date.now(), busy: 0, sids: new Map(), startedAt: Date.now(), current: 'tA',
    snap: { id: 'snapA', targetId: 'tA', epoch: 0, refs: new Map([['e1', { backend: 7, role: 'button', name: 'Pay' }]]) },
  }
  B.browsersOf(ctx).sessions.set(bot, s)
  return { ctx, calls }
}
const click = (tabId?: string) => ({ action: 'click', ...(tabId ? { tabId } : {}), snapshotId: 'snapA', ref: 'e1' })

test("a snapshot from tab A cannot be used to act through tab B's allowlist verdict", async () => {
  const { ctx } = setup()
  // Before the fix this resolved with _allowed: true (B's URL classified, A's element clicked).
  await assert.rejects(prepareBrowser({ ctx, t: { agent: { id: bot } }, turn: {} as any }, click('tB')), /another tab/)
})

test('the same snapshot on its own tab still resolves, classified by that tab\'s site', async () => {
  const { ctx } = setup()
  for (const tabId of ['tA', undefined]) {
    const r = await prepareBrowser({ ctx, t: { agent: { id: bot } }, turn: {} as any }, click(tabId))
    assert.equal(r._allowed, false)
    assert.equal(r._site, 'bank.example')
  }
})

test("an owner hold on tab A cannot be bypassed by naming tab B with A's snapshot", async () => {
  const { ctx, calls } = setup()
  take(ctx, bot, 'tA')
  const c = { ctx, t: { agent: { id: bot } }, turn: {} as any, signal: new AbortController().signal } as any
  const input = { ...(await prepareBrowser({ ctx, t: c.t, turn: c.turn }, click('tB')).catch(() => click('tB'))), _allowed: true }
  const out = await browserTool.run(input, c).catch((e: Error) => String(e))
  assert.doesNotMatch(String(out), /^Done/)
  assert.equal(calls.some((x) => x.method === 'Input.dispatchMouseEvent' && x.sid === 'sid-tA'), false)
})
