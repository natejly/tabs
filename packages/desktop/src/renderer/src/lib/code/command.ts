import { codeApi } from './api'

export type CodeAction = 'stop' | { kind: 'hint'; text: string }

const ASK: CodeAction = { kind: 'hint', text: 'Ask this Bot to code. A running session stays in the chat.' }

/** `/code [stop]`: stop a live session, or tell the owner to ask the Bot. There is no coding dashboard. */
export function codeCommand(args: string, s: { hasLive: boolean }): CodeAction {
  if (args.trim().toLowerCase() === 'stop') return s.hasLive ? 'stop' : { kind: 'hint', text: 'No coding session is running' }
  return ASK
}

/** `/code` from the composer. The owner's UI only. */
export async function runCodeCommand(args: string, agentId: string, notify: (m: string) => void): Promise<void> {
  const live = args.trim().toLowerCase() === 'stop' ? (await codeApi.sessions()).filter((x) => x.agentId === agentId && x.live).sort((x, y) => y.createdAt - x.createdAt) : []
  const a = codeCommand(args, { hasLive: live.length > 0 })
  if (a === 'stop') { await codeApi.stop(live[0]!.id); notify(`Stopped "${live[0]!.title}"`) }
  else notify(a.text)
}
