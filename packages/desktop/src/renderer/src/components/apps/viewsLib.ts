import type { AppRow } from '@boathouse/protocol'
import type { ComponentType } from 'react'

/** `setting` is the registry id a view puts on its first section when it is mounted outside the app detail page. */
export type AppView = ComponentType<{ plugin: AppRow; onChanged(): void; reconnect?: string; setting?: string }> & { showWhenNotReady?: boolean }

/** Apps whose settings live in a Settings section of their own (one home); their detail page links there instead of repeating them. */
export const MOVED_APP_VIEWS: Record<string, { page: string; label: string }> = {
  notify: { page: 'notifications', label: 'Notifications' },
  briefings: { page: 'connections', label: 'Meetings' },
  'boathouse-browser': { page: 'browser', label: 'Browser' },
  backup: { page: 'data', label: 'Backup & storage' },
  librarybackup: { page: 'data', label: 'Backup & storage' },
  cloudsync: { page: 'data', label: 'Backup & storage' },
  vault: { page: 'safety', label: 'Safety' },
}
export type AppMod = { appView: AppView; showWhenNotReady?: boolean }

/** Pure (no import.meta.glob, so node tests can load it): turn a `../../plugins/<id>/app.tsx` module record into views keyed by plugin id, plus the ids that also render when the app is not ready. */
export function collectAppViews(mods: Record<string, AppMod>): { views: Record<string, AppView>; whenNotReady: Set<string> } {
  const views: Record<string, AppView> = {}
  const whenNotReady = new Set<string>()
  for (const [path, m] of Object.entries(mods)) {
    const id = /plugins\/([^/]+)\/app\.tsx$/.exec(path)?.[1]
    if (!id) continue
    views[id] = m.appView
    if (m.showWhenNotReady) whenNotReady.add(id)
  }
  return { views, whenNotReady }
}
