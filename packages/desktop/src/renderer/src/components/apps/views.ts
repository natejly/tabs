import type { AppRow } from '@boathouse/protocol'
import type { ComponentType } from 'react'

type AppView = ComponentType<{ plugin: AppRow; onChanged(): void; reconnect?: string }> & { showWhenNotReady?: boolean }
type AppMod = { appView: AppView; showWhenNotReady?: boolean }

/** Pure: turn a `../../plugins/<id>/app.tsx` module record into views keyed by plugin id, plus the ids that also render when the app is not ready. */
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

const found = collectAppViews(import.meta.glob<AppMod>('../../plugins/*/app.tsx', { eager: true }))

/** Per-app detail views, keyed by plugin id: plugins/<id>/app.tsx exports `appView`. AppDetail renders one above the generic tool list when present. No edit here to add one. */
export const appViews: Record<string, AppView> = found.views

/** Views that also render when the app is not ready (e.g. no account signed in yet, so the owner can add one): `showWhenNotReady` in app.tsx. */
export const viewsWhenNotReady = found.whenNotReady
