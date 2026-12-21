import { useSyncExternalStore } from 'react'
import { currentItem, stageGet, stageSubscribe, type StageItem, type StageState } from './stage'
import { tabKindOf } from './tabKinds'

/** The scope (family) of one item, as its kind declares it (`TabKind.scope`); undefined for a general kind, an unregistered kind, or a function scope that answers nothing for this item. */
export function scopeOf(item: StageItem | undefined): string | undefined {
  const s = item ? tabKindOf(item.kind)?.scope : undefined
  return typeof s === 'function' ? s(item!) : s
}

/** The scope of the page in front: undefined when the Stage is hidden or empty. */
export const frontScope = (st: StageState): string | undefined => (st.shown ? scopeOf(currentItem(st)) : undefined)

/** `frontScope` of the live Stage, re-read when it changes. */
export const useFrontScope = (): string | undefined => useSyncExternalStore(stageSubscribe, () => frontScope(stageGet()))
