import { randomInt } from 'node:crypto'

// agent-desktop trees -> stable refs, compact text, and "what changed" diffs. Pure: no I/O.
// agent-desktop refs (@<snapshot_id>:eN) renumber on every snapshot; the Bot sees `eN` refs that stay put while the element exists.

export interface AxNode { key: string; parent?: string; depth: number; role: string; name: string; value: string; states: string[]; actions: string[]; ad?: string }
type Raw = { role?: unknown; name?: unknown; value?: unknown; ref_id?: unknown; states?: unknown; available_actions?: unknown; native_id?: { value?: unknown }; children?: unknown }
/** What a stable ref resolves to: the live agent-desktop ref plus what the owner would see (full name: classification must not miss a keyword past the display cap). */
export interface AxRef { ad: string; role: string; name: string }

const SHOW = 200 // display cap for names and values
const MAX_DEPTH = 200
const MAX_APPS = 8 // per Bot, least recently snapshotted dropped
const DIFF_MAX = 0.7 // a diff this close to the full text is not worth reading

const str = (v: unknown): string => (typeof v === 'string' ? v : v == null || typeof v === 'object' ? '' : String(v))
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
const clip = (s: string): string => (s.length > SHOW ? `${s.slice(0, SHOW)}…` : s)

export function flatten(tree: unknown): AxNode[] {
  const out: AxNode[] = []
  const walk = (raw: unknown, parent: string | undefined, depth: number, siblings: Map<string, number>) => {
    if (!raw || typeof raw !== 'object' || depth > MAX_DEPTH) return
    const o = raw as Raw
    const role = str(o.role)
    const name = str(o.name)
    // window titles change with content and would re-key the whole tree; native ids survive renames
    const label = depth === 0 || role === 'window' ? '' : clip(str(o.native_id?.value) || name)
    const base = `${parent ?? ''}/${role}|${label}`
    const n = siblings.get(base) ?? 0
    siblings.set(base, n + 1)
    const key = `${base}#${n}`
    out.push({ key, parent, depth, role, name, value: str(o.value), states: strs(o.states), actions: strs(o.available_actions), ad: typeof o.ref_id === 'string' ? o.ref_id : undefined })
    const kids = new Map<string, number>()
    if (Array.isArray(o.children)) for (const k of o.children) walk(k, key, depth + 1, kids)
  }
  walk(tree, undefined, 0, new Map())
  return out
}

const q = (s: string) => JSON.stringify(clip(s))
const list = (a: string[]) => `[${a.join(',')}]`
/** One node: `e12 treeitem "Desktop" = "value" [focused,expanded] {Click,RightClick}`. A plain Click is implied by having a ref. */
function line(n: AxNode, ref?: string): string {
  const acts = n.actions.length === 1 && n.actions[0] === 'Click' ? [] : n.actions
  return [ref, n.role || '?', n.name && q(n.name), n.value && n.value !== n.name && `= ${q(n.value)}`, n.states.length && list(n.states), acts.length && `{${acts.join(',')}}`].filter(Boolean).join(' ')
}

interface AppSnap { nodes: Map<string, AxNode>; refs: Map<string, string> }
interface Bot { n: number; apps: Map<string, AppSnap>; table: Map<string, AxRef> }
const bots = new Map<string, Bot>() // keyed by `${agentId}:${chat session}`: a diff only makes sense against what THIS chat saw
// Random counter base: after a server restart an old ref from the chat history is almost surely unknown, never another element.
let base = (): number => randomInt(100_000, 1_000_000)
export const seedWith = (f?: () => number): void => { base = f ?? (() => randomInt(100_000, 1_000_000)) } // tests only

/** The ref table of this Bot's newest snapshot (any app). Anything else is unknown and must fail closed. */
export const lookup = (botId: string, ref: string): AxRef | undefined => bots.get(botId)?.table.get(ref)
export const forget = (botId?: string): void => (botId === undefined ? bots.clear() : void bots.delete(botId))

/** Record a snapshot and return the text the Bot reads: the whole tree the first time, then only what changed. */
export function ingest(botId: string, app: string, data: { tree?: unknown; complete?: unknown }, o: { full?: boolean } = {}): string {
  let bot = bots.get(botId)
  if (!bot) bots.set(botId, (bot = { n: base(), apps: new Map(), table: new Map() }))
  const prev = bot.apps.get(app)
  const nodes = flatten(data.tree)
  const cur = new Map(nodes.map((n) => [n.key, n]))
  const refs = new Map<string, string>()
  const table = new Map<string, AxRef>()
  for (const n of nodes) {
    if (!n.ad) continue
    const ref = prev?.refs.get(n.key) ?? `e${++bot.n}` // the counter only goes up: a ref is never handed to a second element
    refs.set(n.key, ref)
    table.set(ref, { ad: n.ad, role: n.role, name: n.name })
  }
  bot.table = table
  bot.apps.delete(app)
  bot.apps.set(app, { nodes: cur, refs })
  if (bot.apps.size > MAX_APPS) bot.apps.delete(bot.apps.keys().next().value as string)

  const full = nodes.map((n) => ' '.repeat(n.depth) + line(n, refs.get(n.key))).join('\n')
  const note = data.complete === false ? '\nNote: agent-desktop cut this tree short (complete: false), so some elements may be missing.' : ''
  const fullOut = `${app}: full tree, ${nodes.length} elements. Refs (eN) stay the same across snapshots while the element exists.\n${full}${note}`
  if (!prev || o.full) return fullOut

  const lines: string[] = []
  const gone = [...prev.nodes.values()].filter((n) => !cur.has(n.key))
  for (const n of gone) if (!n.parent || cur.has(n.parent)) lines.push(`- ${line(n, prev.refs.get(n.key))}`) // topmost of each removed subtree
  let added = 0
  nodes.forEach((n, i) => {
    if (prev.nodes.has(n.key)) return
    added++
    if (n.parent && !prev.nodes.has(n.parent)) return // its subtree root renders it
    let anchor: string | undefined
    for (let p = n.parent; p && !anchor; p = cur.get(p)?.parent) anchor = refs.get(p)
    lines.push(`+ ${anchor ? `under ${anchor}` : 'at top level'}`)
    for (let j = i; j < nodes.length && (j === i || nodes[j]!.depth > n.depth); j++) lines.push(`+ ${' '.repeat(nodes[j]!.depth - n.depth)}${line(nodes[j]!, refs.get(nodes[j]!.key))}`)
  })
  let changed = 0
  for (const n of nodes) {
    const p = prev.nodes.get(n.key)
    if (!p) continue
    const d: string[] = []
    if (p.name !== n.name) d.push(`name ${q(p.name)} -> ${q(n.name)}`)
    if (p.value !== n.value) d.push(`value ${q(p.value)} -> ${q(n.value)}`)
    if (p.states.join() !== n.states.join()) d.push(`states ${list(p.states)} -> ${list(n.states)}`)
    if (p.actions.join() !== n.actions.join()) d.push(`actions ${list(p.actions)} -> ${list(n.actions)}`)
    if (!d.length) continue
    changed++
    lines.push(`~ ${[refs.get(n.key), n.role || '?', n.name && q(n.name)].filter(Boolean).join(' ')}: ${d.join('; ')}`)
  }
  if (!gone.length && !added && !changed) return `${app}: no changes since your last snapshot.${note}`
  const body = lines.join('\n')
  if (body.length >= full.length * DIFF_MAX) return fullOut
  return `${app}: changes since your last snapshot: ${added} added, ${gone.length} removed, ${changed} changed, ${nodes.length - added - changed} unchanged. Pass full: true for the whole tree.\n${body}${note}`
}
