import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { AUTONOMY_LEVELS, type Mode } from '@boathouse/protocol'
import { autoVets, alwaysHuman } from './approvals.js'
import { autoFloor } from './automode.js'
import { irreversible } from './checkpoint.js'
import { dangerHit, skipFloor } from './feel.js'
import { BUILTIN } from './plugins/builtin.js'
import { sandboxAutoAllow, gateDecision, isMacHostTool, isOutbound, onMacSurface, surfaceOf } from './toolpipeline.js'
import { toolSurface, type ToolDef, type TurnState } from './tools/types.js'
import { FakeClaude, makeCtx } from './testutil.js'

/**
 * Golden approval-outcome table: what the approval gate decides for every built-in tool x probe input x autonomy x Skip x taint,
 * computed from the real gate functions with the expressions of loop.ts `runTool` mirrored below. A refactor that must not change
 * approvals (reading a tool's declared surface instead of host_ and box_ name prefixes, plugin risk floors) leaves the fixture untouched;
 * an intended change regenerates it with UPDATE_GOLDEN=1 and the diff is reviewed.
 *
 * Cell: `<mode> <policy-if-not-allow> <plan|decide|sandbox|gate|gate!>[+av] <S>` where +av = Auto vets a decide, S = what Skip does in
 * approvals.gate for that mode+floor (W waive, F floor card still asks, B blocked still asks). Auto mode is off in the cells.
 */
const FILE = new URL('./approvaltable.golden.json', import.meta.url)
const PROBES: Record<string, unknown>[] = [
  {},
  { command: 'ls', path: '/tmp/a' },
  { command: 'rm -rf /tmp/a' },
  { command: 'git push --force' },
  { to: 'a@b.c', text: 'hi' },
]
// Taint variants: how isOutbound / `tainted` in loop.ts see the turn.
const TAINTS = ['clean', 'turnTainted', 'softTaint'] as const
const ABBR: Record<Mode, string> = { 'always-allow': 'AA', 'needs-approval': 'NA', 'auto-review': 'AR', blocked: 'BL' }
// approvals.ts INLINE_SURFACES (not exported): mirrored.
const INLINE_SURFACES = new Set<string>(['box_shell', 'writes', 'subagent', 'automation_write'])

const attempt = <T>(f: () => T): T | string => { try { return f() } catch (e) { return `throws: ${e instanceof Error ? e.message : String(e)}` } }

test('approval table golden: gate outcome per built-in tool', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const agent = ctx.agents.ensureMain()
    const t = { agent, tAgentId: agent.id, tSessionId: 's', mSessionId: 's' } as never
    const out: Record<string, unknown> = {}
    const entries = BUILTIN.flatMap((m) => m.tools.map((def) => ({ plugin: m.id, def, listed: m.outbound.includes(def.name) }))).sort((a, b) => (a.def.name + a.plugin).localeCompare(b.def.name + b.plugin))
    for (const { plugin, def, listed } of entries) {
      const rows: Record<string, unknown> = {}
      PROBES.forEach((input, pi) => {
        const row = (() => {
          const facts: Record<string, unknown> = {}
          const owner = plugin
          // loop.ts:1569 isOutbound(...) with a clean turn
          const outboundOf = (softTaint: boolean, tainted: boolean) => isOutbound(def, listed, input, softTaint, { ctx, t, turn: { quiet: false, tainted, sources: new Set(), source: 'user' } as TurnState })
          // loop.ts:1570-1571 policy, 1572 surface
          const polOf = (outbound: boolean) => (def.outboundIf && !outbound && !ctx.settings.get().toolPolicy[def.name] ? 'allow' : ctx.plugins.policy(owner, def.name))
          const outbound0 = attempt(() => outboundOf(false, false))
          const out0 = outbound0 === true
          const surface0 = attempt(() => surfaceOf(def, out0, polOf(out0), input))
          const surfStr = typeof surface0 === 'string' ? surface0 : undefined
          facts.toolSurface = attempt(() => toolSurface(def, input) ?? null)
          facts.surface = surface0 ?? null
          facts.outbound = outbound0
          facts.readOnly = !!def.readOnly
          facts.write = !!def.write
          // loop.ts:1635 floor
          facts.floor = attempt(() => skipFloor(def.name, input, { send: listed && (def.outboundIf?.(input) ?? true) }) ?? null)
          facts.autoFloor = attempt(() => autoFloor(surfStr ?? '', def.name, input, { send: listed && (def.outboundIf?.(input) ?? true) }) ?? null)
          facts.alwaysHuman = attempt(() => alwaysHuman(surfStr ?? '', def.name, input))
          facts.autoVets = attempt(() => autoVets(def, owner, input, !!def.write || !!surface0))
          const destructive = attempt(() => !!def.destructive?.(input))
          facts.destructive = destructive
          facts.irreversible = attempt(() => irreversible(def, input, { outbound: out0, destructive: destructive === true }))
          // loop.ts:1563 boxOnly refusal (boxOnly=true)
          facts.boxOnlyRefusal = (isMacHostTool(def, owner) || !!def.ownerMac) && true
          // loop.ts:1646 macChat name/surface part
          facts.macChatEligible = onMacSurface(ctx, owner, surfStr)
          facts.sandboxAutoAllow = attempt(() => sandboxAutoAllow(def.name, owner, { outbound: out0, destructive: destructive === true, policy: polOf(out0), blocked: false, hit: false, hard: facts.irreversible === true }))
          facts.inlineSafeSurface = !!surfStr && INLINE_SURFACES.has(surfStr)
          const cells: string[] = []
          if (!surfStr) cells.push('nogate') // loop.ts:1587 `if (gateSurface)`: no surface, no gate (planned=false)
          else {
            for (const lvl of AUTONOMY_LEVELS) {
              ctx.settings.put({ autonomy: lvl, autonomyOverride: false }, 'owner')
              const assistant = ctx.settings.get().assistant
              for (const taint of TAINTS) {
                cells.push(attempt(() => {
                  const turnTainted = taint === 'turnTainted', soft = taint === 'softTaint', chatPrior = false // chatPrior (E6 latch) is not probed
                  const outbound = outboundOf(soft, turnTainted)
                  const policy = polOf(outbound)
                  const surface = surfaceOf(def, outbound, policy, input)
                  if (!surface) return 'nogate'
                  // loop.ts:1594 mode
                  const mode2 = ctx.settings.modeFor(ctx.agents.get(agent.id) ?? agent, surface)
                  const destructive = !!def.destructive?.(input)
                  const hard = irreversible(def, input, { outbound, destructive })
                  // loop.ts:1591 tainted
                  const tainted = (outbound && (turnTainted || (!!def.outboundWhenTainted && chatPrior))) || (!!def.gateWhenTainted && soft)
                  // loop.ts:1594-1597 hit, floor
                  const hit = dangerHit(def.name, input, assistant.danger, { outbound, irreversible: !!def.irreversible?.(input), cwd: typeof input.cwd === 'string' ? input.cwd : undefined })
                  const floor = skipFloor(def.name, input, { send: listed && (def.outboundIf?.(input) ?? true) })
                  // loop.ts:1599 gateDecision with planned=false
                  const gd = gateDecision({ decide: assistant.decide, hit: !!hit, outbound, tainted: !!tainted, destructive, hard, planned: false, blocked: mode2 === 'blocked', policy, floor: !!floor })
                  const av = gd.kind === 'decide' && autoVets(def, owner, input, !!def.write || !!surface)
                  const sandbox = sandboxAutoAllow(def.name, owner, { outbound, destructive, policy, blocked: mode2 === 'blocked', hit: !!hit, hard })
                  const kind = gd.kind === 'plan' ? 'plan' : sandbox ? 'sandbox' : gd.kind === 'decide' ? `decide${av ? '+av' : ''}` : gd.force ? 'gate!' : 'gate'
                  // approvals.gate with skip (approvals.ts:358-364): waived unless the mode is blocked or a floor applies.
                  const skip = mode2 === 'blocked' ? 'B' : floor ? 'F' : 'W'
                  return `${ABBR[mode2]}${policy === 'allow' ? '' : ' ' + policy} ${kind} ${skip}`
                }) as string)
              }
            }
            ctx.settings.put({ autonomy: 'high', autonomyOverride: false }, 'owner')
          }
          return { ...facts, cells: cells.join('; ') }
        })()
        rows[JSON.stringify(PROBES[pi])] = row
      })
      out[`${plugin}/${def.name}`] = rows
    }
    const doc = { dims: { autonomy: [...AUTONOMY_LEVELS], taint: TAINTS, cellOrder: 'autonomy-major, then taint', probes: PROBES }, tools: out }
    const json = JSON.stringify(doc, null, 2) + '\n'
    if (process.env.UPDATE_GOLDEN) fs.writeFileSync(FILE, json)
    assert.equal(json, fs.readFileSync(FILE, 'utf8'), 'approval outcomes changed; if intended, regenerate with UPDATE_GOLDEN=1')
  } finally {
    cleanup()
  }
})
