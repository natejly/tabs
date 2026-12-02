import type { ImsgError, ImsgOp } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { errMsg, uid } from '../../util.js'

/** Where a failure came from: the daemon's codes, plus the transport's. */
export type FailCode = ImsgError | 'refused' | 'offline'
/** A typed failure. The message is fixed text per code: never a message body, handle or SQL. */
export class ImsgFail extends Error {
  constructor(public code: FailCode, message?: string) {
    super(message ?? MESSAGES[code as ImsgError] ?? code)
  }
}
const MESSAGES: Record<ImsgError, string> = {
  not_macos: 'Messages only works on a Mac',
  no_full_disk_access: 'Give Tabs Full Disk Access in System Settings to use Messages.',
  no_automation: 'Tabs is not allowed to control Messages (System Settings > Privacy & Security > Automation)',
  no_contacts_access: 'Contacts access is off, so names show as numbers',
  not_found: 'No such conversation or contact',
  send_failed: 'Messages could not send the text',
  bad_args: 'The request was not valid',
}

export const NEED_MAC = 'Open Tabs on your Mac to use Messages.'
const PICKUP_MS = 30_000 // the bridge drops a request the daemon never picked up
const READ_MS = 10_000
const SEND_MS = 20_000

/**
 * THE one adapter for local Mac access. Everything in the plugin talks only to this interface, so moving to the
 * capability-slots `local-exec` slot is a change to this file (or one `setHost` call).
 */
export interface MacHost {
  available(ctx: Ctx): { ok: true } | { ok: false; hint: string }
  /** Resolves with the op's data, or throws ImsgFail. */
  imsg<T = unknown>(ctx: Ctx, op: ImsgOp, args: Record<string, unknown>, o?: { signal?: AbortSignal; timeoutMs?: number }): Promise<T>
}

/** Frames go through the daemon bridge. Only `send` carries `approval` (an approval, or an allow-listed recipient plus a visible, cancellable hold); reads are `standing`. */
// The machine that can do iMessage (a Mac), not "the home machine": home may be a Linux server. Global agent box wins, then home, then most recent.
export const macFor = (ctx: Ctx) => ctx.bridge.machineFor({ capability: 'imsg' }, ctx.settings.get().agentBox ?? undefined)
const bridgeHost: MacHost = {
  available: (ctx) => (macFor(ctx) ? { ok: true } : { ok: false, hint: NEED_MAC }),
  async imsg(ctx, op, args, o = {}) {
    const mac = macFor(ctx)
    if (!mac) throw new ImsgFail('offline', NEED_MAC)
    // A send must name the hold it came from (the outbox id): nothing else in the plugin may text anyone.
    if (op === 'send' && (typeof args.ref !== 'string' || !args.ref)) throw new ImsgFail('bad_args')
    let f
    try {
      f = await ctx.bridge.request(
        { type: 'imsg', requestId: uid(), op, args, authorizedBy: op === 'send' ? 'approval' : 'standing' },
        { machineId: mac.machineId, signal: o.signal, timeoutMs: PICKUP_MS + (o.timeoutMs ?? (op === 'send' ? SEND_MS : READ_MS)) },
      )
    } catch (e) {
      throw new ImsgFail('offline', errMsg(e)) // bridge errors: no computer, offline, halted, cancelled
    }
    if (f.type === 'refused') throw new ImsgFail('refused', `The computer refused: ${f.reason.slice(0, 200)}`)
    if (f.type !== 'imsg') throw new ImsgFail('offline', 'Unexpected reply from the computer')
    if (!f.ok) throw new ImsgFail(f.code)
    return f.data as never
  },
}

let host: MacHost = bridgeHost
export const getHost = (): MacHost => host
/** Tests (and the future local-exec slot) replace the adapter; no argument restores the bridge. */
export const setHost = (h?: MacHost): void => { host = h ?? bridgeHost }
