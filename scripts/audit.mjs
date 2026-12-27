// pnpm audit:deps — fails on high/critical advisories not excused in scripts/audit-allow.json (entries expire via `until`), on an exception
// whose package has moved on, and on floating dependency specs (the `@anthropic-ai/sdk: latest` drift problem). Needs the network and the
// lockfile, not an install. Runs nightly (dependency-check.yml) and before a release build (release.yml). Usage: node scripts/audit.mjs [audit.json]
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const BLOCKING = ['high', 'critical']
export const WARN_DAYS = 14

const endOf = (e) => new Date(e.until + 'T23:59:59Z')

// advisories from `pnpm audit --json` split into excused / blocking. Expired or missing allow entries do not excuse.
export function evaluate(audit, allow, now = new Date()) {
  const rows = Object.values(audit.advisories || {}).filter((a) => BLOCKING.includes(a.severity)).map((a) => {
    const id = a.github_advisory_id
    const mine = allow.filter((x) => x.id === id && (!x.module || x.module === a.module_name))
    const live = mine.filter((x) => endOf(x) >= now) // an unreadable date counts as expired
    // `version` ties the reason to the copy it was written about, so every installed copy needs an exception of its own
    const lacking = (entries) => (a.findings?.length ? a.findings : [{}]).filter((f) => !entries.some((x) => !x.version || x.version === f.version))
    const open = lacking(live)
    const status = !open.length ? 'allowed' : lacking(mine).length ? 'BLOCKING' : 'EXPIRED'
    const shown = open.length ? open : a.findings ?? []
    return { severity: a.severity, module: a.module_name, versions: shown.map((f) => f.version).filter(Boolean), id, url: a.url, path: shown[0]?.paths?.[0] || '', status }
  })
  return { rows, failing: rows.filter((r) => r.status !== 'allowed') }
}

/** Package name -> versions in pnpm-lock.yaml. Reads the `packages:` keys by hand: there is no YAML dependency at the repo root. */
export function lockedVersions(lock) {
  const out = new Map()
  const body = /^packages:\n([\s\S]*?)(?:^\S|$(?![\s\S]))/m.exec(lock)?.[1] ?? ''
  for (const [, name, version] of body.matchAll(/^ {2}'?(@?[^@'\s]+)@([^'\n]+?)'?:$/gm)) out.set(name, [...(out.get(name) ?? []), version])
  return out
}

/** Exceptions for a package, or a version of it, that the lockfile no longer has. */
export function staleAllow(allow, lock) {
  const locked = lockedVersions(lock)
  return allow.filter((e) => e.module && !(e.version ? locked.get(e.module)?.includes(e.version) : locked.has(e.module)))
}

/** Exceptions that still count but end within `days`. */
export function expiringAllow(allow, now = new Date(), days = WARN_DAYS) {
  return allow.filter((e) => endOf(e) >= now && endOf(e) - now <= days * 864e5)
}

const inPackage = (p) => !p.includes('..') && !p.startsWith('/')
/** A relative path from `dir` to a file that exists inside `root`. */
export const inRepo = (dir, root) => (p) => !p.startsWith('/') && !relative(root, resolve(dir, p)).startsWith('..') && existsSync(resolve(dir, p))

// "file:" is fine for a vendored tarball checked in to this repo (xlsx); anything outside it is not. Without `ok` only the package's own folder counts.
export function badSpec(spec, ok = inPackage) {
  const s = String(spec).trim()
  if (['', '*', 'latest', 'next', 'beta'].includes(s)) return true
  if (/^file:/.test(s)) return !ok(s.slice(5))
  return /^(git(\+\w+)?:|github:|https?:|[\w.-]+\/[\w.-]+(#.*)?$)/.test(s)
}

export function floatingDeps(pkg, name = pkg.name, ok = undefined) {
  const out = []
  for (const sec of ['dependencies', 'devDependencies', 'optionalDependencies'])
    for (const [dep, spec] of Object.entries(pkg[sec] || {})) if (badSpec(spec, ok)) out.push(`${name}: ${sec}.${dep} = "${spec}"`)
  return out
}

/** The advisories, or an error. pnpm prints `{"error":…}` when the registry does not answer; that must not read as "no advisories". */
export function parseAudit(raw) {
  let audit
  try { audit = JSON.parse(raw) } catch { return { error: 'pnpm audit gave no readable answer' } }
  if (!audit?.advisories) return { error: audit?.error?.message || 'pnpm audit gave no advisory list' }
  return audit
}

function main() {
  const root = resolve(fileURLToPath(import.meta.url), '../..')
  const read = (p) => readFileSync(resolve(root, p), 'utf8')
  const arg = process.argv[2]
  const audit = parseAudit(arg ? readFileSync(arg, 'utf8') : spawnSync('pnpm', ['audit', '--json'], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 }).stdout) // exits 1 when vulns exist
  if (audit.error) { console.error(`Dependencies were NOT checked: ${audit.error}`); process.exit(1) }
  const allow = JSON.parse(read('scripts/audit-allow.json'))
  const { rows, failing } = evaluate(audit, allow)
  for (const r of rows) console.log(`${r.status.padEnd(8)} ${r.severity.padEnd(8)} ${[r.module, r.versions.join(', ')].filter(Boolean).join('@').padEnd(28)} ${r.id}  ${r.path.slice(-60)}`)
  const stale = staleAllow(allow, read('pnpm-lock.yaml'))
  for (const e of stale) console.log(`STALE    ${e.id} ${e.module}${e.version ? `@${e.version}` : ''} is not in the lockfile: remove it from scripts/audit-allow.json`)
  for (const e of expiringAllow(allow)) console.log(`${process.env.GITHUB_ACTIONS ? '::warning::' : 'WARNING  '}${e.id} ${e.module}: the exception ends ${e.until}. Update the package, or check the reason again and give a new date`)
  const pkgs = [resolve(root, 'package.json'), ...readdirSync(resolve(root, 'packages')).map((d) => resolve(root, 'packages', d, 'package.json')).filter(existsSync)]
  const floating = pkgs.flatMap((p) => floatingDeps(JSON.parse(readFileSync(p, 'utf8')), undefined, inRepo(dirname(p), root)))
  for (const f of floating) console.log(`FLOATING ${f}`)
  console.log(`\n${rows.length} high/critical (${rows.length - failing.length} allowed, ${failing.length} failing), ${stale.length} stale exceptions, ${floating.length} floating specs`)
  process.exit(failing.length || stale.length || floating.length ? 1 : 0)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main()
