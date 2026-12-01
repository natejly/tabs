import { useEffect } from 'react'
import type { CodeSession } from '@boathouse/protocol'
import { on } from '../../../lib/bus'
import { bumpTabMeta } from '../../../lib/tabKinds'
import { codeApi } from '../api'

/** What a session's tab needs beyond the title it was opened with: engine and model (logo), folder, branch and repo (name). Read once per session, then refreshed by its `code:update` events. */
export type SessionMeta = Pick<CodeSession, 'title' | 'cwd' | 'branch' | 'scratch' | 'engine' | 'model'>

const metas = new Map<string, SessionMeta>()
const asked = new Set<string>()
const timers = new Map<string, ReturnType<typeof setTimeout>>()
let wired = false

export const metaOf = (id: string): SessionMeta | undefined => metas.get(id)

const pull = (id: string): void => {
  void codeApi.session(id).then((s) => {
    const m: SessionMeta = { title: s.title, cwd: s.cwd, branch: s.branch, scratch: s.scratch, engine: s.engine, model: s.model }
    const p = metas.get(id)
    if (!p || (Object.keys(m) as (keyof SessionMeta)[]).some((k) => p[k] !== m[k])) { metas.set(id, m); bumpTabMeta() }
  }).catch(() => {})
}

/** Starts the one read for this session, and the one listener that re-reads it when it changes. */
export function ensureMeta(id: string): void {
  if (!wired) {
    wired = true
    on('code:update', (d) => {
      const sid = (d as { sessionId?: string } | undefined)?.sessionId
      if (!sid || !metas.has(sid)) return
      clearTimeout(timers.get(sid))
      timers.set(sid, setTimeout(() => pull(sid), 500))
    })
  }
  if (id.startsWith('term:') || asked.has(id)) return
  asked.add(id)
  pull(id)
}

export const useEnsureMeta = (id: string): void => { useEffect(() => ensureMeta(id), [id]) }
