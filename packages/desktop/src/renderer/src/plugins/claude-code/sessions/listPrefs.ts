import { useCallback, useEffect, useState } from 'react'
import { api } from '../../../api'
import { schemaPatch } from '../../SchemaSettings'
import type { ProjectGrouping, ProjectOrder } from './model'

export interface ListPrefs { sessionsLayout: 'date' | 'project'; projectGrouping: ProjectGrouping; projectOrder: ProjectOrder; workingSection: boolean; threadGroups: boolean; hideTaggedThreads: boolean; hiddenThreadTags: string }
export const DEFAULT_PREFS: ListPrefs = { sessionsLayout: 'date', projectGrouping: 'repository', projectOrder: 'updated', workingSection: true, threadGroups: false, hideTaggedThreads: false, hiddenThreadTags: '' }
const GROUPINGS: readonly string[] = ['repository', 'path', 'separate']

/** The Sessions list's own settings, read from the plugin's stored values (a bad or missing one is the default). */
export const readPrefs = (raw: Record<string, unknown> | undefined): ListPrefs => ({
  sessionsLayout: raw?.sessionsLayout === 'project' ? 'project' : 'date',
  projectGrouping: GROUPINGS.includes(raw?.projectGrouping as string) ? (raw!.projectGrouping as ProjectGrouping) : 'repository',
  projectOrder: raw?.projectOrder === 'created' || raw?.projectOrder === 'manual' ? raw.projectOrder : 'updated',
  workingSection: raw?.workingSection !== false,
  threadGroups: raw?.threadGroups === true,
  hideTaggedThreads: raw?.hideTaggedThreads === true,
  hiddenThreadTags: typeof raw?.hiddenThreadTags === 'string' ? raw.hiddenThreadTags : '',
})

export function useListPrefs(active = true): [ListPrefs, <K extends keyof ListPrefs>(k: K, v: ListPrefs[K]) => Promise<void>] {
  const [prefs, setPrefs] = useState(DEFAULT_PREFS)
  useEffect(() => { if (active) void api.settings().then((s) => setPrefs(readPrefs(s.plugins?.['claude-code']))).catch(() => undefined) }, [active])
  const set = useCallback(async <K extends keyof ListPrefs>(k: K, v: ListPrefs[K]) => {
    const was = prefs
    setPrefs({ ...prefs, [k]: v })
    try { await api.patchSettings(schemaPatch('claude-code', k, v)) } catch (e) { setPrefs(was); throw e }
  }, [prefs])
  return [prefs, set]
}

/** The manual project order (Project order = Manual): folder keys, kept on this computer. */
const ORDER_KEY = 'boathouse.projectOrder'
export const loadProjectOrder = (): string[] => { try { const v: unknown = JSON.parse(localStorage.getItem(ORDER_KEY) ?? '[]'); return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [] } catch { return [] } }
export const saveProjectOrder = (keys: readonly string[]): void => { try { localStorage.setItem(ORDER_KEY, JSON.stringify(keys)) } catch { /* private mode */ } }
