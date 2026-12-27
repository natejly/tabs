import { session } from 'electron'
import type { CopyLoginsResult } from '@boathouse/protocol'
import { WEB_PARTITION } from '../shared/webUrl'
import { checkRequest, candidatesOf, payloadFor, wipe } from './botLoginCopyLogic'
import { ownerSavedLogins } from './chromeOwner'
import type { IpcHandle } from './ipc'
import { shareRefusal } from './remote'
import { checkedToken, remoteServer, serverUrl } from './server'

/**
 * Settings > Browser > Logins for Bots > "Copy logins from my Chrome". This Mac has the owner's Chrome import (cookies in the Browser tab's session, saved passwords sealed by
 * the Keychain); on the owner's click it sends the picked sites to the server over the authenticated connection, where they are installed in each picked Bot's browser and kept
 * encrypted. Two handlers, both only the Settings window's own gestures: nothing runs by itself, no Bot, model or timer reaches them, and the renderer sees site names and
 * counts, never a value. A remote server must be https (shareRefusal), since the values cross the network.
 */
export function registerBotLoginCopy(handle: IpcHandle): void {
  handle('botLogins:candidates', async () => candidatesOf(await session.fromPartition(WEB_PARTITION).cookies.get({}), await ownerSavedLogins()))
  handle('botLogins:copy', async (raw: unknown): Promise<CopyLoginsResult> => {
    const checked = checkRequest(raw)
    if (!checked.ok) return { ok: false, error: checked.error, copied: [] }
    const refused = shareRefusal(remoteServer()?.url)
    if (refused) return { ok: false, error: refused, copied: [] }
    const { req } = checked
    const jar = await session.fromPartition(WEB_PARTITION).cookies.get({})
    const sites = payloadFor(req, jar, req.passwords ? await ownerSavedLogins() : [])
    if (!sites.length) return { ok: false, error: 'Nothing to copy for those sites. Import from Chrome first, or sign in on them here.', copied: [] }
    try {
      const r = await fetch(`${serverUrl()}/api/boathouse-browser/logins/copy`, {
        method: 'POST', headers: { authorization: `Bearer ${await checkedToken()}`, 'content-type': 'application/json' },
        body: JSON.stringify({ agentIds: req.agentIds, sites, confirmed: req.confirmed }), signal: AbortSignal.timeout(60_000),
      })
      const j = await r.json().catch(() => null) as { copied?: CopyLoginsResult['copied']; error?: string } | null
      return r.ok ? { ok: true, copied: j?.copied ?? [] } : { ok: false, error: String(j?.error ?? 'The logins were not copied.').slice(0, 300), copied: [] }
    } catch { return { ok: false, error: 'The server did not answer, so nothing was copied.', copied: [] } } finally { wipe(sites); for (const c of jar) c.value = '' }
  })
}
