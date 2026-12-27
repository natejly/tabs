import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { offline } from '../../offline.js'
import { CLAUDE_FALLBACK } from '../../providers/models.js'
import { cliEnv } from './client.js'

/**
 * Which Claude models the owner's plan can run, asked of the CLI that runs them (its `initialize` answer: no prompt, no model call), so a new model shows up as soon as the CLI knows it.
 * The last good answer is kept in the plugin's kv row: a chat's model pick must not look disconnected while a restarted server asks again, or because one ask failed.
 */
const KV = 'claudeplan:models'
const TTL_MS = 60 * 60_000
const RETRY_MS = 60_000
const ASK_MS = 10_000

/** Full model ids in the CLI's own order, once each. An alias counts as the model it resolves to; `[1m]` variants and rows an older CLI does not resolve are left out. */
export function parseModels(resp: unknown): string[] {
  const rows = (resp as { models?: unknown } | null)?.models
  if (!Array.isArray(rows)) return []
  const ids = rows.map((m: { value?: unknown; resolvedModel?: unknown } | null) => m?.resolvedModel ?? m?.value)
  return [...new Set(ids.filter((id): id is string => typeof id === 'string' && /^claude-[\w.-]{2,60}$/.test(id)))]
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

const stored = (ctx: Ctx): string[] => { try { const v: unknown = JSON.parse(kvGet(ctx.db, KV) || '[]'); return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [] } catch { return [] } }

/** The first look, and the first after the CLI changed, wait for the answer (a fraction of a second); after that the known list is served while a stale one refreshes. */
export async function planModels(ctx: Ctx, bin: string): Promise<string[]> {
  if (offline()) return CLAUDE_FALLBACK // sealed server: never runs the owner's claude
  const print = printOf(bin)
  const same = last?.print === print
  if (!same || Date.now() - last!.at > (last!.ok ? TTL_MS : RETRY_MS)) {
    asking ??= ask(bin).then((ids) => {
      if (ids.length) kvSet(ctx.db, KV, JSON.stringify(ids))
      last = { print, at: Date.now(), ok: ids.length > 0 }
    }).catch(() => {}).finally(() => { asking = undefined })
    if (!same) await asking
  }
  const known = stored(ctx)
  return known.length ? known : CLAUDE_FALLBACK
}
