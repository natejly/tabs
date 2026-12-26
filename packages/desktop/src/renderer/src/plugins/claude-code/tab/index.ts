import type { ComponentType } from 'react'
import type { CodeSession } from '@boathouse/protocol'

/** Extension points of the coding tab. Later PRs register here instead of editing the tab shell. */
export interface TabCtx { session: CodeSession; /** Marks the view's tab as holding unsaved edits (closing it then asks). Absent where the view is not a tab. */ setDirty?(dirty: boolean): void }
export interface TabAction { id: string; label: string; /** Lower sorts first. */ order?: number; show?(c: TabCtx): boolean; run(c: TabCtx): void | Promise<void>; }
export interface TabView { id: 'diff' | 'guide' | 'terminal' | 'files' | 'pr'; label: string; /** Shown (header button, direct open) only in Dev mode; the Terminal is open to everyone (claude.ts viewAllowed). */ devOnly?: boolean; Component: ComponentType<TabCtx> }

export const composerActions: TabAction[] = []
export const secondaryViews: TabView[] = []

const add = <T extends { id: string }>(list: T[], x: T): void => void (list.some((o) => o.id === x.id) ? (list[list.findIndex((o) => o.id === x.id)] = x) : list.push(x))
export const registerComposerAction = (a: TabAction): void => add(composerActions, a)
export const registerSecondaryView = (v: TabView): void => add(secondaryViews, v)
