import { createContext } from 'react'
import { emit } from '../../../lib/bus'

/** Where a link or button wants the Diff view to open: a mode, then a turn or commit, then a file to scroll to. */
export interface DiffNav { mode: 'branch' | 'turn' | 'commits'; turn?: number; sha?: string; path?: string }
/** Held until the session's Diff view takes it (the view may not be mounted yet), like openFile.ts does for Files. */
const pending = new Map<string, DiffNav>()
export const requestDiffNav = (sessionId: string, nav: DiffNav): void => { pending.set(sessionId, nav); emit('code:open-diff', { sessionId }) }
export const takeDiffNav = (sessionId: string): DiffNav | undefined => { const n = pending.get(sessionId); pending.delete(sessionId); return n }

/** Opens the session's Diff view on a file: an edit row or a Changes card row. `seq` is the row's place in the log, which says what turn it belongs to. Absent = the session has no Diff view. */
export const DiffOpen = createContext<((path: string, seq: number) => void) | undefined>(undefined)

/** A commit sha in text: a bare 7-40 hex id, or the sha at the end of a forge /commit/ URL. */
export const SHA = /^[0-9a-f]{7,40}$/
export const shaOfUrl = (href: string): string | undefined => /\/commits?\/([0-9a-f]{7,40})(?:[/?#]|$)/i.exec(href)?.[1]?.toLowerCase()
