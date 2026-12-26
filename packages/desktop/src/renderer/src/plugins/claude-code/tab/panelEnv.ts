import type { CodePage, CodeSession } from '@boathouse/protocol'
import { errText } from '../../../api'
import { useApp } from '../../../context'
import { botWebKeyOfTab } from '../../../lib/botWeb'
import { emit } from '../../../lib/bus'
import { itemId, openItem, stageGet, type OpenItem } from '../../../lib/stage'
import { tabKindOf } from '../../../lib/tabKinds'
import { newWebTab } from '../../../lib/webTab'
import { useFilesHere } from '../useCodeMachines'
import { openSubagentTab } from './subagentRef'
import type { SurfaceEnv } from './surfaces'
import { detailsApi, viewApi } from './viewApi'

type Agents = { id: string; label: string }[]
const agentsNow = new Map<string, Agents>()
/** The session tab says which subagents run, for the places that do not read its transcript. */
export const noteAgents = (sessionId: string, agents: Agents): void => void agentsNow.set(sessionId, agents)
export const agentsOf = (sessionId: string): Agents => agentsNow.get(sessionId) ?? []

/** `localhost`, `127.0.0.1` and `[::1]` are one server. */
const server = (url: string): string => { try { const u = new URL(url); return /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname) ? `local:${u.port}` : u.host } catch { return '' } }
/** The page the session's agent already has open on that server, so both look at one page. */
export const agentPage = (pages: CodePage[] | undefined, url: string): CodePage | undefined => pages?.find((p) => !!server(url) && server(p.url) === server(url))

/** The running dev server's address: what a project action printed, else the session's first listening port. */
async function devUrl(id: string): Promise<string | undefined> {
  const live = await viewApi.actions(id).then((a) => a.live[0]?.previewUrl, () => undefined)
  if (live) return live
  const port = await detailsApi.ports(id).then((p) => p[0]?.port, () => undefined)
  return port ? `http://localhost:${port}` : undefined
}

/** What the "+" and the launcher open with. Everything lands beside the session (the Stage split). */
export function usePanelEnv(s: CodeSession, agents: Agents): SurfaceEnv {
  const { devMode, toast } = useApp()
  const here = useFilesHere(s.machineId)
  const botId = stageGet().items.find((i) => i.kind === 'code' && i.ref === s.id)?.botId ?? s.agentId
  const show = (item: OpenItem) => openItem(item, { beside: true })
  const openView = (view: string) => show({ kind: 'codeview', ref: `${view}:${s.id}`, botId, title: `${view === 'pr' ? 'Pull request' : view[0]!.toUpperCase() + view.slice(1)} · ${s.title}` })
  const openBrowser = async () => {
    const url = here && !s.peer ? await devUrl(s.id) : undefined // another computer's localhost is not this one's
    const page = url ? agentPage(s.pages, url) : undefined
    const key = page && botWebKeyOfTab(s.agentId, page.id)
    if (key) return show({ id: itemId('botweb', key), kind: 'botweb', ref: key, botId: s.agentId, title: page.title || 'Bot browser' })
    show(newWebTab(botId, url))
  }
  const openSide = async () => {
    try {
      const sides = (await detailsApi.lineage(s.id)).filter((x) => x.relation === 'Side chat' && x.id)
      const open = new Set(stageGet().items.filter((i) => i.kind === 'code').map((i) => i.ref))
      const side = sides.find((x) => open.has(x.id!)) ?? sides.at(-1)
      if (side) show({ kind: 'code', ref: side.id!, botId: side.agentId ?? s.agentId, title: side.title })
      else emit('code:side', {})
    } catch (e) { toast(errText(e)) }
  }
  return { session: s, devMode, agents, hasKind: (k) => !!tabKindOf(k), openView, openSub: (id, label) => openSubagentTab(s, { id, label }), openKind: (kind, ref, title) => show({ kind, ref, botId, title }), openBrowser: () => void openBrowser(), openSide: () => void openSide() }
}
