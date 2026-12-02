import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import boathouseBrowser from './index.js'
import * as B from './session.js'
import { browserTool } from './tool.js'

void boathouseBrowser
const cleanups: (() => unknown)[] = []
afterEach(() => { for (const c of cleanups.splice(0)) c() })

function setup() {
  const m = makeCtx(new FakeClaude([]))
  cleanups.push(m.cleanup)
  const calls: { method: string; params: any }[] = []
  const cdp = {
    async send(method: string, params: any) {
      calls.push({ method, params })
      switch (method) {
        case 'Target.getTargets': return { targetInfos: [{ targetId: 'tA', type: 'page', url: 'https://allowed.example/', title: 'Doc' }] }
        case 'Target.attachToTarget': return { sessionId: 'sid' }
        case 'Runtime.evaluate': return { result: { value: params.expression === 'document.readyState' ? 'complete' : params.expression.startsWith('(document.body') ? 'word '.repeat(10_000) : null } }
        case 'Page.getLayoutMetrics': return { cssVisualViewport: { clientWidth: 2560, clientHeight: 1600, pageX: 0, pageY: 0 } }
        case 'Page.captureScreenshot': return { data: 'IMG' }
        default: return {}
      }
    },
  } as any
  const s: B.Session = { agentId: 'bot1', l: { desktop: false, close() {}, onExit() {}, cdp } as any, cdp, lastUsed: Date.now(), busy: 0, sids: new Map(), startedAt: Date.now(), current: 'tA' }
  B.browsersOf(m.ctx).sessions.set('bot1', s)
  const c = { ctx: m.ctx, t: { agent: { id: 'bot1' } }, turn: {} as any, signal: new AbortController().signal, attach() {} } as any
  return { calls, run: (input: Record<string, unknown>) => browserTool.run({ _allowed: true, _url: input.url, ...input }, c) }
}

test('navigate returns only title, address and a pointer, not the page text', async () => {
  const { run } = setup()
  const out = String(await run({ action: 'navigate', url: 'https://allowed.example/' }))
  assert.ok(out.length < 300, `${out.length} chars`)
  assert.match(out, /Doc\nhttps:\/\/allowed\.example\//)
  assert.doesNotMatch(out, /word word/)
})

test('get_text is capped at 6000 characters, says so, and offset reads on', async () => {
  const { run } = setup()
  const out = String(await run({ action: 'get_text' }))
  assert.ok(out.length < B.GET_TEXT + 400, `${out.length} chars`)
  assert.match(out, /text cut at 6000 of 50000 characters; call get_text with offset 6000/)
  assert.match(String(await run({ action: 'get_text', offset: 49_000 })), /^Doc/)
})

test('screenshot is scaled to at most 1280 css px wide', async () => {
  const { run, calls } = setup()
  await run({ action: 'screenshot' })
  const shot = calls.find((x) => x.method === 'Page.captureScreenshot')!.params
  assert.equal(shot.format, 'jpeg')
  assert.equal(shot.clip.width * shot.clip.scale, B.SHOT_MAX_W)
})

test('observation keys: one per tab for screenshot, read_page and get_text; acts are not observations', () => {
  const k = browserTool.observation!
  assert.equal(k({ action: 'screenshot', tabId: 't1' }), 'screenshot:t1')
  assert.notEqual(k({ action: 'get_text' }), k({ action: 'read_page' }))
  assert.equal(k({ action: 'click' }), undefined)
  assert.equal(k({ action: 'navigate' }), undefined)
})
