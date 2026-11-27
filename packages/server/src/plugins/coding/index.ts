import type { PluginManifest } from '../types.js'
import { mem } from '../claude-code/memory.js'
import { pauseLive, resumeLive } from '../cursor/run.js'
import { pauseLive as pauseCodex, resumeLive as resumeCodex } from '../codex/run.js'
import { wakeFailed } from '../../errors.js'
import { uid } from '../../util.js'
import type { Ctx } from '../../ctx.js'
import { CODING_FREE_PCT, CODING_PAUSE_PCT, hasCodingSkill } from './gate.js'
import { grantCoding } from './skill.js'

/** One memory sweep: SIGSTOP below the pause level, SIGCONT once it is back above the start level; the Bot hears about each change. */
export function sweep(ctx: Ctx, level: number): void {
  const tell = (agentId: string, what: string): void => {
    try { void Promise.resolve(ctx.loop.sendPrompt({ agentId, messageId: uid(), text: `[Boathouse] ${what}`, initiator: 'agent', hidden: true, queue: true })).catch((e) => wakeFailed(ctx, agentId, 'Coding memory note', e)) } catch { /* no loop (tests) */ }
  }
  for (const a of ctx.agents.list()) {
    if (!hasCodingSkill(a)) continue
    if (level < CODING_PAUSE_PCT) {
      const c = pauseLive(ctx, a.id), x = pauseCodex(ctx, a.id) // both: no short-circuit
      if (c || x) tell(a.id, `Paused your running coding job: only ${Math.round(level)}% memory is free. It continues on its own when memory recovers.`)
    } else if (level >= CODING_FREE_PCT) {
      const c = resumeLive(ctx, a.id), x = resumeCodex(ctx, a.id)
      if (c || x) tell(a.id, 'Memory recovered: your paused coding job is running again.')
    }
  }
}

const coding: PluginManifest = {
  id: 'coding',
  capabilities: ['gate'],
  name: 'Coding',
  icon: 'code',
  version: '1.0.0',
  description: 'Headless coding runs in git worktrees',
  tools: [],
  hot: [],
  outbound: [],
  defaultEnabled: false,
  hidden: true,
  suggestable: false,
  migrate: grantCoding,
  booted: grantCoding,
  start: (ctx) => {
    if (process.env.NODE_TEST_CONTEXT || process.argv.some((a) => a.includes('--test'))) return () => {}
    const t = setInterval(() => sweep(ctx, mem.level()), 15_000)
    t.unref()
    return () => clearInterval(t)
  },
  // A memory-paused (SIGSTOPped) run ignores the SIGTERM that the cursor/codex halt sends until it is continued: continue it so Stop all lands now. Those plugins count the stops.
  haltAgent: (ctx, agentId) => { resumeLive(ctx, agentId); resumeCodex(ctx, agentId); return 0 },
  halt: (ctx) => { for (const a of ctx.agents.list()) { resumeLive(ctx, a.id); resumeCodex(ctx, a.id) } return 0 },
}
export default coding
