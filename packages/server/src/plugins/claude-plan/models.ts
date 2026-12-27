import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { DEFAULT_MODEL, type ClaudeModelList } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { offline } from '../../offline.js'
import { CLAUDE_FALLBACK, describeModel, newestOfFamily } from '../../providers/models.js'
import { cliEnv, sameModel } from './client.js'

/**
 * Which Claude models the owner's plan can run, asked of the CLI that runs them (its `initialize` answer: no prompt, no model call), so a new model shows up as soon as the CLI knows it.
 * The built-in list is added to the answer, for picking: a CLI also passes on a model id its menu does not name. It runs that model with fallback limits (2.1.307 names Opus 5.5 and gives it 1M context and 128k output; Opus 5.6 gets 200k and 32k), so what nobody picked goes by `namedModels`.
 * The last good answer is kept in the plugin's kv row: a chat's model pick must not look disconnected while a restarted server asks again, or because one ask failed.
 */
const KV = 'claudeplan:models'
const TTL_MS = 60 * 60_000
const RETRY_MS = 60_000
const ASK_MS = 10_000

interface Row { value?: unknown; resolvedModel?: unknown; displayName?: unknown; description?: unknown }
/** The id an alias row stands for when the CLI does not resolve it: "Opus 5.6" on the `opus` row is claude-opus-5-6. The version is in the name, or first in the description on a CLI whose names have none. Undefined when neither says one, or when the name does not spell the id ("Sonnet 4", "Sonnet 3.7"). */
function namedId(m: Row): string | undefined {
  if (typeof m.value !== 'string' || !/^[a-z]{3,20}$/.test(m.value)) return undefined
  const says = new RegExp(`^(?:Claude )?${m.value} (\\d{1,2})(?:\\.(\\d{1,2}))?(?!\\.?\\d)`, 'i')
  for (const text of [m.displayName, m.description]) {
    const v = typeof text === 'string' ? says.exec(text.trim()) : null
    if (v && Number(v[1]) >= (v[2] ? 4 : 5)) return `claude-${m.value}-${v[1]}${v[2] ? `-${v[2]}` : ''}`
  }
  return undefined
}

/** Full model ids in the CLI's own order, once each. An alias counts as the model it resolves to, or else the one it is named for; `[1m]` variants and rows that name no version are left out. */
export function parseModels(resp: unknown): string[] {
  const rows = (resp as { models?: unknown } | null)?.models
  if (!Array.isArray(rows)) return []
  const ids = rows.map((m: Row | null) => m && (m.resolvedModel ?? namedId(m) ?? m.value))
  return [...new Set(ids.filter((id): id is string => typeof id === 'string' && /^claude-[\w.-]{2,60}$/.test(id)))]
}

/** `listed` plus the built-in models it lacks. One that is newer than a listed model of its family goes right before it, the others last, so the CLI's order stands. */
export function withBuiltIn(listed: readonly string[]): string[] {
  const out = [...listed]
  for (const id of CLAUDE_FALLBACK) {
    if (out.some((x) => sameModel(x, id))) continue
    const older = out.findIndex((x) => !newestOfFamily(x, [id]))
    out.splice(older < 0 ? out.length : older, 0, id)
  }
  return out
}

const ask = (bin: string): Promise<string[]> => new Promise((resolve) => {
  let env: NodeJS.ProcessEnv
  try { env = cliEnv() as NodeJS.ProcessEnv } catch { return resolve([]) } // an API key in the environment: the turn itself says so
  const proc = spawn(bin, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--no-session-persistence', '--tools', '', '--setting-sources', ''], { cwd: tmpdir(), env, stdio: ['pipe', 'pipe', 'ignore'] })
  let buf = ''
  const done = (ids: string[]) => { clearTimeout(timer); try { proc.kill() } catch { /* gone */ } resolve(ids) }
  const timer = setTimeout(() => done([]), ASK_MS)
  proc.on('error', () => done([]))
  proc.on('exit', () => done([]))
  proc.stdout!.on('data', (d) => {
    buf += d
    const lines = buf.split('\n')
    buf = lines.pop()!
    for (const l of lines) {
      try { const j = JSON.parse(l); if (j.type === 'control_response' && j.response?.request_id === 'models') return done(parseModels(j.response.response)) } catch { /* not a JSON line */ }
    }
  })
  proc.stdin!.on('error', () => {})
  proc.stdin!.write(`${JSON.stringify({ type: 'control_request', request_id: 'models', request: { subtype: 'initialize' } })}\n`)
})

/** The binary as it is now: a CLI that updated itself is a new one, and is asked again at once. */
const printOf = (bin: string): string => { try { const p = fs.realpathSync(bin); return `${p}:${fs.statSync(p).mtimeMs}` } catch { return bin } }

let last: { print: string; at: number; ok: boolean } | undefined
let asking: Promise<void> | undefined
/** Ask again on the next look (a sign-in ended: another plan can have other models). */
export const forgetPlanModels = (): void => { last = undefined; asking = undefined }

/** `at` is missing from a row an older version wrote (a bare array). */
function stored(ctx: Ctx): { ids: string[]; at?: number } {
  try {
    const v = JSON.parse(kvGet(ctx.db, KV) || '[]') as unknown
    const { ids, at } = (Array.isArray(v) ? { ids: v } : v) as { ids?: unknown; at?: unknown }
    return { ids: Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string') : [], ...(typeof at === 'number' ? { at } : {}) }
  } catch { return { ids: [] } }
}

/** The models Claude Code itself named the last time it answered, without the built-in ones. Empty when it has not said. */
export const namedModels = (ctx: Ctx): string[] => (offline() ? [] : stored(ctx).ids)

/** The newest Opus Claude Code names, when that is older than the default: it would run the default with fallback limits. Else undefined (the default stays, also when Claude Code is ahead of it). Not read from what is offered: that has the built-in models too. */
export function insteadOfDefault(ctx: Ctx): string | undefined {
  const ids = namedModels(ctx)
  const own = [DEFAULT_MODEL.slice('claude-cli:'.length)]
  return ids.find((id) => newestOfFamily(id, ids) && !newestOfFamily(id, own))
}

/** The models to offer, and where they came from. The first look, and the first after the CLI changed, wait for the answer (a fraction of a second); after that the known list is served while a stale one refreshes. `fresh`: ask again now and wait. */
export async function planModels(ctx: Ctx, bin: string, fresh = false): Promise<{ ids: string[]; list: ClaudeModelList }> {
  if (offline()) return { ids: CLAUDE_FALLBACK, list: { listed: 0, builtIn: CLAUDE_FALLBACK.length } } // sealed server: never runs the owner's claude
  if (fresh) last = undefined
  const print = printOf(bin)
  const same = last?.print === print
  if (!same || Date.now() - last!.at > (last!.ok ? TTL_MS : RETRY_MS)) {
    asking ??= ask(bin).then((ids) => {
      const at = Date.now()
      if (ids.length) kvSet(ctx.db, KV, JSON.stringify({ ids, at }))
      last = { print, at, ok: ids.length > 0 }
    }).catch(() => {}).finally(() => { asking = undefined })
    if (!same) await asking
  }
  const { ids: listed, at } = stored(ctx)
  const ids = withBuiltIn(listed)
  const runs = insteadOfDefault(ctx)
  return { ids, list: { listed: listed.length, builtIn: ids.length - listed.length, ...(at ? { at } : {}), ...(last?.ok === false ? { failed: true as const } : {}), ...(runs ? { defaultRuns: describeModel('claude-cli', runs)?.label ?? runs } : {}) } }
}
