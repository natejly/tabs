import type { Agent, CodeSession } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { useApp } from '../../context'
import { useDesktopPlugins } from '../../lib/useDesktopPlugins'
import { codeApi } from './api'
import { codingInUse, createInUseCache, type InUseFetch } from './inUseModel'

export const inUseCache = createInUseCache(async () => {
  const [cfg, list] = await Promise.all([codeApi.config().catch(() => null), codeApi.sessions().catch((): CodeSession[] => [])])
  return { repos: cfg?.repos?.length ?? 0, sessions: list.length }
})

/** Is coding in use? False until the first read answers, so the rows appear a beat late rather than flash and vanish. */
export function useCodingInUse(): boolean {
  const bots = useApp().agents
  const [seen, setSeen] = useState<InUseFetch | null>(null)
  useEffect(() => {
    let dead = false
    void inUseCache.get().then((r) => { if (!dead) setSeen(r) })
    return () => { dead = true }
  }, [])
  return codingInUse({ repos: seen?.repos, sessions: seen?.sessions, bots })
}

/** Should the New tab and the `/c` entry show coding rows for this owner? The app-wide coding switch, a Bot (not a crew), and coding in use. */
export function useCodingRows(owner: Pick<Agent, 'kind'> | undefined, crew: unknown): boolean {
  const codingOn = useDesktopPlugins().enabled.includes('coding')
  const inUse = useCodingInUse()
  return codingOn && inUse && !crew && owner?.kind === 'bot'
}
