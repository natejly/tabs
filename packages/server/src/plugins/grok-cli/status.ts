import type { PlanWindow, GrokStatus } from '@boathouse/protocol'
import { parseCliLimits } from '../usage/cliLimits.js'
import type { Ctx } from '../../ctx.js'
import { setCliChatStatus } from '../../providers/keys.js'
import { engineChanged } from '../claude-code/clistate.js'
import { forgetGrokLookup, grokVersion, NOT_INSTALLED, resolveGrok, runGrok, SIGNED_OUT } from './cli.js'
import { FALLBACK_MODELS, parseModels, type Listed } from './models.js'

interface Raw { at: number; installed: boolean; version?: string; path?: string; signedIn?: boolean; account?: string; windows?: PlanWindow[]; models?: Listed[]; error?: string }
const TTL = 60_000
let raw: Raw | undefined
let refreshing: Promise<void> | undefined
export const resetStatus = (): void => { raw = undefined; refreshing = undefined; forgetGrokLookup(); engineChanged() }

/** What `grok whoami` printed: signed out ("Not logged in", "run grok login"), or "✓ Logged in as <email>". */
export const SIGNED_OUT_TEXT = /not\s+(logged|signed)\s+in|log\s*in\s+required|please\s+(log|sign)\s*in|unauthenticated|run\s+`?grok login/i
export function readStatus(out: string): { signedIn: boolean; account?: string } {
  const t = out.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
  if (SIGNED_OUT_TEXT.test(t)) return { signedIn: false }
  const account = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/.exec(t)?.[0]
  return { signedIn: true, ...(account ? { account } : {}) }
}

/** Read-only: `--version`, `whoami`, and (signed in) the model list. No model call is made. Never reads the CLI's credentials. */
async function probe(): Promise<Raw> {
  const bin = resolveGrok()
  if (!bin) return { at: Date.now(), installed: false }
  const version = await grokVersion(bin)
  const base = { at: Date.now(), installed: true, path: bin, ...(version ? { version } : {}) }
  if (!version) return { ...base, error: 'The grok CLI is installed but did not answer `grok --version`.' }
  const who = await runGrok(bin, ['whoami'])
  const text = who.out + who.err
  const s = readStatus(text)
  if (!s.signedIn) return { ...base, signedIn: false }
  if (who.failed) return { ...base, error: (text.trim().split('\n')[0] || 'The grok CLI did not answer `grok whoami`.').slice(0, 200) }
  const models = parseModels((await runGrok(bin, ['models'])).out)
  const windows = parseCliLimits(text) // unverified: the CLI documents no usage readout, so this only fires when its status text carries a percentage line
  return { ...base, signedIn: true, ...(s.account ? { account: s.account } : {}), ...(windows.length ? { windows } : {}), models: models.length ? models : FALLBACK_MODELS }
}

function derive(ctx: Ctx, r: Raw | undefined): GrokStatus {
  const base = { enabled: !ctx.plugins.isOff('grok-cli'), models: [] as GrokStatus['models'] }
  if (!r) return { state: 'ready', ...base } // not looked at yet
  const more = { ...(r.version ? { version: r.version } : {}), ...(r.path ? { path: r.path } : {}) }
  if (!r.installed) return { state: 'not_installed', hint: NOT_INSTALLED, ...base }
  if (r.error) return { state: 'error', hint: r.error, ...more, ...base }
  if (!r.signedIn) return { state: 'signed_out', hint: SIGNED_OUT, ...more, ...base }
  return { state: 'ready', ...more, ...(r.account ? { account: r.account } : {}), ...(r.windows?.length ? { windows: r.windows } : {}), ...base, models: r.models ?? FALLBACK_MODELS }
}

const refresh = (): Promise<void> => (refreshing ??= probe().then((r) => { raw = r }).catch(() => {}).finally(() => { refreshing = undefined }))
/** Cached 60 s; a stale value is returned while a refresh runs, so only the first call waits. */
export async function grokStatus(ctx: Ctx, fresh = false): Promise<GrokStatus> {
  if (fresh || !raw) { if (fresh) raw = undefined; await refresh() } else if (Date.now() - raw.at > TTL) void refresh()
  return derive(ctx, raw)
}
setCliChatStatus('grok', (ctx) => grokStatus(ctx)) // the chat-model rows read this through providers/keys.ts
