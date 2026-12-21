import type { Principal } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
/** The part of an owner shell this module drives (shell.ts's OwnerShell fits; it is not imported so the shell registry keeps its short list of readers). */
interface OwnerShell { pty?: { resize(cols: number, rows: number): void } }

/**
 * Shared owner terminals (T3's terminal-files-22): several clients on one pty, one grid size, one viewer that answers terminal queries,
 * and read-only watchers. Off by default: without the owner's "Share terminals with a paired phone" switch only the owner principal reaches a shell (viewroutes.ts).
 * `operate` is this server's terminal-operate scope: the owner always has it; a paired phone has it only with the second switch.
 */
export type Role = 'operate' | 'watch'
export interface Size { cols: number; rows: number }
export interface Viewer { role: Role; size?: Size; send(o: object): void }

const set = (ctx: Ctx, k: string) => ctx.settings.pluginSetting('claude-code', k) === true

/** The owner may always operate; a paired, unrevoked iPhone watches once sharing is on, and operates only with the operate switch too. */
export function shareRole(ctx: Ctx, p: Principal | undefined): Role | null {
  if (p?.kind === 'owner') return 'operate'
  if (!set(ctx, 'sharedTerminals') || p?.kind !== 'device') return null
  const row = ctx.store<{ platform: string; revokedAt?: number }>('devices').get(p.deviceId)
  if (row?.platform !== 'ios' || row.revokedAt) return null
  return set(ctx, 'sharedTerminalsOperate') ? 'operate' : 'watch'
}

/** One pty, many windows: the grid every operating viewer can show whole (the smallest width and height), as T3 shares one size. */
export function sharedGrid(sizes: Size[]): Size | null {
  if (!sizes.length) return null
  return { cols: Math.min(...sizes.map((s) => s.cols)), rows: Math.min(...sizes.map((s) => s.rows)) }
}

/** What xterm sends by itself in answer to a query in the output (cursor position, attributes, colours): only one viewer's answers may reach the shell. */
// eslint-disable-next-line no-control-regex
const REPORT = /^(?:\x1b\[[?>]?[\d;]*[cRnt]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1bP[^\x1b]*\x1b\\)+$/
export const isReport = (d: string): boolean => REPORT.test(d)

const views = new WeakMap<OwnerShell, Set<Viewer>>()
const of = (sh: OwnerShell): Set<Viewer> => views.get(sh) ?? (views.set(sh, new Set()), views.get(sh)!)
const operators = (sh: OwnerShell): Viewer[] => [...of(sh)].filter((v) => v.role === 'operate')
/** The viewer that answers terminal queries: the longest-connected operator. */
export const leader = (sh: OwnerShell): Viewer | undefined => operators(sh)[0]

/** Tell everyone the grid and who answers; the pty takes the shared size. Called after any join, leave or resize. */
function settle(sh: OwnerShell, was?: Viewer): void {
  const g = sharedGrid(operators(sh).flatMap((v) => (v.size ? [v.size] : [])))
  if (g) { sh.pty?.resize(g.cols, g.rows); if (operators(sh).length > 1) for (const v of of(sh)) v.send({ t: 'size', ...g }) }
  const l = leader(sh)
  if (l !== was) for (const v of of(sh)) v.send({ t: 'answers', on: v === l })
}
export function join(sh: OwnerShell, v: Viewer): void { const was = leader(sh); of(sh).add(v); settle(sh, was); v.send({ t: 'answers', on: leader(sh) === v }) }
export function leave(sh: OwnerShell, v: Viewer): void { const was = leader(sh); of(sh).delete(v); settle(sh, was === v ? undefined : was) }
export function resized(sh: OwnerShell, v: Viewer, s: Size): void { v.size = s; settle(sh, leader(sh)) }
/** Input from a viewer: watchers type nothing, and only the leader's automatic query answers pass. */
export const mayType = (sh: OwnerShell, v: Viewer, d: string): boolean => v.role === 'operate' && (!isReport(d) || leader(sh) === v)
