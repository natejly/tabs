import type { ComponentType } from 'react'
import type { IconName } from '../components/icons'
import type { WbTab } from './workbench'

/**
 * The tab-kind registry: how the workbench draws and closes each kind of tab. Other parts plug in by calling `registerTabKind`
 * once at module load (the last registration for a kind wins, so a richer file tab can replace the built-in viewer).
 *
 *   kind       the tab's `kind` ('thread', 'canvas', 'file', 'preview', or your own)
 *   icon       strip and pane-header glyph: an icon name, or a function of the tab
 *   component  the content; rendered once per tab shown in a pane (props: TabViewProps)
 *   canClose   asked before the tab closes; false cancels. Default: a dirty tab asks "Discard changes?"
 *   onClose    side effects after the tab is gone (a thread archives itself); never blocks the close
 */
export interface TabViewProps {
  tab: WbTab
  /** This pane has the focus (it drives ⌘T, ⌘N, ⌘S and the Ask chips). */
  focused: boolean
  /** The only pane on screen: no pane header. */
  solo: boolean
  /** Close this tab (runs canClose and onClose). */
  close(): void
  setTitle(title: string): void
  /** Shows the unsaved dot in the strip. */
  setDirty(dirty: boolean): void
}
export interface TabCloseEnv {
  /** Bots with their open thread. */
  agents: { id: string; currentSessionId: string }[]
  toast(msg: string, opts?: { ms?: number; undo?: { label: string; run(): void } }): void }
export interface TabKind {
  kind: string
  icon: IconName | ((tab: WbTab) => IconName)
  title?(tab: WbTab): string
  /** A few characters drawn on the strip tab (a compare thread wears "vs"). */
  badge?(tab: WbTab): string | undefined
  component: ComponentType<TabViewProps>
  canClose?(tab: WbTab, env: TabCloseEnv): boolean | Promise<boolean>
  onClose?(tab: WbTab, env: TabCloseEnv): void | Promise<void>
}

const kinds = new Map<string, TabKind>()
export const registerTabKind = (k: TabKind): void => void kinds.set(k.kind, k)
export const tabKindOf = (kind: string): TabKind | undefined => kinds.get(kind)
export const tabKinds = (): TabKind[] => [...kinds.values()]
export const tabIcon = (tab: WbTab): IconName => { const i = kinds.get(tab.kind)?.icon; return typeof i === 'function' ? i(tab) : (i ?? 'file') }
export const tabBadge = (tab: WbTab): string | undefined => kinds.get(tab.kind)?.badge?.(tab)
export const tabTitle = (tab: WbTab): string => kinds.get(tab.kind)?.title?.(tab) || tab.title || tab.kind
