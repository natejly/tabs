#!/usr/bin/env node
// Scoped QA for a PR: runs only the unit tests related to files changed vs the
// base branch (default origin/build), plus the PR's own Playwright spec at
// packages/desktop/e2e/pr/<branch-slug>.spec.ts if it exists.
// Full suite: `pnpm test:full`. See docs/testing.md.
import { execSync, spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'

const sh = (c) => execSync(c, { encoding: 'utf8' }).trim()
const root = sh('git rev-parse --show-toplevel')
process.chdir(root)
const base = process.env.SCOPED_BASE || 'origin/build'
const dry = process.argv.includes('--dry-run')
const noE2e = process.argv.includes('--no-e2e')
const branch = process.env.SCOPED_SLUG || sh('git rev-parse --abbrev-ref HEAD')
const slug = branch.replace(/[^A-Za-z0-9._-]+/g, '-')

let mb
try { mb = sh(`git merge-base ${base} HEAD`) } catch { mb = base }
const changed = new Set([
  ...sh(`git diff --name-only ${mb}`).split('\n'),
  ...sh('git ls-files --others --exclude-standard').split('\n'),
].filter(Boolean).filter((f) => existsSync(f)))

const pkgs = { 'packages/server': [], 'packages/protocol': [], 'packages/daemon': [], 'packages/desktop': [] }
const tsxArgs = { 'packages/desktop': ['--tsconfig', 'tsconfig.web.json'] }
const add = (pkg, f) => { if (existsSync(join(pkg, f)) && !pkgs[pkg].includes(f)) pkgs[pkg].push(f) }

for (const f of changed) {
  const pkg = Object.keys(pkgs).find((p) => f.startsWith(p + '/'))
  if (!pkg || !/\.(ts|tsx)$/.test(f) || f.includes('/e2e/')) continue
  const rel = relative(pkg, f)
  if (/\.test\.tsx?$/.test(rel)) { add(pkg, rel); continue }
  const stem = basename(rel).replace(/\.tsx?$/, '')
  // sibling foo.test.ts, foo-*.test.ts, and desktop's src/test/foo*.test.ts
  for (const dir of [dirname(rel), 'src/test']) {
    const abs = join(pkg, dir)
    if (!existsSync(abs)) continue
    for (const t of readdirSync(abs)) {
      if (/\.test\.ts$/.test(t) && (t === `${stem}.test.ts` || t.startsWith(`${stem}-`) || t.startsWith(`${stem}.`))) add(pkg, join(dir, t))
    }
  }
}
if (['packages/protocol/src/display.ts', 'packages/desktop/src/renderer/src/lib/statusClock.ts', 'packages/desktop/src/renderer/src/lib/typing.ts', 'clients/browser-extension/display.js'].some((f) => changed.has(f))) add('packages/protocol', 'src/displayWeb.test.ts')
if (changed.has('ios/BoathouseKit/Sources/BoathouseKit/Parity.swift')) add('packages/desktop', 'src/test/nav.test.ts') // nav.test.ts diffs it against lib/nav.ts

const scriptTests = []
for (const f of changed) {
  if (!/^(scripts|clients)\//.test(f) || f.includes('..')) continue // clients/: the browser extension's plain-JS modules, tested as *.test.mjs
  if (/\.test\.(ts|mjs)$/.test(f) && existsSync(f)) { if (!scriptTests.includes(f)) scriptTests.push(f); continue }
  const stem = basename(f).replace(/\.[^.]+$/, '')
  for (const ext of f.startsWith('clients/') ? ['mjs'] : ['ts', 'mjs']) {
    const t = join(dirname(f), `${stem}.test.${ext}`)
    if (existsSync(t) && !scriptTests.includes(t)) scriptTests.push(t)
  }
}

const spec = `packages/desktop/e2e/pr/${slug}.spec.ts`
const hasSpec = existsSync(spec)
console.log(`scoped QA vs ${base} (${mb.slice(0, 8)}), ${changed.size} changed files, slug "${slug}"`)
for (const [p, ts] of Object.entries(pkgs)) if (ts.length) console.log(`  ${p}: ${ts.join(' ')}`)
if (scriptTests.length) console.log(`  scripts: ${scriptTests.join(' ')}`)
console.log(hasSpec ? `  e2e: ${spec}` : `  e2e: none (no ${spec})`)
if (dry) process.exit(0)

let failed = false
const run = (cmd, args, cwd) => {
  console.log(`\n$ (${cwd}) ${cmd} ${args.join(' ')}`)
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit' })
  if (r.status !== 0) failed = true
}
for (const [p, ts] of Object.entries(pkgs)) {
  if (!ts.length) continue
  const timeout = p === 'packages/server' ? ['--test-timeout=120000'] : []
  run('pnpm', ['exec', 'tsx', ...(tsxArgs[p] || []), '--test', ...timeout, ...ts], p)
}
if (scriptTests.length) {
  run('pnpm', ['exec', 'tsx', '--test', ...scriptTests.map((f) => join(root, f))], 'packages/server')
}
if (hasSpec && !noE2e) {
  run('node', ['scripts/build-canvas-kit.mjs'], 'packages/desktop')
  run('pnpm', ['exec', 'electron-vite', 'build'], 'packages/desktop')
  run('pnpm', ['exec', 'playwright', 'test', '-c', 'e2e/playwright.config.ts', `e2e/pr/${slug}.spec.ts`], 'packages/desktop')
}
if (!Object.values(pkgs).some((t) => t.length) && !scriptTests.length && !hasSpec) console.log('nothing scoped to run; write a spec under packages/desktop/e2e/pr/ for UI changes')
process.exit(failed ? 1 : 0)
