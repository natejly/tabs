/**
 * Record real chats as replay cases and re-run them against a scripted fake model (deterministic) or a real one.
 *
 *   pnpm --filter @grokbot/server eval:replay record --agent Boathouse --id my-case [--session <id>] [--redact <word>]...   save a chat as a case
 *   pnpm --filter @grokbot/server eval:replay list                                                                  one line per case
 *   pnpm --filter @grokbot/server eval:replay replay [--only <id>]... [--json <file>]                               fake model (what CI runs)
 *   pnpm --filter @grokbot/server eval:replay replay --real [--model <provider:id>] [--grader <provider:id>]       real model (costs money)
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { CASES_DIR, fakeClientFor, formatResults, loadCases, realClient, recordCase, runCase, saveCase, type CaseResult } from './replay.js'

const [cmd, ...rest] = process.argv.slice(2)
const { values: v } = parseArgs({
  args: rest,
  strict: false,
  options: {
    agent: { type: 'string' }, id: { type: 'string' }, session: { type: 'string' }, 'data-root': { type: 'string' }, redact: { type: 'string', multiple: true },
    dir: { type: 'string' }, real: { type: 'boolean' }, model: { type: 'string' }, grader: { type: 'string' }, only: { type: 'string', multiple: true }, json: { type: 'string' },
  },
}) as { values: Record<string, string | boolean | string[] | undefined> }
const dir = (v.dir as string | undefined) ?? CASES_DIR
if ((cmd === 'list' || cmd === 'replay') && !fs.existsSync(dir)) { console.error(`no cases dir: ${dir}`); process.exit(2) }

if (cmd === 'record') {
  if (!v.agent || !v.id) { console.error('record needs --agent and --id'); process.exit(2) }
  const id = v.id as string
  if (fs.existsSync(path.join(dir, `${id}.json`))) console.error(`warning: overwriting existing case ${id}`)
  const dataRoot = (v['data-root'] as string | undefined) ?? process.env.GROKBOT_DATA_ROOT ?? path.join(os.homedir(), '.grokbot-clone')
  const c = recordCase({ dataRoot, agent: v.agent as string, id, session: v.session as string | undefined, names: v.redact as string[] | undefined })
  console.log(`${saveCase(c, dir)} (${c.steps.length} steps)`)
} else if (cmd === 'list') {
  for (const c of loadCases(dir)) console.log(`${c.id}\t${c.steps.length} steps\t${c.recordedAt}\t${c.title}`)
} else if (cmd === 'replay') {
  const only = v.only as string[] | undefined
  const cases = loadCases(dir).filter((c) => !only?.length || only.includes(c.id))
  const bad = only?.filter((o) => !cases.some((c) => c.id === o))
  if (!cases.length || bad?.length) { console.error(`no such case: ${bad?.join(', ') || '(none found)'}`); process.exit(2) }
  const real = !!v.real
  const rc = real ? realClient() : undefined
  if (rc) console.log('real mode, keys: ' + (['anthropic', 'openai', 'fireworks'].filter(rc.hasKey).join(', ') || 'none'))
  const results: CaseResult[] = []
  for (const c of cases) results.push(await runCase(c, { client: rc?.client ?? fakeClientFor(c), real, model: v.model as string | undefined, grader: v.grader as string | undefined, hasKey: rc?.hasKey }))
  console.log(formatResults(results))
  if (v.json) fs.writeFileSync(v.json as string, JSON.stringify(results, null, 2) + '\n')
  process.exit(results.some((r) => !r.ok) ? 1 : 0)
} else {
  console.error('usage: replay-cli <record|list|replay> [options]  (see the header of replay-cli.ts)')
  process.exit(2)
}
