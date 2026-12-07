import type { Ctx } from '../../ctx.js'
import { remoteBinPath } from '../claude-code/remoteengine.js'
import { remoteExec, shq } from '../claude-code/machines.js'
import type { HelpFlags } from './args.js'
import { parseHelp } from './cli.js'
import { FALLBACK_MODELS, parseModels, type Listed } from './models.js'

/** What a Cursor turn on another computer needs to know about that computer's `cursor-agent`: asked there once (cached), never read from this server's copy. */
export interface RemoteFacts { path?: string; help?: HelpFlags; models: Listed[] }

const TTL_MS = 10 * 60_000
const ASK_MS = 5000 // a slow computer gets the documented flags and the short model list, not a stalled turn
const memo = new Map<string, { at: number; facts: RemoteFacts }>()
export const forgetRemoteFacts = (): void => memo.clear()

const within = <T>(p: Promise<T>, ms: number): Promise<T | undefined> => Promise.race([p.catch(() => undefined), new Promise<undefined>((r) => setTimeout(() => r(undefined), ms).unref())])

export async function remoteFacts(ctx: Ctx, machineId: string): Promise<RemoteFacts> {
  const hit = memo.get(machineId)
  if (hit && Date.now() - hit.at < TTL_MS) return hit.facts
  const path = await remoteBinPath(ctx, machineId, 'cursor-agent')
  if (!path) return { models: FALLBACK_MODELS } // not cached: installing it takes effect at once
  const run = async (args: string): Promise<string> => (await remoteExec(ctx, machineId, `${shq(path)} ${args} 2>&1 </dev/null`)).stdout
  const [help, models] = await Promise.all([within(run('--help'), ASK_MS), within(run('models'), ASK_MS)])
  const listed = models ? parseModels(models) : []
  const facts: RemoteFacts = { path, ...(help?.trim() ? { help: parseHelp(help) } : {}), models: listed.length ? listed : FALLBACK_MODELS }
  if (help?.trim() && listed.length) memo.set(machineId, { at: Date.now(), facts }) // a half answer is asked again next turn
  return facts
}
