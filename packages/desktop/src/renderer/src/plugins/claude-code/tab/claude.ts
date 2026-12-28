import { CODE_BYPASS_LABEL, CODE_BYPASS_MODE, CODE_CC_MODE_HINTS, CODE_CC_MODE_LABELS, type CodeCaps, type CodeCcOptions, type CodeControl, type CodeControlRes, type CodeSession } from '@tabs/protocol'
import { useEffect, useState } from 'react'
import type { MenuEntry } from '../../../ui'
import { tabApi } from './api'
import { localeTag } from '../../../../../shared/i18n'

/** Pure pieces of Claude Code's own surfaces in the tab (controls, chips, bash mode, caps): the components render these, the tests check them. */

export const isClaude = (s: Pick<CodeSession, 'engine'>): boolean => (s.engine ?? 'claude-code') === 'claude-code'
/** A session flagged for bypass shows it even before its next start applies it (the flag is the server's; it drops the flag when the owner's switch is off). */
export const ccModeOf = (s: Pick<CodeSession, 'ccMode' | 'cc' | 'bypassPermissions'>): string => (s.bypassPermissions ? CODE_BYPASS_MODE : s.ccMode ?? s.cc?.mode ?? 'default')
export const isBypass = (s: Pick<CodeSession, 'ccMode' | 'bypassPermissions'>): boolean => !!s.bypassPermissions || s.ccMode === CODE_BYPASS_MODE
export const ccModeLabel = (m: string): string => (m === CODE_BYPASS_MODE ? CODE_BYPASS_LABEL : (CODE_CC_MODE_LABELS as Record<string, string>)[m] ?? m)
const isRunning = (s: Pick<CodeSession, 'live' | 'state'>): boolean => s.live && (s.state === 'running' || s.state === 'waiting')

/** Thinking choices: Default makes no call (there is no op that unsets it), 0 is adaptive, null turns it off. */
export const THINKING: { label: string; value?: number | null }[] = [
  { label: 'Default' }, { label: 'Adaptive', value: 0 }, { label: 'Off', value: null },
  { label: '4k tokens', value: 4096 }, { label: '16k tokens', value: 16384 }, { label: '32k tokens', value: 32768 },
]
export function thinkingLabel(cc?: CodeCcOptions): string {
  const t = cc?.thinking
  if (!t) return 'Default'
  if (t.type === 'adaptive') return 'Adaptive'
  if (t.type === 'disabled') return 'Off'
  return t.budgetTokens ? `${Math.round(t.budgetTokens / 1024)}k tokens` : 'On'
}

export interface CcMenuIn { s: Pick<CodeSession, 'ccMode' | 'cc' | 'live' | 'state' | 'bypassPermissions'>; /** undefined while loading. */ caps?: CodeCaps | null; run(c: CodeControl): void; addDir(): void }
const none = (label: string): MenuEntry => ({ label, disabled: true, onSelect: () => {} })

/** The Claude Code controls menu: each pick is one control op. */
export function ccMenu({ s, caps, run, addDir }: CcMenuIn): MenuEntry[] {
  const mode = ccModeOf(s)
  const think = thinkingLabel(s.cc)
  const style = s.cc?.outputStyle ?? caps?.outputStyle ?? 'default'
  const styles = caps?.outputStyles?.length ? caps.outputStyles : [style]
  const autoOn = s.cc?.autocompact !== undefined
  const mcp = caps?.mcp ?? []
  return [
    { label: 'Plan mode', desc: CODE_CC_MODE_HINTS.plan, checked: mode === 'plan', onSelect: () => run({ op: 'mode', value: mode === 'plan' ? 'default' : 'plan' }) }, // permissions are the Permissions menu's, beside this one
    { label: `Thinking · ${think}`, sub: THINKING.map((x) => ({ label: x.label, checked: x.label === think, ...(x.value === undefined ? { desc: "Claude Code's own setting" } : {}), onSelect: () => { if (x.value !== undefined) run({ op: 'thinking', value: x.value }) } })) },
    { label: `Output style · ${style}`, sub: styles.map((n) => ({ label: n, checked: n === style, onSelect: () => run({ op: 'outputStyle', value: n }) })) },
    { label: 'Fast mode', sub: [{ label: 'On', onSelect: () => run({ op: 'fast', value: true }) }, { label: 'Off', onSelect: () => run({ op: 'fast', value: false }) }] },
    { label: 'Auto-compact', sub: [{ label: 'On', checked: autoOn, onSelect: () => run({ op: 'autocompact', value: true }) }, { label: 'Off', onSelect: () => run({ op: 'autocompact', value: false }) }] },
    'sep',
    { label: 'Compact now', desc: 'Summarize the conversation to free context', onSelect: () => run({ op: 'compact' }) },
    ...(isRunning(s) ? [{ label: 'Run in background', desc: 'The running work carries on while you send more', onSelect: () => run({ op: 'background' }) }] : []),
    { label: 'Reload plugins', onSelect: () => run({ op: 'reloadPlugins' }) },
    { label: 'MCP servers', sub: mcp.length ? mcp.map((m): MenuEntry => ({ label: `${m.name} · ${m.status}`, sub: [
      { label: 'Reconnect', onSelect: () => run({ op: 'mcpReconnect', name: m.name }) },
      m.status === 'disabled' ? { label: 'Turn on', onSelect: () => run({ op: 'mcpToggle', name: m.name, enabled: true }) } : { label: 'Turn off', onSelect: () => run({ op: 'mcpToggle', name: m.name, enabled: false }) },
    ] })) : [none(caps === undefined ? 'Loading…' : 'None reported')] },
    { label: 'Add a folder…', onSelect: addDir },
  ]
}

/** The chip's brief word after a control answered. */
export function ccNote(r: CodeControlRes, op: CodeControl['op']): string {
  if (op === 'background' && (r.result as { moved?: boolean } | undefined)?.moved === false) return 'Nothing to move'
  return r.applied === 'now' ? 'Applied' : r.applied === 'typed' ? 'Typed in the terminal' : 'Next start'
}

/** Bash mode: `!cmd` on a Claude Code session runs the command instead of sending; null = send as usual. */
export function bashCommand(text: string, s: Pick<CodeSession, 'engine'>): string | null {
  const t = text.trim()
  if (!isClaude(s) || !t.startsWith('!')) return null
  const cmd = t.slice(1).trim()
  return cmd || null
}
export const bashLine = (r: { code: number }): string => `Ran it (exit ${r.code}); the command and its output go with your next message`

const n = (x: number): string => x.toLocaleString(localeTag())
export function contextChip(c: CodeSession['context']): { text: string; tip: string; warn: boolean } | null {
  if (!c) return null
  const pct = Math.round(c.pct)
  return { text: `${pct}% context`, tip: `${n(c.tokens)} of ${n(c.max)} tokens in the context window`, warn: pct >= 80 }
}
/** 2.5k, 323k, 1M, 70.9M: tokens in few characters. */
export function compact(x: number): string {
  if (x < 1000) return String(x)
  if (x < 10_000) return `${(x / 1000).toFixed(1).replace(/\.0$/, '')}k`
  if (Math.round(x / 1000) < 1000) return `${Math.round(x / 1000)}k`
  return `${(x / 1e6).toFixed(1).replace(/\.0$/, '')}M`
}
/** "19% \u00b7 191k / 1M" */
export const ctxLine = (c: NonNullable<CodeSession['context']>): string => `${Math.round(c.pct)}% \u00b7 ${compact(c.tokens)} / ${compact(c.max)}`

const LIMIT_KIND: Record<string, string> = { five_hour: '5-hour limit', seven_day: 'Weekly limit', seven_day_opus: 'Weekly Opus limit', seven_day_sonnet: 'Weekly Sonnet limit', overage: 'Extra usage limit' }
export function rateChip(r: CodeSession['rateLimit'], fmt: (ms: number) => string = (ms) => new Date(ms).toLocaleString(localeTag(), { weekday: 'short', hour: 'numeric', minute: '2-digit' })): { text: string; tip: string } | null {
  if (!r || r.status === 'allowed') return null
  const kind = r.kind ? (LIMIT_KIND[r.kind] ?? r.kind.replace(/_/g, ' ')) : 'Usage limit'
  return { text: r.status === 'rejected' ? 'Limit reached' : 'Near limit', tip: `${kind}${r.resetsAt ? `, resets ${fmt(r.resetsAt)}` : ''}` }
}

/** The Terminal view: Dev mode, or a session that runs in the live terminal. */
/** The terminal works outside Dev mode (owner decision Q3); the shells stay owner-only on the server. */
export const terminalAllowed = (_devMode: boolean, _s: Pick<CodeSession, 'pty'>): boolean => true
export const viewAllowed = (v: { devOnly?: boolean; id: string }, devMode: boolean, s: Pick<CodeSession, 'pty'>): boolean => !v.devOnly || (v.id === 'terminal' ? terminalAllowed(devMode, s) : devMode)

/** The model menu's list: Claude Code's own report when it has one, else the engines list; always a Default entry for Claude Code. */
export function modelChoices(engine: string, caps: CodeCaps | null | undefined, fallback: { id: string; label: string; resolved?: string }[]): { id: string; label: string; efforts?: string[]; resolved?: string }[] {
  const list = caps?.models?.length ? caps.models.map((m) => ({ id: m.id, label: m.label || m.id, ...(m.efforts?.length ? { efforts: m.efforts } : {}), ...(m.resolved ? { resolved: m.resolved } : {}) })) : fallback
  return engine === 'claude-code' && !list.some((m) => m.id === 'default') ? [{ id: 'default', label: 'Default' }, ...list] : list
}
/** A custom model line: `id` or `id | Display name`. */
export function parseCustom(line: string): { id: string; label: string } {
  const [id = '', ...rest] = line.split('|')
  const name = rest.join('|').trim()
  return { id: id.trim(), label: name || id.trim() }
}
/** The picker's list after the owner's choices: custom ids added (with their display names), hidden ones dropped (never the session's own model or Default), favorites first in the order the owner gave them. */
export function arrangeModels<T extends { id: string; label: string }>(list: T[], p: { favorites?: string[]; hidden?: string[]; custom?: string[] }, current?: string): (T | { id: string; label: string; resolved?: string })[] {
  const seen = new Set(list.map((m) => m.id))
  const stood = new Set(list.map((m) => (m.id !== 'default' && 'resolved' in m && (m.id === current || !p.hidden?.includes(m.id)) ? m.resolved : undefined))) // a typed-in id a short name already stands for would be the same row twice, unless the owner named or starred it
  const extra = (p.custom ?? []).map(parseCustom).filter((c) => c.id && !(stood.has(c.id) && c.label === c.id && !p.favorites?.includes(c.id)) && !seen.has(c.id) && seen.add(c.id))
  const all: { id: string; label: string; resolved?: string }[] = [...list, ...extra]
  const shown = all.filter((m) => !p.hidden?.includes(m.id) || m.id === current || m.id === 'default')
  const rank = (m: { id: string }) => { const i = p.favorites?.indexOf(m.id) ?? -1; return i < 0 ? Infinity : i }
  return shown.map((m, i) => ({ m, i })).sort((a, b) => (rank(a.m) === rank(b.m) ? a.i - b.i : rank(a.m) < rank(b.m) ? -1 : 1)).map((x) => x.m)
}
/** `ids` with `id` moved one place `dir` (a no-op at either end). */
export function moveId(ids: string[], id: string, dir: -1 | 1): string[] {
  const i = ids.indexOf(id), j = i + dir
  if (i < 0 || j < 0 || j >= ids.length) return ids
  const out = [...ids]; [out[i], out[j]] = [out[j]!, out[i]!]
  return out
}
/** The model id with Claude's 1M-token context variant switched on or off (`opus` <-> `opus[1m]`). */
export const withContext = (id: string, million: boolean): string => { const base = id.replace(/\[1m\]$/i, ''); return million ? `${base}[1m]` : base }
export const hasMillion = (id: string | undefined): boolean => /\[1m\]$/i.test(id ?? '')
/** The efforts the current model lists, or every effort when it lists none. */
export function effortChoices<T extends { value: string }>(all: T[], model: string | undefined, models: { id: string; efforts?: string[] }[]): T[] {
  const own = models.find((m) => m.id === (model || 'default'))?.efforts
  return own?.length ? all.filter((e) => own.includes(e.value)) : all
}

/** The session's Claude Code options in short words, for Details. */
export function ccWords(cc: CodeCcOptions | undefined): string[] {
  if (!cc) return []
  const w: string[] = []
  if (cc.thinking) w.push(`thinking ${thinkingLabel(cc).toLowerCase()}`)
  if (cc.agent) w.push(`agent ${cc.agent}`)
  if (cc.outputStyle) w.push(`style ${cc.outputStyle}`)
  if (cc.fallbackModel) w.push(`fallback ${cc.fallbackModel}`)
  if (cc.tools) w.push(cc.tools.length ? `${cc.tools.length} tools` : 'no built-in tools')
  if (cc.disallowedTools?.length) w.push(`${cc.disallowedTools.length} denied`)
  if (cc.systemPrompt) w.push(cc.systemPrompt.mode === 'replace' ? 'own system prompt' : 'appended prompt')
  if (cc.settingSources) w.push(`settings ${cc.settingSources.join('+') || 'none'}`)
  if (cc.addDirs?.length) w.push(`${cc.addDirs.length} more ${cc.addDirs.length === 1 ? 'folder' : 'folders'}`)
  if (cc.env && Object.keys(cc.env).length) w.push('env')
  if (cc.maxTurns) w.push(`${cc.maxTurns} turns max`)
  if (cc.autocompact !== undefined) w.push(cc.autocompact === 'auto' ? 'auto-compact' : `compact at ${cc.autocompact}`)
  for (const [k, word] of [['debug', 'debug'], ['sandbox', 'sandbox'], ['bare', 'bare'], ['restricted', 'restricted'], ['safeMode', 'safe mode'], ['disableSlashCommands', 'no slash commands'], ['brief', 'brief'], ['strictMcp', 'strict MCP'], ['promptSuggestions', 'suggestions'], ['forwardSubagentText', 'subagent text'], ['continueLatest', 'continued']] as const) if (cc[k]) w.push(word)
  if (cc.pluginDirs?.length) w.push(`${cc.pluginDirs.length} plugin ${cc.pluginDirs.length === 1 ? 'folder' : 'folders'}`)
  if (cc.mcpConfig) w.push('own MCP config')
  if (cc.settings) w.push('own settings file')
  return w
}

/** A running task can be stopped. */
export const taskLive = (status: string): boolean => /^(running|pending|started|in_progress)$/i.test(status)
/** "2 agents, 4 shells running": the pill names what it counts (agent runs vs background commands and the rest). */
export function runningLabel(live: { kind?: string }[]): string {
  const agents = live.filter((t) => /agent/i.test(t.kind ?? '')).length
  const shells = live.filter((t) => /bash|shell/i.test(t.kind ?? '')).length
  const other = live.length - agents - shells
  const parts = [agents && `${agents} ${agents === 1 ? 'agent' : 'agents'}`, shells && `${shells} ${shells === 1 ? 'shell' : 'shells'}`, other && `${other} ${agents || shells ? 'other' : 'task'}${agents || shells || other === 1 ? '' : 's'}`].filter(Boolean)
  return `${parts.join(', ')} running`
}

/** What Claude Code reports for the session: the record's copy at once, then the route's answer once `on` (a menu or panel opened). */
export function useCaps(s: Pick<CodeSession, 'id' | 'caps' | 'engine'>, on: boolean): CodeCaps | null | undefined {
  const [caps, setCaps] = useState<CodeCaps | null | undefined>(s.caps)
  useEffect(() => { setCaps(s.caps) }, [s.id]) // eslint-disable-line react-hooks/exhaustive-deps -- a new session starts from its own copy
  useEffect(() => {
    if (!on || !isClaude(s)) return
    let dead = false
    void tabApi.caps(s.id).then((c) => { if (!dead) setCaps(c) }, () => { if (!dead) setCaps((c) => c ?? null) })
    return () => { dead = true }
  }, [on, s.id]) // eslint-disable-line react-hooks/exhaustive-deps -- engine is fixed per session
  return caps
}
