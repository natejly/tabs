import type { PluginManifest } from '../types.js'
import { mem } from '../claude-code/memory.js'
import { pauseLive } from '../cursor/run.js'
import { CODING_PAUSE_PCT, hasCodingSkill } from './gate.js'
import { grantCoding } from './skill.js'

const coding: PluginManifest = {
  id: 'coding',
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
  guide: 'Code changes go through cursor_run: headless cursor-agent -p in a fresh git worktree. Do not use tmux or an interactive CLI.',
  migrate: grantCoding,
  booted: grantCoding,
  start: (ctx) => {
    if (process.env.NODE_TEST_CONTEXT || process.argv.some((a) => a.includes('--test'))) return () => {}
    const t = setInterval(() => {
      if (mem.level() >= CODING_PAUSE_PCT) return
      for (const a of ctx.agents.list()) if (hasCodingSkill(a)) pauseLive(ctx, a.id)
    }, 15_000)
    t.unref()
    return () => clearInterval(t)
  },
}
export default coding
