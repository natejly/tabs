import fs from 'node:fs'
import path from 'node:path'
import type { Query } from '@anthropic-ai/claude-agent-sdk'
import { CODE_CC_MODES, type CodeCcMode, type CodeControl, type CodeControlRes } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { HttpError, errMsg } from '../../util.js'
import { capsFor, discoverLive } from './caps.js'
import { closeIdle, liveQuery, livePty, note, steer, timing } from './runner.js'
import { runningTasks } from './sdkmsgs.js'
import { BYPASS, auditMode, bypassProblem } from './bypass.js'
import { save } from './save.js'
import { secretDest } from './secretpaths.js'
import { sessions, type Rec } from './store.js'

/**
 * Mid-session controls, one entry for the owner's route, the Bot's code_control tool and the tab.
 *  - SDK session: the Query control call (setPermissionMode, setMaxThinkingTokens, applyFlagSettings, backgroundTasks, stopTask, toggle/reconnect MCP, reloadPlugins).
 *  - Live terminal: the keys a person would press (Shift+Tab, Ctrl+B, a typed slash command), or a 409 that says why there is no equivalent (Tabs has no control channel into the TUI).
 *  - Not running: mode, thinking and output style are kept for the next start; the rest needs a running session.
 */
type Ctl = Query & { setPermissionMode?: (m: string) => Promise<void>; setMaxThinkingTokens?: (n: number | null) => Promise<void>; applyFlagSettings?: (s: Record<string, unknown>) => Promise<void>; backgroundTasks?: (id?: string) => Promise<boolean>; stopTask?: (id: string) => Promise<void>; toggleMcpServer?: (n: string, on: boolean) => Promise<void>; reconnectMcpServer?: (n: string) => Promise<void>; reloadPlugins?: () => Promise<unknown> }

/** Shift+Tab cycles these in the TUI (bypass and auto are never enabled, so they are not in the cycle). */
export const PTY_CYCLE: CodeCcMode[] = ['default', 'acceptEdits', 'plan']
/** Why a control has no live-terminal equivalent. */
export const PTY_NO: Partial<Record<CodeControl['op'], string>> = {
  thinking: 'The live terminal sets thinking when it starts; set effort instead, or change it for the next start.',
  stopTask: 'Stop background tasks in the Terminal view (the task list there is interactive).',
  mcpToggle: 'Turn MCP servers on or off with /mcp in the Terminal view.',
  mcpReconnect: 'Reconnect MCP servers with /mcp in the Terminal view.',
  autocompact: 'Change auto-compact with /config in the Terminal view, or for the next start.',
}
/** What a Bot may do through code_control: nothing that widens what the session may do on its own. */
export const BOT_OPS = new Set<CodeControl['op']>(['mode', 'thinking', 'outputStyle', 'compact', 'background', 'stopTask', 'refreshCaps', 'reloadPlugins'])

/** Every control but bypass, which toBypass handles. */
type PlainControl = Exclude<CodeControl, { op: 'mode' }> | { op: 'mode'; value: CodeCcMode }

const typeInto = async (write: (d: string) => void, text: string): Promise<void> => { write(text); await new Promise((r) => setTimeout(r, timing.submitMs)); write('\r') }
const keep = (ctx: Ctx, s: Rec): void => save(ctx, s, true)

export async function control(ctx: Ctx, id: string, c: CodeControl, by: 'owner' | 'bot' = 'owner'): Promise<CodeControlRes> {
  if (c.op === 'mode' && c.value === BYPASS) return toBypass(ctx, id, by)
  const r = await apply(ctx, id, c as PlainControl, by)
  if (c.op === 'mode') { // any other mode that took ends bypass (the switch already happened live or is kept for the next start)
    const s = liveQuery(ctx, id)?.rec ?? sessions(ctx).get(id)
    if (s?.bypassPermissions) { delete s.bypassPermissions; keep(ctx, s); auditMode(ctx, s, c.value, by) }
  }
  return r
}

/** Into bypassPermissions: only behind the owner's switch (bypass.ts). Live only in a process started with allowDangerouslySkipPermissions; otherwise kept for the next start (an idle session is closed now so its next message is that start). */
async function toBypass(ctx: Ctx, id: string, by: 'owner' | 'bot'): Promise<CodeControlRes> {
  const live = liveQuery(ctx, id)
  const s = live?.rec ?? sessions(ctx).get(id)
  if (!s) throw new HttpError(404, 'No such session')
  const why = bypassProblem(ctx, s)
  if (why) throw new HttpError(400, why)
  if (!s.bypassPermissions) { s.bypassPermissions = true; auditMode(ctx, s, BYPASS, by) }
  if (live && !live.pty && live.bypassOk) {
    try { await (live.query as Ctl).setPermissionMode?.(BYPASS) } catch (e) { throw new HttpError(400, errMsg(e)) }
    s.ccMode = BYPASS
    keep(ctx, s)
    return { ok: true, applied: 'now' }
  }
  keep(ctx, s)
  if (live) closeIdle(ctx, id)
  return { ok: true, applied: 'next-start' }
}

/**
 * Untrusted content is about to reach a bypass session (a tainted turn's message): it leaves bypass first, so its commands ask again.
 * A live terminal has no reliable key for that (Shift+Tab's cycle depends on how it started), so the message is refused there instead.
 */
export async function dropBypass(ctx: Ctx, s: Rec, why: string, by: string): Promise<void> {
  if (!s.bypassPermissions) return
  const live = liveQuery(ctx, s.id)
  if (live?.pty) throw new HttpError(409, 'Not sent: this session runs in bypass-permissions mode in a live terminal and this turn read untrusted content. Ask the owner to switch it to Normal (or stop it) first.')
  if (live) { await (live.query as Ctl).setPermissionMode?.('default').catch(() => {}); s.ccMode = 'default' }
  delete s.bypassPermissions
  keep(ctx, s)
  note(ctx, s, `Left bypass-permissions mode: ${why}`)
  auditMode(ctx, s, 'default', by, why)
}

/** The owner turned the switch off: every session flagged for bypass leaves it now (a live SDK process is switched to Normal; a live terminal keeps its mode until it closes, and says so). */
export async function endBypassAll(ctx: Ctx): Promise<void> {
  for (const r of sessions(ctx).list()) {
    if (!r.bypassPermissions) continue
    const live = liveQuery(ctx, r.id)
    const s = live?.rec ?? r
    if (live && !live.pty) { await (live.query as Ctl).setPermissionMode?.('default').catch(() => {}); s.ccMode = 'default' }
    delete s.bypassPermissions
    keep(ctx, s)
    note(ctx, s, live?.pty ? 'The owner turned bypass-permissions off: this live terminal keeps its mode until it closes; it starts in Normal mode next time.' : 'The owner turned bypass-permissions off: this session runs in Normal mode now.')
    auditMode(ctx, s, 'default', 'owner', 'setting turned off')
  }
}

async function apply(ctx: Ctx, id: string, c: PlainControl, by: 'owner' | 'bot'): Promise<CodeControlRes> {
  const live = liveQuery(ctx, id)
  const s = live?.rec ?? sessions(ctx).get(id)
  if (!s) throw new HttpError(404, 'No such session')
  if ((s.engine ?? 'claude-code') !== 'claude-code') throw new HttpError(409, 'These controls are Claude Code\'s; this session runs on another engine')
  if (by === 'bot' && !BOT_OPS.has(c.op)) throw new HttpError(403, `Only the owner can ${c.op === 'addDir' ? 'add a folder to' : `use ${c.op} on`} a session`)
  if (c.op === 'mode' && !(CODE_CC_MODES as readonly string[]).includes(c.value)) throw new HttpError(400, `Mode ${String(c.value)} is not one Tabs runs: auto approves without your cards`)
  if (by === 'bot' && c.op === 'mode' && c.value === 'acceptEdits') throw new HttpError(403, 'Only the owner can let Claude Code accept edits on its own')
  if (c.op === 'addDir') checkDir(ctx, c.value)
  if (c.op === 'outputStyle' && !/^[\w .-]{1,60}$/.test(c.value)) throw new HttpError(400, 'Not an output style name')
  if (c.op === 'refreshCaps') return { ok: true, applied: 'now', result: await capsFor(ctx, id) }
  const cc = (s.cc ??= {})
  if (!live) { // kept for the next start
    if (c.op === 'mode') cc.mode = c.value
    else if (c.op === 'thinking') cc.thinking = c.value === null ? { type: 'disabled' } : c.value === 0 ? { type: 'adaptive' } : { type: 'enabled', budgetTokens: Math.max(1024, c.value) }
    else if (c.op === 'outputStyle') cc.outputStyle = c.value
    else if (c.op === 'autocompact') cc.autocompact = c.value ? 'auto' : undefined
    else if (c.op === 'addDir') cc.addDirs = [...new Set([...(cc.addDirs ?? []), c.value])]
    else throw new HttpError(409, 'The session is not running; resume it first')
    keep(ctx, s)
    return { ok: true, applied: 'next-start' }
  }
  if (live.pty) return ptyControl(ctx, s, c)
  const q = live.query as Ctl
  const need = <K extends keyof Ctl>(k: K): NonNullable<Ctl[K]> => { const f = q[k]; if (typeof f !== 'function') throw new HttpError(409, `This Claude Code version has no ${String(k)}`); return (f as (...a: never[]) => unknown).bind(q) as NonNullable<Ctl[K]> }
  try {
    switch (c.op) {
      case 'mode': await need('setPermissionMode')(c.value); s.ccMode = cc.mode = c.value; break
      case 'thinking': await need('setMaxThinkingTokens')(c.value); cc.thinking = c.value === null ? { type: 'disabled' } : c.value === 0 ? { type: 'adaptive' } : { type: 'enabled', budgetTokens: c.value }; break
      case 'outputStyle': await need('applyFlagSettings')({ outputStyle: c.value }); cc.outputStyle = c.value; break
      case 'fast': await need('applyFlagSettings')({ fastMode: c.value }); break
      case 'autocompact': await need('applyFlagSettings')({ autoCompactEnabled: c.value }); cc.autocompact = c.value ? 'auto' : undefined; break
      case 'compact': await steer(ctx, id, '/compact', 'next'); break
      case 'background': return { ok: true, applied: 'now', result: { moved: await need('backgroundTasks')(c.value) } }
      case 'stopTask': {
        const task = s.tasks?.find((t) => t.id === c.value)
        if (!task) throw new HttpError(404, 'This session has no such background task')
        if (runningTasks(s).includes(task)) await need('stopTask')(c.value) // one that ended first needs no call
        break
      }
      case 'mcpToggle': await need('toggleMcpServer')(c.name, c.enabled); void discoverLive(ctx, s, q); break
      case 'mcpReconnect': await need('reconnectMcpServer')(c.name); void discoverLive(ctx, s, q); break
      case 'reloadPlugins': await need('reloadPlugins')(); void discoverLive(ctx, s, q); break
      case 'addDir': { // no live call adds a folder: the next process start passes it (an idle session is closed now so its next message is that start)
        cc.addDirs = [...new Set([...(cc.addDirs ?? []), c.value])]
        keep(ctx, s)
        closeIdle(ctx, id)
        return { ok: true, applied: 'next-start' }
      }
    }
  } catch (e) { if (e instanceof HttpError) throw e; throw new HttpError(400, errMsg(e)) }
  keep(ctx, s)
  return { ok: true, applied: 'now' }
}

async function ptyControl(ctx: Ctx, s: Rec, c: PlainControl): Promise<CodeControlRes> {
  const pty = livePty(ctx, s.id)
  if (!pty) throw new HttpError(409, 'The session is not running')
  const w = (d: string) => pty.write(d)
  const cc = (s.cc ??= {})
  switch (c.op) {
    case 'mode': {
      const from = PTY_CYCLE.indexOf((s.ccMode ?? cc.mode ?? 'default') as CodeCcMode)
      const to = PTY_CYCLE.indexOf(c.value)
      if (from < 0 || to < 0) throw new HttpError(409, `The live terminal cycles Normal, Accept edits and Plan mode with Shift+Tab; ${to < 0 ? `"${c.value}" is not in that cycle, so set it for the next start` : `it is in ${s.ccMode} now, so switch in the Terminal view`}`)
      w('\x1b[Z'.repeat((to - from + PTY_CYCLE.length) % PTY_CYCLE.length)) // Shift+Tab; the next hook's permission_mode corrects any drift
      s.ccMode = cc.mode = c.value
      break
    }
    case 'outputStyle': await typeInto(w, `/output-style ${c.value}`); cc.outputStyle = c.value; break
    case 'fast': await typeInto(w, '/fast'); break
    case 'compact': await typeInto(w, '/compact'); break
    case 'reloadPlugins': await typeInto(w, '/reload-plugins'); break
    case 'background': w('\x02'); break // Ctrl+B: the TUI's own "run in background"
    case 'addDir': await typeInto(w, `/add-dir ${c.value}`); cc.addDirs = [...new Set([...(cc.addDirs ?? []), c.value])]; break
    default: throw new HttpError(409, PTY_NO[c.op] ?? 'There is no way to do that in the live terminal from Tabs')
  }
  keep(ctx, s)
  return { ok: true, applied: 'typed' }
}

/** A folder the owner adds: absolute, there, and not one that holds credentials. */
function checkDir(ctx: Ctx, p: string): void {
  if (!path.isAbsolute(p)) throw new HttpError(400, 'Give the folder as an absolute path')
  if (!fs.statSync(p, { throwIfNoEntry: false })?.isDirectory()) throw new HttpError(400, `Folder not found: ${p}`)
  const secret = secretDest(ctx.cfg.dataRoot, p)
  if (secret) throw new HttpError(400, `That folder holds credentials (${secret})`)
}
