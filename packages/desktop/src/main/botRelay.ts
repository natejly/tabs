import { randomBytes } from 'node:crypto'
import { session, webContents, type BrowserWindow } from 'electron'
import WebSocket from 'ws'
import { botPartition, type RelayReply, type RelayRequest } from '@boathouse/protocol'
import { botRequestBlocked, lookupAll } from '../shared/netGuard'
import { BotShim, fromCdpCookie, toCdpCookie, type BotWc, type CdpCookie } from './botRelayShim'
import type { IpcHandle } from './ipc'
import { serverToken, serverUrl } from './server'
import { lifecycle } from './state'

const OPEN_MS = 15_000
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * Dials the server's owner-only relay and answers its CDP calls against Bot tabs (Electron <webview>s in the main window, each in the Bot's own
 * `persist:bot-<id>` session). Only this file ever touches webContents.debugger. The renderer opens and closes the tabs (components/BotWebHost.tsx);
 * main verifies each guest it reports really is a webview of the main window in that Bot's session before using it.
 */
export function startBotRelay(deps: { handle: IpcHandle; getWindow(): BrowserWindow | null; ready: Promise<void> }): void {
  const wanting = new Map<string, { agentId: string; res(wc: BotWc): void; rej(e: Error): void }>()
  const keyOf = new Map<number, string>() // guest webContents id -> tab key
  const wcOf = new Map<string, BotWc>()
  const ses = (agentId: string) => session.fromPartition(botPartition(agentId))
  const win = (): BrowserWindow => { const w = deps.getWindow(); if (!w || w.isDestroyed()) throw new Error('Boathouse is not open'); return w }

  const shim = new BotShim({
    sessionOf: ses,
    async openTab(agentId, url) {
      const w = win()
      const key = randomBytes(8).toString('hex')
      const wc = await new Promise<BotWc>((res, rej) => {
        const t = setTimeout(() => { wanting.delete(key); w.webContents.send('botweb:close', { key }); rej(new Error('The tab did not open')) }, OPEN_MS)
        wanting.set(key, { agentId, res: (x) => { clearTimeout(t); res(x) }, rej })
        w.webContents.send('botweb:open', { key, agentId, url })
      })
      keyOf.set(wc.id, key); wcOf.set(key, wc)
      const rm = () => { keyOf.delete(wc.id); wcOf.delete(key); shim.forget(wc) }
      ;(wc as unknown as Electron.WebContents).once('destroyed', rm)
      // The owner may open DevTools on a Bot tab (right-click, Inspect): Chromium allows several CDP clients and the Bot's debugger stays attached (verified in e2e/pr/feat-browser-menu.spec.ts).
      return wc
    },
    closeTab(_agentId, wc) { const key = keyOf.get(wc.id); if (key) { win().webContents.send('botweb:close', { key }); keyOf.delete(wc.id); wcOf.delete(key) } },
    reveal(_agentId, wc) { const key = keyOf.get(wc.id), w = win(); if (!key) return; if (!w.isVisible()) w.show(); w.webContents.send('botweb:reveal', { key }) },
    act(_agentId, wc, a) { const key = keyOf.get(wc.id); if (key) try { win().webContents.send('botweb:act', { key, kind: a.kind, caption: a.caption, rect: a.rect }) } catch { /* the window is closing */ } },
    async checkUrl(url) { if (await botRequestBlocked(url, lookupAll)) throw new Error('Blocked: that address is private, local or a cloud-metadata endpoint') },
    cookies: {
      all: async (agentId) => (await ses(agentId).cookies.get({})).map(toCdpCookie),
      async set(agentId, c: CdpCookie) {
        const d = fromCdpCookie(c)
        if (!d) return
        if ('set' in d) await ses(agentId).cookies.set(d.set)
        else for (const u of [d.remove.url, d.remove.alt]) if (u) await ses(agentId).cookies.remove(u, d.remove.name).catch(() => {})
      },
    },
  })

  // The renderer reports a tab it mounted (by key) and one the owner closed.
  deps.handle('desktop:botwebReady', (key: unknown, guestId: unknown) => {
    const want = typeof key === 'string' ? wanting.get(key) : undefined
    if (!want) return
    wanting.delete(key as string)
    const wc = Number.isInteger(guestId) ? webContents.fromId(guestId as number) : undefined
    const w = deps.getWindow()
    if (!wc || wc.isDestroyed() || wc.getType() !== 'webview' || !w || wc.hostWebContents?.id !== w.webContents.id || wc.session !== ses(want.agentId)) return want.rej(new Error('The tab is not a Bot tab of this window'))
    want.res(wc as unknown as BotWc)
  })
  deps.handle('desktop:botwebClosed', (key: unknown) => {
    if (typeof key !== 'string') return
    const want = wanting.get(key)
    if (want) {
      wanting.delete(key)
      want.rej(new Error('The tab closed before it finished opening'))
      return
    }
    const wc = wcOf.get(key)
    if (!wc) return
    keyOf.delete(wc.id); wcOf.delete(key as string)
    shim.forget(wc)
  })

  void (async () => {
    try { await deps.ready } catch { return }
    for (let attempt = 0; !lifecycle.isQuitting; attempt++) {
      const opened = await new Promise<boolean>((done) => {
        let up = false
        const ws = new WebSocket(`${serverUrl().replace(/^http/, 'ws')}/api/boathouse-browser/relay`, [`bearer.${serverToken()}`], { maxPayload: 1 << 20 })
        const send = (m: RelayReply) => { try { ws.send(JSON.stringify(m)) } catch { /* closing */ } }
        ws.on('open', () => { up = true })
        ws.on('message', (raw) => {
          let r: RelayRequest
          try { r = JSON.parse(String(raw)) as RelayRequest } catch { return }
          if (r?.op !== 'cdp' || typeof r.id !== 'number') return
          shim.handle(r).then((result) => send({ id: r.id, ok: true, result }), (e: unknown) => send({ id: r.id, ok: false, error: String((e as Error)?.message ?? e).slice(0, 300) }))
        })
        ws.on('error', () => {})
        ws.on('unexpected-response', () => done(false))
        ws.on('close', () => { if (up) { try { deps.getWindow()?.webContents.send('botweb:relay-closed') } catch { /* the window is closing */ } } done(up) }) // presence in the renderer ends with the socket
      })
      await sleep(opened ? 500 : Math.min(15_000, 1000 * 2 ** Math.min(attempt, 4)))
      if (opened) attempt = 0
    }
  })()
}
