import type { CodeSession } from '@boathouse/protocol'

/** One coding-CLI session row. `cli` is the product name ("Claude Code", …) so several CLIs share the list. */
export type CodeRailSession = Pick<CodeSession, 'id' | 'agentId' | 'title' | 'state' | 'live' | 'createdAt'> & { cli: string }

const RECENT = 8

/** Running and queued first (newest first), then the newest finished sessions. */
export function codeRail(list: CodeRailSession[], recent = RECENT): CodeRailSession[] {
  const byNew = (a: CodeRailSession, b: CodeRailSession) => b.createdAt - a.createdAt || (a.id < b.id ? -1 : 1)
  const running = list.filter((s) => s.live || s.state === 'queued').sort(byNew)
  const done = list.filter((s) => !s.live && s.state !== 'queued').sort(byNew).slice(0, recent)
  return [...running, ...done]
}
