import type { PanelItem } from '../panel'
import { codeApi } from './api'
import { codeStore } from './store'

export type CodeAction = 'open' | 'stop' | { kind: 'new'; prompt: string } | { kind: 'hint'; text: string }

/** `/code [prompt|stop]`: what to do given whether this Bot has a live session. */
export function codeCommand(args: string, s: { hasLive: boolean }): CodeAction {
  const a = args.trim()
  if (!a) return 'open'
  if (a.toLowerCase() === 'stop') return s.hasLive ? 'stop' : { kind: 'hint', text: 'No coding session is running' }
  return { kind: 'new', prompt: a }
}

/** `/code` from the composer. The owner's UI only. */
export async function runCodeCommand(args: string, agentId: string, notify: (m: string) => void, openBeside: (i: PanelItem, agentId?: string) => void): Promise<void> {
  const home: PanelItem = { type: 'code', id: 'home', title: 'Claude Code' }
  const live = args.trim().toLowerCase() === 'stop' ? (await codeApi.sessions()).filter((x) => x.agentId === agentId && x.live).sort((x, y) => y.createdAt - x.createdAt) : []
  const a = codeCommand(args, { hasLive: live.length > 0 })
  if (a === 'open') openBeside(home, agentId)
  else if (a === 'stop') { await codeApi.stop(live[0]!.id); notify(`Stopped "${live[0]!.title}"`) }
  else if (a.kind === 'new') { codeStore.requestNew({ prompt: a.prompt, agentId }); openBeside(home, agentId) }
  else notify(a.text)
}
