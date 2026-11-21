import { log } from './log.js';
import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import type { Ctx } from './ctx.js'
import { errMsg } from './util.js'

/** The one `upgrade` listener: the first plugin pattern that matches the path (query ignored) gets the socket; no match destroys it. */
export function upgradeListener(ctx: Ctx): (req: IncomingMessage, socket: Duplex, head: Buffer) => void {
  const routes = ctx.plugins.list().flatMap((p) => p.upgrades?.(ctx) ?? [])
  return (req, socket, head) => {
    try {
      const path = (req.url ?? '').split('?')[0]
      for (const r of routes) {
        const match = r.pattern.exec(path)
        if (match) return r.handle(req, socket, head, match)
      }
    } catch (e) {
      log.error('upgrade', `[upgrade] ${errMsg(e)}`)
    }
    socket.destroy()
  }
}
