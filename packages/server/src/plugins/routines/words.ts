import type { RoutineTrigger } from '@boathouse/protocol'

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const num = /^\d+$/
const time = (h: string, m: string) => `${Number(h)}:${m.padStart(2, '0')}`

function days(f: string): string | undefined {
  if (f === '*') return 'every day'
  const set = new Set<number>()
  for (const p of f.split(',')) {
    const r = /^(\d)(?:-(\d))?$/.exec(p)
    if (!r) return undefined
    for (let d = Number(r[1]); d <= Number(r[2] ?? r[1]); d++) set.add(d % 7)
  }
  const k = [...set].sort().join()
  if (k === '1,2,3,4,5') return 'every weekday'
  if (k === '0,6') return 'every weekend'
  const n = [...set].sort().map((d) => DAYS[d])
  return `every ${n.length > 1 ? `${n.slice(0, -1).join(', ')} and ${n.at(-1)}` : n[0]}`
}

/** 5-field cron in words for the shapes people write; the raw string otherwise. */
export function cronWords(cron: string): string {
  const f = cron.trim().split(/\s+/)
  if (f.length !== 5) return cron
  const [m, h, dom, mon, dow] = f as [string, string, string, string, string]
  if (mon !== '*') return cron
  if (cron.trim() === '* * * * *') return 'every minute'
  if (/^\*\/\d+$/.test(m) && h === '*' && dom === '*' && dow === '*') return `every ${m.slice(2)} minutes`
  if (num.test(m) && h === '*' && dom === '*' && dow === '*') return `every hour at :${m.padStart(2, '0')}`
  if (!num.test(m) || !num.test(h)) return cron
  if (dom === '*') {
    const d = days(dow)
    return d ? `${d} at ${time(h, m)}` : cron
  }
  return num.test(dom) && dow === '*' ? `on day ${dom} of every month at ${time(h, m)}` : cron
}

export function scheduleWords(t: RoutineTrigger): string {
  if (t.kind === 'cron') return cronWords(t.cron)
  if (t.kind === 'once') return `once at ${new Date(t.at).toISOString()}`
  if (t.kind === 'webhook') return 'when its web hook is called'
  return `when ${t.pluginId} ${t.event} happens${t.key ? ` (${t.key})` : ''}`
}
