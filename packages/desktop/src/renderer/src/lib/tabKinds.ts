import { useSyncExternalStore, type ComponentType } from 'react'
import type { IconName } from '../components/icons'
import { panelLabel, type StageItem } from './stage'

/**
 * The item-kind registry: how the Stage draws and closes each kind of item. Other parts plug in by calling `registerTabKind`
 * once at module load (the last registration for a kind wins, so a richer file item can replace the built-in viewer).
 *
 *   kind       the item's `kind` ('history', 'canvas', 'file', 'pane', 'web', or your own)
 *   icon       switcher glyph: an icon name, or a function of the item
 *   Icon       a richer switcher icon (a logo) as a component of the item; `icon` stays its fallback. Call `bumpTabMeta()` when what it or `title`/`tip` read changes
 *   tip        the tab's tooltip (default: the item's hint, else its title)
 *   component  the content; rendered once per item on show (props: TabViewProps)
 *   canClose   asked before the item closes; false cancels. Default: a dirty item asks "Discard changes?"
 *   onClose    side effects after the item is gone; never blocks the close
 */
export interface TabViewProps {
  tab: StageItem
  /** This item has the focus (it drives ⌘S, ⌘L and the Ask chips). */
  focused: boolean
  /** Close this tab (runs canClose and onClose). */
  close(): void
  setTitle(title: string): void
  /** Marks unsaved edits (the default `canClose` asks). */
  setDirty(dirty: boolean): void
}
export interface TabCloseEnv {
  agents: { id: string; currentSessionId: string; name?: string; status?: string }[]
  toast(msg: string, opts?: { ms?: number; undo?: { label: string; run(): void } }): void }
export interface TabKind {
  kind: string
  icon: IconName | ((tab: StageItem) => IconName)
  Icon?: ComponentType<{ tab: StageItem; size: number }>
  tip?(tab: StageItem): string | undefined
  title?(tab: StageItem): string
  component: ComponentType<TabViewProps>
  /** A view swapped out of its tab in place (replaceItem) stays mounted a while (lib/tabKeep PARK_MAX), so swapping back is instant and keeps its scroll and panels. */
  keepReplaced?: boolean
  /** The family this kind belongs to (a plain name, e.g. one a plugin owns), or a function of the item when only some items do. Read through `scopeOf` (lib/tabScope.ts); a kind with none is general. */
  scope?: string | ((tab: StageItem) => string | undefined)
  /** What the empty pane of a split offers while an item of this kind is in it, in place of the tab picker. `search` shows the picker after all. */
  launcher?: ComponentType<{ tab: StageItem; focused: boolean; search(): void }>
  /** Esc from `target`, in another pane of this item's split: take the keyboard back and return true, else the Esc keeps its usual meaning. */
  escBack?(tab: StageItem, target: HTMLElement): boolean
  canClose?(tab: StageItem, env: TabCloseEnv): boolean | Promise<boolean>
  onClose?(tab: StageItem, env: TabCloseEnv): void | Promise<void>
}

const kinds = new Map<string, TabKind>()
export const registerTabKind = (k: TabKind): void => void kinds.set(k.kind, k)
export const tabKindOf = (kind: string): TabKind | undefined => kinds.get(kind)
export const tabKinds = (): TabKind[] => [...kinds.values()]
export const tabIcon = (tab: StageItem): IconName => { const i = kinds.get(tab.kind)?.icon; return typeof i === 'function' ? i(tab) : (i ?? 'file') }
export const tabTitle = (tab: StageItem): string => kinds.get(tab.kind)?.title?.(tab) || (tab.kind === 'pane' ? panelLabel(tab.ref) : '') || tab.title || tab.kind // a pane saved as "Sessions" reads Coding

// A kind's title, tip and Icon may read data the item does not carry (a session's engine, repo, branch). The kind calls `bumpTabMeta` when that data changes; views that show them call `useTabMeta`.
let metaVersion = 0
const metaSubs = new Set<() => void>()
export const bumpTabMeta = (): void => { metaVersion++; metaSubs.forEach((f) => f()) }
export const useTabMeta = (): number => useSyncExternalStore((f) => { metaSubs.add(f); return () => void metaSubs.delete(f) }, () => metaVersion)
export const tabTip = (tab: StageItem): string | undefined => kinds.get(tab.kind)?.tip?.(tab)
