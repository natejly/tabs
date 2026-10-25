import type { PackageDiff } from '@boathouse/protocol'
import type { Files, Manifest } from './validate.js'

const CONTEXT = 2
const MAX_CELLS = 4_000_000

/** A small unified-style line diff (common ends trimmed, then LCS). Huge files fall back to a one-line note. */
export function linePatch(a: string, b: string): string {
  const x = a.split('\n')
  const y = b.split('\n')
  let s = 0
  while (s < x.length && s < y.length && x[s] === y[s]) s++
  let e = 0
  while (e < x.length - s && e < y.length - s && x[x.length - 1 - e] === y[y.length - 1 - e]) e++
  const xm = x.slice(s, x.length - e)
  const ym = y.slice(s, y.length - e)
  if (xm.length * ym.length > MAX_CELLS) return `(changed; ${xm.length} lines replaced by ${ym.length}, too large to compare line by line)`
  const lcs: number[][] = Array.from({ length: xm.length + 1 }, () => new Array<number>(ym.length + 1).fill(0))
  for (let i = xm.length - 1; i >= 0; i--) for (let j = ym.length - 1; j >= 0; j--) lcs[i]![j] = xm[i] === ym[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!)
  const ops: string[] = x.slice(0, s).map((l) => ` ${l}`)
  let i = 0
  let j = 0
  while (i < xm.length || j < ym.length) {
    if (i < xm.length && j < ym.length && xm[i] === ym[j]) { ops.push(` ${xm[i]}`); i++; j++ }
    else if (i < xm.length && (j === ym.length || lcs[i + 1]![j]! >= lcs[i]![j + 1]!)) ops.push(`-${xm[i++]}`)
    else ops.push(`+${ym[j++]}`)
  }
  ops.push(...x.slice(x.length - e).map((l) => ` ${l}`))
  const keep = ops.map((o, k) => o[0] !== ' ' || ops.slice(Math.max(0, k - CONTEXT), k + CONTEXT + 1).some((p) => p[0] !== ' '))
  const out: string[] = []
  ops.forEach((o, k) => { if (keep[k]) out.push(o); else if (keep[k - 1]) out.push('...') })
  return out.join('\n')
}

const dec = (f: Files, p: string | undefined) => (p && f.has(p) ? f.get(p)!.toString('utf8') : undefined)

/** What changed between the installed package and a staged one: files, and the callouts a reviewer must not miss. */
export function diffPackages(old: { manifest: Manifest; files: Files }, now: { manifest: Manifest; files: Files }): PackageDiff {
  const added = [...now.files.keys()].filter((p) => !old.files.has(p)).sort()
  const removed = [...old.files.keys()].filter((p) => !now.files.has(p)).sort()
  const changed = [...now.files.keys()]
    .filter((p) => old.files.has(p) && !old.files.get(p)!.equals(now.files.get(p)!))
    .sort()
    .map((path) => ({ path, patch: linePatch(old.files.get(path)!.toString('utf8'), now.files.get(path)!.toString('utf8')) }))
  const names = (m: Manifest) => m.skills.map((s) => s.split('/').pop()!)
  const on = names(old.manifest)
  const nn = names(now.manifest)
  const om = new Map(old.manifest.mcp.map((s) => [s.id, s.url]))
  const nm = new Map(now.manifest.mcp.map((s) => [s.id, s.url]))
  return {
    added, removed, changed,
    ...(old.manifest.version !== now.manifest.version ? { version: { from: old.manifest.version, to: now.manifest.version } } : {}),
    guideChanged: dec(old.files, old.manifest.guide) !== dec(now.files, now.manifest.guide),
    skills: { added: nn.filter((n) => !on.includes(n)), removed: on.filter((n) => !nn.includes(n)) },
    mcp: {
      added: [...nm].filter(([id]) => !om.has(id)).map(([id, url]) => ({ id, url })),
      removed: [...om].filter(([id]) => !nm.has(id)).map(([id, url]) => ({ id, url })),
      changed: [...nm].filter(([id, url]) => om.has(id) && om.get(id) !== url).map(([id, url]) => ({ id, from: om.get(id)!, to: url })),
    },
  }
}
