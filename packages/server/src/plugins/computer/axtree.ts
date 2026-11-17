import { randomInt } from 'node:crypto'

// agent-desktop trees -> stable refs, compact text, and "what changed" diffs. Pure: no I/O.
// agent-desktop refs (@<snapshot_id>:eN) renumber on every snapshot; the Bot sees `eN` refs that stay put while the element exists.

export interface AxNode { key: string; base: string; local: string; parent?: string; depth: number; role: string; name: string; value: string; states: string[]; actions: string[]; ad?: string }
type Raw = { role?: unknown; name?: unknown; value?: unknown; ref_id?: unknown; states?: unknown; available_actions?: unknown; native_id?: { value?: unknown }; children?: unknown }
/** What a stable ref resolves to: the live agent-desktop ref plus what the owner would see (full name: classification must not miss a keyword past the display cap). */
export interface AxRef { ad: string; role: string; name: string }

const SHOW = 200 // display cap for names and values
const MAX_DEPTH = 200
const MAX_APPS = 8 // per chat, least recently snapshotted dropped
const MAX_CHATS = 64 // chat states kept, least recently snapshotted dropped
const DIFF_MAX = 0.7 // a diff this close to the full text is not worth reading

const str = (v: unknown): string => (typeof v === 'string' ? v : v == null || typeof v === 'object' ? '' : String(v))
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
const clip = (s: string): string => (s.length > SHOW ? `${s.slice(0, SHOW)}…` : s)

/** A label for a node with no native id or name (a list row): the first text inside it, so rows read `row|Alice` and survive their neighbours coming and going. */
function finger(raw: Raw): string {
  let budget = 60
  const go = (n: unknown, d: number): string => {
    if (!n || typeof n !== 'object' || d > 8 || budget-- <= 0) return ''
    const o = n as Raw
    const t = str(o.name) || str(o.value)
    if (t) return clip(t)
    if (Array.isArray(o.children)) for (const k of o.children) { const r = go(k, d + 1); if (r) return r }
    return ''
  }
  if (Array.isArray(raw.children)) for (const k of raw.children) { const r = go(k, 1); if (r) return r }
  return ''
}

export function flatten(tree: unknown): AxNode[] {
  const out: AxNode[] = []
  const unlabelled = (k: unknown): boolean => !!k && typeof k === 'object' && !str((k as Raw).name) && !str((k as Raw).native_id?.value) && str((k as Raw).role) !== 'window'
  const walk = (raw: unknown, parent: string | undefined, depth: number, siblings: Map<string, number>, crowd = false) => {
    if (!raw || typeof raw !== 'object' || depth > MAX_DEPTH) return
    const o = raw as Raw
    const role = str(o.role)
    const name = str(o.name)
    // window titles change with content and would re-key the whole tree; native ids survive renames
    const label = depth === 0 || role === 'window' ? '' : clip(str(o.native_id?.value) || name) || (crowd ? finger(o) : '')
    const base = `${parent ?? ''}/${role}|${label}`
    const n = siblings.get(base) ?? 0
    siblings.set(base, n + 1)
    const key = `${base}#${n}`
    out.push({ key, base, local: `${role}|${label}`, parent, depth, role, name, value: str(o.value), states: strs(o.states), actions: strs(o.available_actions), ad: typeof o.ref_id === 'string' ? o.ref_id : undefined })
    const kids = new Map<string, number>()
    if (Array.isArray(o.children)) {
      // Only lookalikes (several unlabelled siblings of one role) get a fingerprint: a lone container labelled by its first row would re-key everything under it whenever that row goes.
      const roles = new Map<string, number>()
      for (const k of o.children) if (unlabelled(k)) roles.set(str((k as Raw).role), (roles.get(str((k as Raw).role)) ?? 0) + 1)
      for (const k of o.children) walk(k, key, depth + 1, kids, unlabelled(k) && (roles.get(str((k as Raw).role)) ?? 0) > 1)
    }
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

interface AppSnap { nodes: Map<string, AxNode>; refs: Map<string, string>; counts: Map<string, number> /** siblings per role|label, to tell lookalikes apart */; kids: Map<string, string> /** per parent: its children's ordered shape */ }
interface Bot { n: number; apps: Map<string, AppSnap>; table: Map<string, AxRef> }
const bots = new Map<string, Bot>() // keyed by `${agentId}:${chat session}`: a diff only makes sense against what THIS chat saw
// Random counter base: after a server restart an old ref from the chat history is almost surely unknown, never another element.
let base = (): number => randomInt(100_000, 1_000_000)
export const seedWith = (f?: () => number): void => { base = f ?? (() => randomInt(100_000, 1_000_000)) } // tests only

/** The ref table of this Bot's newest snapshot (any app). Anything else is unknown and must fail closed. */
export const lookup = (botId: string, ref: string): AxRef | undefined => bots.get(botId)?.table.get(ref)
export const forget = (botId?: string): void => (botId === undefined ? bots.clear() : void bots.delete(botId))
/** Forget one app's diff base (its text was cut, so the Bot never saw the whole tree): the next snapshot is full again. */
export const dropBase = (scope: string, app: string): void => void bots.get(scope)?.apps.delete(app)

/** Record a snapshot and return the text the Bot reads: the whole tree the first time, then only what changed. */
export function ingest(botId: string, app: string, data: { tree?: unknown; complete?: unknown }, o: { full?: boolean } = {}): string {
  let bot = bots.get(botId)
  if (!bot) bot = { n: base(), apps: new Map(), table: new Map() }
  bots.delete(botId)
  bots.set(botId, bot)
  if (bots.size > MAX_CHATS) bots.delete(bots.keys().next().value as string)
  const prev = bot.apps.get(app)
  const nodes = flatten(data.tree)
  const cur = new Map(nodes.map((n) => [n.key, n]))
  const refs = new Map<string, string>()
  const table = new Map<string, AxRef>()
  const counts = new Map<string, number>()
  for (const n of nodes) counts.set(n.base, (counts.get(n.base) ?? 0) + 1)
  // A ref carries over only when the node cannot be mistaken for a lookalike: unique among its siblings before and now, under parents that are too.
  // Otherwise it gets a fresh ref, so an old remembered ref is unknown instead of sliding to a neighbour.
  // Lookalikes still carry over positionally when their parent's children are the same sequence of the same shapes (values excluded) as last time: nothing moved among them.
  const sig = new Map<string, string>()
  const kids = new Map<string, string[]>()
  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i]!
    const mine = `${n.local}(${(kids.get(n.key) ?? []).join(',')})`
    sig.set(n.key, mine)
    if (n.parent !== undefined) kids.set(n.parent, [mine, ...(kids.get(n.parent) ?? [])]) // walking backwards, so prepend to keep document order
  }
  const kidsShape = new Map([...kids].map(([k, v]) => [k, v.join(',')]))
  const sure = new Map<string, boolean>()
  for (const n of nodes) {
    const p = n.parent
    const unique = counts.get(n.base) === 1 && (prev?.counts.get(n.base) ?? 1) === 1
    const positional = p !== undefined && n.role !== 'window' && !!prev && kidsShape.get(p) === prev.kids.get(p) // sibling windows never: their contents can swap unseen
    sure.set(n.key, (p === undefined || sure.get(p) === true) && (unique || positional))
  }
  for (const n of nodes) {
    if (!n.ad) continue
    const old = prev?.refs.get(n.key)
    const ref = old !== undefined && sure.get(n.key) ? old : `e${++bot.n}` // the counter only goes up: a ref is never handed to a second element
    refs.set(n.key, ref)
    table.set(ref, { ad: n.ad, role: n.role, name: n.name })
  }
  bot.table = table
  bot.apps.delete(app)
  bot.apps.set(app, { nodes: cur, refs, counts, kids: kidsShape })
  if (bot.apps.size > MAX_APPS) bot.apps.delete(bot.apps.keys().next().value as string)

  const full = nodes.map((n) => ' '.repeat(n.depth) + line(n, refs.get(n.key))).join('\n')
  const note = data.complete === false ? '\nNote: agent-desktop cut this tree short (complete: false), so some elements may be missing.' : ''
  const fullOut = `${app}: full tree, ${nodes.length} elements. Refs (eN) stay the same across snapshots while the element exists.\n${full}${note}`
  if (!prev || o.full) return fullOut

  // Where in the tree: the nearest ancestor's ref, else its role and name.
  const anchorOf = (p: string | undefined): string | undefined => {
    const near = p ? cur.get(p) : undefined
    for (; p; p = cur.get(p)?.parent) { const r = refs.get(p); if (r) return r }
    return near && `${near.role || '?'}${near.name ? ` ${q(near.name)}` : ''}`
  }
  const lines: string[] = []
  const gone = [...prev.nodes.values()].filter((n) => !cur.has(n.key))
  for (const n of gone) if (!n.parent || cur.has(n.parent)) lines.push(`- ${line(n, prev.refs.get(n.key))}${n.parent ? ` (under ${anchorOf(n.parent)})` : ''}`) // topmost of each removed subtree
  let added = 0
  nodes.forEach((n, i) => {
    if (prev.nodes.has(n.key)) return
    added++
    if (n.parent && !prev.nodes.has(n.parent)) return // its subtree root renders it
    const at = anchorOf(n.parent)
    lines.push(`+ ${at ? `under ${at}` : 'at top level'}`)
    for (let j = i; j < nodes.length && (j === i || nodes[j]!.depth > n.depth); j++) lines.push(`+ ${' '.repeat(nodes[j]!.depth - n.depth)}${line(nodes[j]!, refs.get(nodes[j]!.key))}`)
  })
  let changed = 0
  for (const n of nodes) {
    const p = prev.nodes.get(n.key)
    if (!p) continue
    const d: string[] = []
    const was = prev.refs.get(n.key)
    if (was && refs.get(n.key) && was !== refs.get(n.key)) d.push(`ref was ${was}`) // same element by key, but its old ref no longer works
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
  return `${app}: changes since your last snapshot: ${added} added, ${gone.length} removed, ${changed} changed, ${nodes.length - added - changed} unchanged. Pass full: true for the whole tree, or if you no longer have the earlier one.\n${body}${note}`
}
