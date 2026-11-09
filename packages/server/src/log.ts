import fs from 'node:fs'
import path from 'node:path'
import { redact, redactDeep } from './redact.js'

export type Level = 'debug' | 'info' | 'warn' | 'error'
const RANK: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 }
const DEFAULT_MAX = 5 * 1024 * 1024

let root = ''
let file = ''
let maxBytes = DEFAULT_MAX
let busy = false

/** `dataRoot` is the server data dir (`:memory:` skips the file). Log file is created on the first line. */
export function initLog(dataRoot: string, o?: { maxBytes?: number }): void {
  root = !dataRoot || dataRoot === ':memory:' ? '' : dataRoot
  file = ''
  maxBytes = o?.maxBytes ?? DEFAULT_MAX
}

/** The data root the log writes under ('' for `:memory:`/unset); other debug artifacts live beside the logs. */
export const logRoot = (): string => root

function level(): Level {
  const v = process.env.BOATHOUSE_LOG_LEVEL?.toLowerCase()
  return v === 'debug' || v === 'info' || v === 'warn' || v === 'error' ? v : 'info'
}

function plain(v: unknown, depth = 0): unknown {
  if (v instanceof Error) return v.message
  if (depth > 6 || !v || typeof v !== 'object') return v
  if (Array.isArray(v)) return v.map((x) => plain(x, depth + 1))
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x, depth + 1)]))
}

function emit(lv: Level, line: string): void {
  if (lv === 'error') console.error(line)
  else if (lv === 'warn') console.warn(line)
  else process.stderr.write(`${line}\n`)
}

function open(): boolean {
  if (file) return true
  if (!root) return false
  try {
    const logs = path.join(root, 'logs')
    fs.mkdirSync(logs, { recursive: true, mode: 0o700 })
    file = path.join(logs, 'server.log')
    fs.closeSync(fs.openSync(file, 'a', 0o600))
    fs.chmodSync(file, 0o600)
    return true
  } catch {
    return false
  }
}

/** Current file plus `.1` and `.2`. ponytail: size cap, three files; switch to dates if that is too coarse. */
function rotate(): void {
  const slot = (i: number) => (i === 0 ? file : `${file}.${i}`)
  fs.rmSync(slot(2), { force: true })
  if (fs.existsSync(slot(1))) fs.renameSync(slot(1), slot(2))
  if (fs.existsSync(slot(0))) fs.renameSync(slot(0), slot(1))
  fs.closeSync(fs.openSync(file, 'a', 0o600))
  fs.chmodSync(file, 0o600)
}

function append(line: string): void {
  if (busy || !open()) return
  busy = true
  try {
    const size = fs.statSync(file).size
    if (size > 0 && size + line.length + 1 > maxBytes) rotate()
    fs.appendFileSync(file, `${line}\n`)
  } catch { /* a log line must not break the caller */ } finally { busy = false }
}

function write(lv: Level, scope: string, msg: string, fields?: Record<string, unknown>): void {
  if (RANK[lv] < RANK[level()]) return
  const line = JSON.stringify({ ts: new Date().toISOString(), level: lv, scope, msg: redact(msg), fields: redactDeep(plain(fields ?? {})) })
  emit(lv, line)
  if (process.env.BOATHOUSE_STDERR_LOGFILE !== '1') append(line) // the desktop already redirects our stderr into this same file
}

export const log = {
  debug(scope: string, msg: string, fields?: Record<string, unknown>) { write('debug', scope, msg, fields) },
  info(scope: string, msg: string, fields?: Record<string, unknown>) { write('info', scope, msg, fields) },
  warn(scope: string, msg: string, fields?: Record<string, unknown>) { write('warn', scope, msg, fields) },
  error(scope: string, msg: string, fields?: Record<string, unknown>) { write('error', scope, msg, fields) },
}
