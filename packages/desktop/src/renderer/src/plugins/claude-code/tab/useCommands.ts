import type { EngineCommand } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { codeApi } from '../api'

/** The skills and commands the "/" menu adds for Claude Code (a repo's and the owner's), read once per repo. Empty while loading, for other engines and on any error. */
export function useEngineCommands(repoId: string | undefined, enabled: boolean): EngineCommand[] {
  const [list, setList] = useState<EngineCommand[]>([])
  useEffect(() => {
    if (!enabled) { setList([]); return }
    let dead = false
    void codeApi.commands(repoId).then((r) => { if (!dead) setList(r.commands) }).catch(() => { if (!dead) setList([]) })
    return () => { dead = true }
  }, [repoId, enabled])
  return list
}
