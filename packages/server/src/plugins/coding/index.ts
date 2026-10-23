import type { PluginManifest } from '../types.js'
import { hasCodingSkill } from './gate.js'
import { codingDeps, gateRunning, startCoding } from './run.js'
import { grantCoding } from './skill.js'
import { S, str, type ToolDef } from '../../tools/types.js'

const codingRun: ToolDef = {
  name: 'coding_run',
  description: 'Start a headless coding job (cursor-agent -p or claude -p) in a new git worktree. Registers it with the job supervisor. Use this instead of tmux or an interactive CLI. You get one acknowledgement now and a git-grounded report when it exits.',
  properties: {
    repo: S('Absolute path of the repo to branch from (the main checkout is not edited)'),
    brief: S('Goal, acceptance criteria, files if known, checks to run, and the finish protocol'),
    engine: { type: 'string', enum: ['cursor', 'claude'], description: 'cursor (default) or claude' },
    slug: S('Short worktree name (default: from the brief)'),
    model: S('Model id for cursor-agent (default: the Bot setting, else grok-4.7-high)'),
  },
  required: ['repo', 'brief'],
  when: (_ctx, agent) => hasCodingSkill(agent),
  summary: (i) => `Headless coding run: ${String(i.brief ?? '').slice(0, 80)}`,
  detail: (i) => String(i.brief ?? ''),
  async run(i, c) {
    const engine = i.engine === 'claude' ? 'claude' : 'cursor'
    const { ack } = startCoding(c.ctx, {
      agentId: c.t.agent.id, repo: str(i.repo, 'repo'), brief: str(i.brief, 'brief'), engine,
      ...(typeof i.slug === 'string' ? { slug: i.slug } : {}),
      ...(typeof i.model === 'string' ? { model: i.model } : {}),
    })
    return ack
  },
}

const coding: PluginManifest = {
  id: 'coding',
  name: 'Coding',
  icon: 'code',
  version: '1.0.0',
  description: 'Headless coding runs in git worktrees',
  tools: [codingRun],
  hot: [],
  outbound: [],
  defaultEnabled: false,
  hidden: true,
  suggestable: false,
  collections: ['coding_jobs'],
  guide: 'Code changes go through coding_run: a headless cursor-agent or claude -p in a fresh git worktree. Do not use tmux or an interactive CLI.',
  migrate: grantCoding,
  booted: grantCoding,
  start: (ctx) => {
    if (process.env.NODE_TEST_CONTEXT || process.argv.some((a) => a.includes('--test'))) return () => {}
    const t = setInterval(() => { try { gateRunning(ctx) } catch { /* ctx closed */ } }, 15_000)
    t.unref()
    return () => clearInterval(t)
  },
}
export default coding
export { codingDeps }
