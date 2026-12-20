import type { EngineCommand } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { codeApi } from '../api'

/** The skills and commands the "/" and "$" menus add for Claude Code and Codex (a repo's and the owner's), read once per repo. `fresh` (a session start) skips the server's 5-minute snapshot. Empty while loading, for other engines and on any error. */
export function useEngineCommands(repoId: string | undefined, engine: string | undefined, fresh?: string): EngineCommand[] {
  const [list, setList] = useState<EngineCommand[]>([])
  const eng = engine ?? 'claude-code'
  const enabled = eng === 'claude-code' || eng === 'codex'
  useEffect(() => {
    if (!enabled) { setList([]); return }
    let dead = false
    void codeApi.commands(repoId, eng, !!fresh).then((r) => { if (!dead) setList(r.commands) }).catch(() => { if (!dead) setList([]) })
    return () => { dead = true }
  }, [repoId, eng, enabled, fresh])
  return list
}
