import type { ProviderUpdateJob, ProviderUpdateRow } from '@boathouse/protocol'
import { byId, updatePlan, type ProviderDef } from './catalog.js'
import { advisory, cmp, parseVersion, updateRequired, type Manifest } from './compat.js'
import type { Exec } from './run.js'

const TTL = 6 * 3600_000
const DAY = 24 * 3600_000

export interface Deps {
  providers: ProviderDef[]
  version(bin: string): Promise<string | undefined>
  latest(pkg: string): Promise<string | undefined>
  released(pkg: string, v: string): Promise<number | undefined>
  exec: Exec
  now(): number
  manifest(): Manifest
  /** Any Bot run or coding session mid-turn: auto-update waits. */
  busy(): boolean
  /** Settings: update checks on, automatic updates on. A sealed server (offline) asks nothing of the network. */
  checks(): boolean
  auto(): boolean
  offline: boolean
  /** A CLI changed on disk: let the engines forget what they cached. */
  changed(): void
}
interface Seen { bin?: string; installed?: string; latest?: string; at: number }

/** Which CLIs are installed, how old they are, and the one install or update that may run at a time. */
export class ProviderUpdates {
  private seen = new Map<string, Seen>()
  private checkedAt = 0
  private job: ProviderUpdateJob | undefined
  private abort: AbortController | undefined
  private failedAt = new Map<string, number>()
  constructor(private d: Deps) {}

  /** Look at every CLI (version always; the registry only when checks are on and the answer is older than 6 h, or `force`). */
  async refresh(force = false): Promise<void> {
    const d = this.d, fresh = d.now() - this.checkedAt < TTL && !force
    await Promise.all(d.providers.map(async (p) => {
      const bin = p.resolve()
      const old = this.seen.get(p.id)
      const installed = bin ? await d.version(bin) : undefined
      const latest = p.npm && d.checks() && !d.offline && !(fresh && old?.latest) ? await d.latest(p.npm) : old?.latest
      this.seen.set(p.id, { bin, installed, latest, at: d.now() })
    }))
    if (d.checks() && !fresh) this.checkedAt = d.now()
  }

  rows(): ProviderUpdateRow[] {
    const m = this.d.manifest()
    return this.d.providers.map((p) => {
      const s = this.seen.get(p.id)
      const installed = !!s?.bin
      const plan = s?.bin ? (p.managed?.owns(s.bin) ? { owner: 'managed' as const, display: 'Tabs downloads updates of its own copy', manual: false } : updatePlan(p, s.bin)) : undefined
      const cur = parseVersion(s?.installed), lat = parseVersion(s?.latest)
      return {
        id: p.id, name: p.name, installed, ...(s?.bin ? { path: s.bin } : {}), ...(s?.installed ? { version: s.installed } : {}), ...(s?.latest ? { latest: s.latest } : {}),
        outdated: !!(cur && lat && cmp(cur, lat) < 0),
        owner: plan?.owner ?? 'unknown', updateCommand: plan?.display ?? '', manual: plan?.manual === true, installCommand: p.install.display,
        advisory: advisory(m, p.id, s?.installed), updateRequired: updateRequired(m, p.id, s?.installed),
      }
    })
  }

  state(): { checks: boolean; auto: boolean; checkedAt: number; rows: ProviderUpdateRow[]; job?: ProviderUpdateJob } {
    return { checks: this.d.checks(), auto: this.d.auto(), checkedAt: this.checkedAt, rows: this.rows(), ...(this.job ? { job: this.job } : {}) }
  }

  /** Runs one install or update to the end; false when another is running. Output lines land in the job's log (the last 40). */
  private async run(kind: ProviderUpdateJob['kind'], ids: string[]): Promise<boolean> {
    if (this.job && !this.job.done) return false
    const ac = (this.abort = new AbortController())
    const job: ProviderUpdateJob = (this.job = { kind, ids, log: [], results: {}, startedAt: this.d.now() })
    for (const id of ids) {
      if (ac.signal.aborted) { job.results[id] = { ok: false, error: 'Cancelled' }; continue }
      job.current = id
      const def = this.d.providers.find((p) => p.id === id) ?? byId(id), s = this.seen.get(id)
      const plan = kind === 'install' ? def?.install : s?.bin && def ? updatePlan(def, s.bin) : undefined
      const onLine = (l: string) => { job.log.push(l); if (job.log.length > 40) job.log.shift() }
      const managed = async (): Promise<{ code: number | null }> => { try { await def!.managed!.run({ onLine, signal: ac.signal }); return { code: 0 } } catch (e) { onLine(ac.signal.aborted ? 'Cancelled' : String((e as Error).message)); return { code: 1 } } }
      if (kind === 'update' && def?.managed && s?.bin && def.managed.owns(s.bin)) { // an install Tabs keeps itself updates by downloading again
        job.log.push('$ download the managed runtime')
        const r = await managed()
        job.results[id] = r.code === 0 ? { ok: true } : { ok: false, error: ac.signal.aborted ? 'Cancelled' : 'The download failed' }
        if (r.code !== 0) this.failedAt.set(id, this.d.now())
        this.d.changed(); continue
      }
      if (!def || !plan || (!plan.argv && !plan.script)) { job.results[id] = { ok: false, error: kind === 'install' ? 'Unknown provider' : `${def?.name ?? id} is not installed` }; continue }
      job.log.push(`$ ${plan.display}`)
      let r = await this.d.exec(plan, { onLine, signal: ac.signal })
      if (kind === 'install' && r.code !== 0 && def.managed && !ac.signal.aborted) { onLine("The vendor's installer did not finish. Downloading Tabs' managed runtime instead."); r = await managed() }
      job.results[id] = r.code === 0 ? { ok: true } : { ok: false, error: ac.signal.aborted ? 'Cancelled' : r.code === null ? `Could not run ${plan.display.split(' ')[0]}. Is it installed?` : `Exited with code ${r.code}` }
      if (r.code !== 0) this.failedAt.set(id, this.d.now())
      this.d.changed()
    }
    delete job.current; job.done = true
    await this.refresh(true)
    return true
  }
  install = (id: string) => this.run('install', [id])
  update = (id: string) => this.run('update', [id])
  /** Every installed, outdated CLI that Tabs owns. */
  updateAll = (): Promise<boolean> => this.run('update', this.rows().filter((r) => r.installed && r.outdated && !r.manual).map((r) => r.id))
  cancel(): void { this.abort?.abort() }
  get running(): boolean { return !!this.job && !this.job.done }

  /** The opt-in automatic update: a release at least a day old, while no agent works, a failure retried a day later. Returns what it updated. */
  async autoUpdate(): Promise<string[]> {
    const d = this.d
    if (!d.auto() || !d.checks() || d.offline || d.busy() || this.running) return []
    await this.refresh()
    const due: string[] = []
    for (const r of this.rows()) {
      const def = byId(r.id)
      if (!r.installed || !r.outdated || r.manual || !r.latest || !def?.npm) continue
      if (d.now() - (this.failedAt.get(r.id) ?? -Infinity) < DAY) continue
      const at = await d.released(def.npm, r.latest)
      if (at !== undefined && d.now() - at >= DAY) due.push(r.id)
    }
    if (due.length && !d.busy()) await this.run('update', due)
    return due
  }
}
