import type { ComponentType } from 'react'
import type { CodeSession } from '@boathouse/protocol'

/** Extension points of the coding tab. Later PRs register here instead of editing the tab shell. */
export interface TabCtx { session: CodeSession }
export interface TabAction { id: string; label: string; /** Lower sorts first. */ order?: number; show?(c: TabCtx): boolean; run(c: TabCtx): void | Promise<void>; /** A header action that draws itself (the git split button) instead of a plain button; `run` is then unused. */ Component?: ComponentType<TabCtx> }
export interface TabView { id: 'diff' | 'terminal' | 'files' | 'review'; label: string; /** Shown (header button, direct open) only in Dev mode. */ devOnly?: boolean; Component: ComponentType<TabCtx> }

export const headerActions: TabAction[] = []
export const composerActions: TabAction[] = []
export const secondaryViews: TabView[] = []

const add = <T extends { id: string }>(list: T[], x: T): void => void (list.some((o) => o.id === x.id) ? (list[list.findIndex((o) => o.id === x.id)] = x) : list.push(x))
export const registerHeaderAction = (a: TabAction): void => add(headerActions, a)
export const registerComposerAction = (a: TabAction): void => add(composerActions, a)
export const registerSecondaryView = (v: TabView): void => add(secondaryViews, v)
