import fs from 'node:fs'
import path from 'node:path'

const TTL = 30 * 24 * 60 * 60 * 1000
const MAX = 300

/** Hosts the owner opened, on disk beside the icon cache. Exact hosts only: a visit to a.example.com says nothing about b.example.com. */
export function visitedStore(dir: string) {
  const file = path.join(dir, 'favicons', 'visited.json')
  const read = (): Record<string, number> => { try { const j = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, number>; return j && typeof j === 'object' ? j : {} } catch { return {} } }
  return {
    has: (host: string, now = Date.now()): boolean => { const at = read()[host]; return typeof at === 'number' && now - at < TTL },
    add(host: string, now = Date.now()): void {
      const rows = Object.entries(read()).filter(([h, at]) => h !== host && typeof at === 'number' && now - at < TTL)
      rows.push([host, now])
      const out = rows.sort((a, b) => a[1] - b[1]).slice(-MAX)
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
      const tmp = `${file}.${process.pid}.tmp`
      fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(out)), { mode: 0o600 })
      fs.renameSync(tmp, file)
    },
  }
}
