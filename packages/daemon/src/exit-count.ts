import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveDataRoot } from '@boathouse/protocol/dataroot'

// matches main.ts `[daemon ${ISO}] exiting: ${why}`; anchored so superseded / quoted mentions don't count
const LINE = /^\[daemon (\S+)\] exiting: unsupervised$/

export function countUnsupervised(text: string, since?: number): { total: number; sinceCutoff?: number; last?: string; byDay: Record<string, number> } {
  const byDay: Record<string, number> = {}
  let total = 0, cut = 0, last: string | undefined
  for (const line of text.split('\n')) {
    const m = LINE.exec(line.replace(/\r$/, ''))
    if (!m) continue
    total++
    last = m[1]
    const t = Date.parse(m[1]!)
    if (Number.isNaN(t)) continue
    const day = new Date(t).toISOString().slice(0, 10)
    byDay[day] = (byDay[day] ?? 0) + 1
    if (since !== undefined && t >= since) cut++
  }
  return { total, ...(since !== undefined ? { sinceCutoff: cut } : {}), ...(last ? { last } : {}), byDay }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const a = process.argv.slice(2)
  let since: number | undefined
  const i = a.indexOf('--since')
  if (i >= 0) {
    since = Date.parse(a[i + 1] ?? '')
    if (Number.isNaN(since)) { console.error('--since needs an ISO date, e.g. 2026-11-01T00:00:00Z'); process.exit(2) }
    a.splice(i, 2)
  }
  const path = a[0] ?? join(resolveDataRoot(), 'logs', 'daemon.log')
  console.log(`log: ${path}`)
  if (!existsSync(path)) console.log('no log file')
  else {
    const r = countUnsupervised(readFileSync(path, 'utf8'), since)
    console.log(`total unsupervised exits: ${r.total}`)
    if (r.sinceCutoff !== undefined) console.log(`since ${new Date(since!).toISOString()}: ${r.sinceCutoff}`)
    console.log(`last: ${r.last ?? 'none'}`)
    console.log('last 7 days:')
    for (const d of Object.keys(r.byDay).sort().slice(-7)) console.log(`  ${d} ${r.byDay[d]}`)
  }
}
