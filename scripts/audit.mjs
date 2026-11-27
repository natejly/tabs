// pnpm audit:deps — fails on high/critical advisories not excused in scripts/audit-allow.json (entries expire via `until`),
// and on floating dependency specs (the `@anthropic-ai/sdk: latest` drift problem). Usage: node scripts/audit.mjs [audit.json]
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const BLOCKING = ['high', 'critical']

// advisories from `pnpm audit --json` split into excused / blocking. Expired or missing allow entries do not excuse.
export function evaluate(audit, allow, now = new Date()) {
  const rows = Object.values(audit.advisories || {}).filter((a) => BLOCKING.includes(a.severity)).map((a) => {
    const id = a.github_advisory_id
    const e = allow.find((x) => x.id === id && (!x.module || x.module === a.module_name))
    const expired = e && new Date(e.until + 'T23:59:59Z') < now
    return { severity: a.severity, module: a.module_name, id, url: a.url, path: a.findings?.[0]?.paths?.[0] || '', status: e && !expired ? 'allowed' : expired ? 'EXPIRED' : 'BLOCKING', reason: e?.reason }
  })
  return { rows, failing: rows.filter((r) => r.status !== 'allowed') }
}

// "file:" is fine for vendored tarballs inside the repo (xlsx); anything leaving the package dir is not.
export function badSpec(spec) {
  const s = String(spec).trim()
  if (['', '*', 'latest', 'next', 'beta'].includes(s)) return true
  if (/^file:/.test(s)) return s.includes('..') || s.startsWith('file:/')
  return /^(git(\+\w+)?:|github:|https?:|[\w.-]+\/[\w.-]+(#.*)?$)/.test(s)
}

export function floatingDeps(pkg, name = pkg.name) {
  const out = []
  for (const sec of ['dependencies', 'devDependencies', 'optionalDependencies'])
    for (const [dep, spec] of Object.entries(pkg[sec] || {})) if (badSpec(spec)) out.push(`${name}: ${sec}.${dep} = "${spec}"`)
  return out
}

function main() {
  const root = resolve(fileURLToPath(import.meta.url), '../..')
  const arg = process.argv[2]
  let raw
  if (arg) raw = readFileSync(arg, 'utf8')
  else raw = spawnSync('pnpm', ['audit', '--json'], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 }).stdout // exits 1 when vulns exist
  const audit = JSON.parse(raw)
  const allow = JSON.parse(readFileSync(resolve(root, 'scripts/audit-allow.json'), 'utf8'))
  const { rows, failing } = evaluate(audit, allow)
  for (const r of rows) console.log(`${r.status.padEnd(8)} ${r.severity.padEnd(8)} ${r.module.padEnd(20)} ${r.id}  ${r.path.slice(-60)}`)
  const pkgs = [resolve(root, 'package.json'), ...readdirSync(resolve(root, 'packages')).map((d) => resolve(root, 'packages', d, 'package.json')).filter(existsSync)]
  const floating = pkgs.flatMap((p) => floatingDeps(JSON.parse(readFileSync(p, 'utf8'))))
  for (const f of floating) console.log(`FLOATING ${f}`)
  console.log(`\n${rows.length} high/critical (${rows.length - failing.length} allowed, ${failing.length} failing), ${floating.length} floating specs`)
  process.exit(failing.length || floating.length ? 1 : 0)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main()
