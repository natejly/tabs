import { EventEmitter } from 'node:events'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import type { Target } from '../../tools/types.js'
import { brokerFor, type Sock } from './broker.js'

/** A fake extension socket. `handle` answers server commands like the real extension would. */
export class FakeExt extends EventEmitter implements Sock {
  sent: { id: string; cmd: string; args: Record<string, any> }[] = []
  closed?: number
  handle: (cmd: string, args: Record<string, any>) => unknown = () => ({ text: 'ok' })
  auto = true
  send(data: string) {
    const m = JSON.parse(data)
    this.sent.push(m)
    if (this.auto) queueMicrotask(() => {
      try { this.say({ id: m.id, ok: true, result: this.handle(m.cmd, m.args) }) } catch (e) { this.say({ id: m.id, ok: false, error: (e as Error).message }) }
    })
  }
  pings = 0
  /** Set false to play a half-open socket that never answers pings. */
  pong = true
  ping() { this.pings++; if (this.pong) queueMicrotask(() => this.emit('pong')) }
  terminate() { this.close(1006) }
  /** Like a real socket, 'close' arrives a tick later, so ordering bugs show in tests. */
  close(code?: number) { if (this.closed !== undefined) return; this.closed = code ?? 1005; setImmediate(() => this.emit('close', this.closed)) }
  say(m: unknown) { this.emit('message', JSON.stringify(m)) }
}

export interface FakeEl { ref: string; role: string; name: string; go?: string; password?: boolean; composer?: boolean; /** appended to the read_page line, e.g. ' (checked)' */ extra?: string }
export interface FakePage { title: string; text: string; els: FakeEl[] }

/** A tiny web behind FakeExt: pages with refs, clicks that navigate, and a log of what was typed and clicked. */
export class FakeWeb {
  url = ''
  log: string[] = []
  /** What detect_gate reports (login | captcha | 2fa); unset = no wall. */
  gate?: string
  typed: Record<string, string> = {}
  constructor(public pages: Record<string, FakePage>) {}
  private get page(): FakePage { return this.pages[this.url] ?? { title: 'Not found', text: 'Not found', els: [] } }
  private go(url: string) { this.url = url; return { text: `Tab 1: "${this.page.title}" ${url}`, url, tabId: 1 } }
  handle = (cmd: string, a: Record<string, any>): unknown => {
    const el = a.ref ? this.page.els.find((e) => e.ref === a.ref) : undefined
    switch (cmd) {
      case 'navigate': case 'tab_new': return this.go(a.url)
      case 'info': return { url: this.url, ...(el ? { target: { text: el.name, type: el.role, isPassword: !!el.password, composer: !!el.composer } } : {}) }
      case 'read_page': return { text: [this.page.title, this.url, ...this.page.els.map((e) => `[${e.ref}] ${e.role} "${e.name}"${this.typed[e.ref] ? ` value "${this.typed[e.ref]}"` : ''}${e.extra ?? ''}`)].join('\n') }
      case 'get_text': return { text: this.page.text }
      case 'click': { if (!el) throw new Error(`No element [${a.ref}]. Run read_page again.`); this.log.push(`click ${el.name}`); return el.go ? { ...this.go(el.go), text: 'Clicked.' } : { text: 'Clicked.', url: this.url, tabId: 1 } }
      case 'type': this.typed[a.ref ?? 'focus'] = a.text; this.log.push(`type ${a.ref ?? 'focus'}`); return { text: 'Typed.' }
      case 'key': this.log.push(`key ${a.keys}`); return { text: `Pressed ${a.keys}.` }
      case 'handoff': this.log.push('handoff'); return { text: 'Focused.', url: this.url, title: this.page.title, tabId: 1 }
      case 'detect_gate': return { kind: this.gate ?? null }
      case 'screenshot': return { text: 'Screenshot attached (10x10).', jpegBase64: 'QUJD' }
      case 'tabs_list': return { text: `[1] "${this.page.title}" ${this.url} (current)` }
      default: return { text: 'ok' }
    }
  }
}

/** A server ctx with a connected FakeExt (same hello handshake as the real extension). */
export async function mkChrome(web?: FakeWeb) {
  const m = makeCtx(new FakeClaude([]))
  const app = createApp(m.ctx, 'tok')
  const token = ((await (await app.request('/api/capture/token', { method: 'POST', headers: { authorization: 'Bearer tok' } })).json()) as { token: string }).token
  const ext = new FakeExt()
  brokerFor(m.ctx).attach(ext)
  ext.say({ type: 'hello', token })
  if (web) ext.handle = web.handle
  const main = m.ctx.agents.ensureMain()
  const t: Target = { agent: main, tAgentId: main.id, tSessionId: main.currentSessionId, mSessionId: main.currentSessionId }
  return { ...m, ext, main, t }
}
