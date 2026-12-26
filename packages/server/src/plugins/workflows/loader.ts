import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type { WorkflowDefinitionView, WorkflowFileCheck, WorkflowFileView, WorkflowLoadError } from '@boathouse/protocol'
import { errMsg, HttpError } from '../../util.js'
import { cmpVersion, type Resolver, type WorkflowDef } from './engine.js'
import { triggersOf } from './triggerdefs.js'

interface Loaded { def: WorkflowDef; file: string; loadedAt: number }
const EXT = /\.(?:m?ts|m?js)$/
const NAME = /^[A-Za-z0-9][\w.-]{0,63}$/
const FILE = /^[A-Za-z0-9][\w.-]{0,80}\.(?:m?ts|m?js)$/
export const MAX_SOURCE = 200_000
const strip = (createRequire(import.meta.url)('node:module') as { stripTypeScriptTypes?: (code: string, o?: { mode: 'strip' }) => string }).stripTypeScriptTypes

/** The line of the owner's file an error points at (it loads as `.load-<hash>.mjs`). A stack line in our own code or a package is not one. */
export const lineOf = (e: unknown): number | undefined => {
  const m = /(?:^|\/\.load-[0-9a-f]+\.mjs(?:\?h=[0-9a-f]+)?):(\d+)/m.exec(String((e as Error)?.stack ?? ''))
  return m ? Number(m[1]) : undefined
}

/**
 * The workflows folder: every .ts or .js file is one definition. A file that fails to load keeps the last good version of it
 * (and shows the error by file and line). Each good load is also copied to `.versions/`, so a run on an older version can still
 * replay after a restart even when the file was edited in place.
 */
export class Loader implements Resolver {
  private defs = new Map<string, Map<string, Loaded>>()
  private errs = new Map<string, WorkflowLoadError>()
  private seen = new Map<string, string>() // file -> hash of the source last loaded
  private watcher?: fs.FSWatcher
  private timer?: NodeJS.Timeout
  onChange?: () => void
  constructor(readonly dir: string) {}

  private get versions(): string { return path.join(this.dir, '.versions') }

  resolve(name: string, version?: string): WorkflowDef | undefined {
    const vs = this.defs.get(name)
    return version === undefined ? this.latest(name) : vs?.get(version)?.def
  }
  latest(name: string): WorkflowDef | undefined {
    const vs = [...(this.defs.get(name)?.keys() ?? [])].sort(cmpVersion)
    return vs.length ? this.defs.get(name)!.get(vs.at(-1)!)!.def : undefined
  }
  errors = (): WorkflowLoadError[] => [...this.errs.values()]
  definitions(runs: (name: string, version: string) => number): WorkflowDefinitionView[] {
    const out: WorkflowDefinitionView[] = []
    for (const [name, vs] of this.defs) {
      const newest = [...vs.keys()].sort(cmpVersion).at(-1)
      for (const [version, l] of vs) out.push({ name, version, ...(l.def.description ? { description: l.def.description } : {}), file: l.file, latest: version === newest, loadedAt: l.loadedAt, runs: runs(name, version) })
    }
    return out.sort((a, b) => a.name.localeCompare(b.name) || cmpVersion(b.version, a.version))
  }

  /** Reads the folder: new and changed files load, vanished files drop their error. Older versions already loaded stay. */
  async scan(): Promise<void> {
    fs.mkdirSync(this.dir, { recursive: true })
    const files = fs.readdirSync(this.dir).filter((f) => !f.startsWith('.') && EXT.test(f))
    for (const f of [...this.errs.keys()]) if (!files.includes(f)) this.errs.delete(f)
    for (const f of files) await this.loadFile(f)
    await this.loadRetired()
    this.onChange?.()
  }

  // ---- the Definitions editor (P84): list, read, check, save and delete the files of the folder ----
  private named(file: string): string {
    if (!FILE.test(file)) throw new HttpError(400, 'A workflow file is named with letters, digits, - _ and ., and ends in .ts, .js, .mts or .mjs.')
    return path.join(this.dir, file)
  }
  /** Every definition file with what it defines and the error it has now. */
  list(): WorkflowFileView[] {
    if (!fs.existsSync(this.dir)) return []
    return fs.readdirSync(this.dir).filter((f) => !f.startsWith('.') && EXT.test(f)).sort().map((file) => {
      const st = fs.statSync(path.join(this.dir, file))
      const defines = [...this.defs].flatMap(([name, vs]) => [...vs].filter(([, l]) => l.file === file).map(([version]) => ({ name, version })))
      return { file, size: st.size, at: st.mtimeMs, defines, ...(this.errs.get(file) ? { error: this.errs.get(file)! } : {}) }
    })
  }
  read(file: string): string {
    const full = this.named(file)
    if (!fs.existsSync(full)) throw new HttpError(404, 'No such workflow file.')
    return fs.readFileSync(full, 'utf8')
  }
  /** Loads `src` as a save would and keeps nothing: the definition it makes, or the error by line. */
  async validate(file: string, src: string): Promise<WorkflowFileCheck> {
    this.named(file)
    if (src.length > MAX_SOURCE) return { ok: false, error: { message: 'The file is too large (200 KB at most).' } }
    try {
      const js = /\.m?ts$/.test(file) ? this.toJs(src) : src
      const def = await this.importJs(js, createHash('sha256').update(src).digest('hex').slice(0, 12), file)
      return { ok: true, name: def.name, version: def.version }
    } catch (e) { return { ok: false, error: { ...(lineOf(e) ? { line: lineOf(e) } : {}), message: errMsg(e).slice(0, 400) } } }
  }
  /** Writes the file only when it loads, then rescans. A file that does not load is not written. */
  async save(file: string, src: string): Promise<WorkflowFileCheck> {
    const full = this.named(file)
    const r = await this.validate(file, src)
    if (!r.ok) return r
    fs.mkdirSync(this.dir, { recursive: true })
    const tmp = path.join(this.dir, `.save-${process.pid}-${Date.now()}`)
    fs.writeFileSync(tmp, src)
    fs.renameSync(tmp, full)
    await this.scan()
    return { ...r, saved: true }
  }
  /** Removes the file. Versions a run may still replay stay loaded from their saved copies. */
  async remove(file: string): Promise<void> {
    const full = this.named(file)
    if (!fs.existsSync(full)) throw new HttpError(404, 'No such workflow file.')
    fs.rmSync(full)
    this.errs.delete(file)
    this.seen.delete(file)
    for (const [name, vs] of this.defs) { for (const [v, l] of vs) if (l.file === file) vs.delete(v); if (!vs.size) this.defs.delete(name) }
    await this.scan()
  }

  async loadFile(file: string): Promise<void> {
    const full = path.join(this.dir, file)
    try {
      const src = fs.readFileSync(full, 'utf8')
      const hash = createHash('sha256').update(src).digest('hex').slice(0, 12)
      if (this.seen.get(file) === hash) return
      const js = /\.m?ts$/.test(file) ? this.toJs(src) : src
      const def = await this.importJs(js, hash, `${file}`)
      this.errs.delete(file)
      this.seen.set(file, hash)
      this.add(def, file)
      fs.mkdirSync(this.versions, { recursive: true })
      fs.writeFileSync(path.join(this.versions, `${def.name}@${def.version}.mjs`), js)
    } catch (e) {
      this.errs.set(file, { file, ...(lineOf(e) ? { line: lineOf(e) } : {}), message: errMsg(e).slice(0, 400), at: Date.now() })
    }
  }
  private toJs(src: string): string {
    if (!strip) throw new Error('This Node cannot read TypeScript. Write the file as .js, or update the app.')
    return strip(src, { mode: 'strip' })
  }
  private async importJs(js: string, hash: string, label: string): Promise<WorkflowDef> {
    fs.mkdirSync(this.versions, { recursive: true })
    const tmp = path.join(this.versions, `.load-${hash}.mjs`) // dot-prefixed: never taken for a definition
    fs.writeFileSync(tmp, js)
    try {
      const mod = (await import(`${pathToFileURL(tmp).href}?h=${hash}`)) as { default?: unknown } & Record<string, unknown>
      return this.check((mod.default ?? mod) as Record<string, unknown>, label)
    } finally { fs.rmSync(tmp, { force: true }) }
  }
  private check(d: Record<string, unknown>, label: string): WorkflowDef {
    if (typeof d.name !== 'string' || !NAME.test(d.name)) throw new Error(`${label}: "name" must be 1 to 64 letters, digits, . - or _.`)
    const version = d.version === undefined ? '1' : String(d.version)
    if (!NAME.test(version)) throw new Error(`${label}: "version" must be short text or a number.`)
    if (typeof d.run !== 'function') throw new Error(`${label}: export default { name, version, run(w, input) { ... } }.`)
    if (d.concurrency !== undefined && (!Number.isInteger(d.concurrency) || (d.concurrency as number) < 1 || (d.concurrency as number) > 1000)) throw new Error(`${label}: "concurrency" must be a whole number from 1 to 1000.`)
    const triggers = triggersOf(d.triggers, label)
    return { name: d.name, version, ...(triggers ? { triggers } : {}), ...(d.concurrency !== undefined ? { concurrency: d.concurrency as number } : {}), ...(typeof d.description === 'string' ? { description: d.description.slice(0, 300) } : {}), run: d.run as WorkflowDef['run'] }
  }
  private add(def: WorkflowDef, file: string): void {
    const vs = this.defs.get(def.name) ?? new Map<string, Loaded>()
    vs.set(def.version, { def, file, loadedAt: Date.now() })
    this.defs.set(def.name, vs)
  }
  /** Versions a run may still need whose file now says something else (or is gone): the copies from earlier loads. */
  private async loadRetired(): Promise<void> {
    if (!fs.existsSync(this.versions)) return
    for (const f of fs.readdirSync(this.versions)) {
      const m = /^(.+)@(.+)\.mjs$/.exec(f)
      if (!m || this.defs.get(m[1]!)?.has(m[2]!)) continue
      try {
        const js = fs.readFileSync(path.join(this.versions, f), 'utf8')
        this.add(await this.importJs(js, createHash('sha256').update(js).digest('hex').slice(0, 12), f), `.versions/${f}`)
      } catch { /* a copy that no longer loads is just not available */ }
    }
  }

  /** Hot reload: a change in the folder rescans after a short pause. */
  watch(): void {
    if (this.watcher) return
    fs.mkdirSync(this.dir, { recursive: true })
    try {
      this.watcher = fs.watch(this.dir, (_e, f) => {
        if (f && (f.startsWith('.') || !EXT.test(f))) return
        clearTimeout(this.timer)
        this.timer = setTimeout(() => void this.scan(), 300)
        this.timer.unref()
      })
      this.watcher.on('error', () => this.unwatch())
    } catch { /* no watcher here: the periodic tick rescans */ }
  }
  unwatch(): void { this.watcher?.close(); this.watcher = undefined; clearTimeout(this.timer) }
}
