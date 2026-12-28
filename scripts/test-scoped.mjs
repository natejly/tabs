#!/usr/bin/env node
// Scoped QA for a PR: runs only the unit tests related to files changed vs the
// base branch (default origin/build), plus the PR's own Playwright spec at
// packages/desktop/e2e/pr/<branch-slug>.spec.ts if it exists.
// Full suite: `pnpm test:full`. See docs/testing.md.
import { execSync, spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'
import { flagsFromTestScript } from './test-scoped-flags.mjs'

const sh = (c) => execSync(c, { encoding: 'utf8' }).trim()
const root = sh('git rev-parse --show-toplevel')
process.chdir(root)
const printFlags = process.argv.includes('--print-flags')
const base = process.env.SCOPED_BASE || 'origin/build'
const dry = process.argv.includes('--dry-run')
const noE2e = process.argv.includes('--no-e2e')
const branch = process.env.SCOPED_SLUG || sh('git rev-parse --abbrev-ref HEAD')
const slug = branch.replace(/[^A-Za-z0-9._-]+/g, '-')

const pkgs = { 'packages/server': [], 'packages/protocol': [], 'packages/daemon': [], 'packages/desktop': [], 'packages/backup-watch': [] }
// Flags come from each package's own `test` script, so the two cannot drift apart.
const pkgFlags = (pkg) => flagsFromTestScript(JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8')).scripts?.test ?? '', pkg)

if (printFlags) { // before any git diff; used by test-scoped.test.mjs
  console.log(JSON.stringify(Object.fromEntries(Object.keys(pkgs).map((p) => [p, pkgFlags(p)]))))
  process.exit(0)
}

let mb
try { mb = sh(`git merge-base ${base} HEAD`) } catch { mb = base }
const touched = [
  ...sh(`git diff --name-only ${mb}`).split('\n'),
  ...sh('git ls-files --others --exclude-standard').split('\n'),
].filter(Boolean)
const changed = new Set(touched.filter((f) => existsSync(f)))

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
// These hold a rule for every server file, whatever its name.
if ([...changed].some((f) => /^packages\/server\/src\/.*\.ts$/.test(f) && !f.endsWith('.test.ts'))) for (const t of ['rawctx', 'routeclass', 'plugins/contract']) add('packages/server', `src/${t}.test.ts`)
// Its setup.mjs and rules.json are not TypeScript, so the loop above skips them. It is small: any change runs all of it.
const watch = 'packages/backup-watch'
if (touched.some((f) => f.startsWith(`${watch}/`)) && existsSync(join(watch, 'src'))) for (const t of readdirSync(join(watch, 'src'))) if (t.endsWith('.test.ts')) add(watch, join('src', t))
if (['packages/protocol/src/display.ts', 'packages/desktop/src/renderer/src/lib/statusClock.ts', 'packages/desktop/src/renderer/src/lib/typing.ts', 'clients/browser-extension/display.js'].some((f) => changed.has(f))) add('packages/protocol', 'src/displayWeb.test.ts')
if (changed.has('ios/TabsKit/Sources/TabsKit/Parity.swift')) add('packages/desktop', 'src/test/nav.test.ts') // nav.test.ts diffs it against lib/nav.ts

const scriptTests = []
if (changed.has('pnpm-lock.yaml')) scriptTests.push('scripts/audit.test.mjs', 'scripts/node-gyp-headers.test.mjs') // offline: an updated package must not leave its audit exception behind, or break the packaging tools' node-gyp
for (const f of changed) {
  if (!/^(scripts|clients)\//.test(f) || f.includes('..')) continue // clients/: the browser extension's plain-JS modules, tested as *.test.mjs
  if (/\.test\.(ts|mjs)$/.test(f) && existsSync(f)) { if (!scriptTests.includes(f)) scriptTests.push(f); continue }
  const stem = basename(f).replace(/\.[^.]+$/, '')
  for (const ext of f.startsWith('clients/') ? ['mjs'] : ['ts', 'mjs']) {
    const t = join(dirname(f), `${stem}.test.${ext}`)
    if (existsSync(t) && !scriptTests.includes(t)) scriptTests.push(t)
  }
}

// The setup of a hosted server is shell, firewall and systemd files, all tested by one file. A removed one counts too.
const hosted = 'scripts/hosted-setup.test.mjs'
if (touched.some((f) => f.startsWith('packaging/hosted/')) && existsSync(hosted) && !scriptTests.includes(hosted)) scriptTests.push(hosted)

// A workflow is checked by this file only: nothing else notices a guard or a setting that went missing.
const workflows = 'scripts/workflows.test.mjs'
if (touched.some((f) => f.startsWith('.github/workflows/')) && existsSync(workflows) && !scriptTests.includes(workflows)) scriptTests.push(workflows)
// What a release holds, and the name of its update feed, also depend on these: another electron-builder version can change both.
const release = 'scripts/release-check.test.mjs'
if (touched.some((f) => /^(packages\/desktop\/(package\.json|electron-builder\.config\.mjs|scripts\/build-sck\.mjs)|scripts\/(package|native-helpers)\.mjs)$/.test(f)) && existsSync(release) && !scriptTests.includes(release)) scriptTests.push(release)

const spec = `packages/desktop/e2e/pr/${slug}.spec.ts`
const hasSpec = existsSync(spec)
console.log(`scoped QA vs ${base} (${mb.slice(0, 8)}), ${changed.size} changed files, slug "${slug}"`)
for (const [p, ts] of Object.entries(pkgs)) if (ts.length) {
  const { pre, post } = pkgFlags(p)
  console.log(`  ${p}: ${ts.join(' ')}`)
  console.log(`    flags: ${[...pre, '--test', ...post].join(' ')}`)
}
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
  const { pre, post } = pkgFlags(p)
  run('pnpm', ['exec', 'tsx', ...pre, '--test', ...post, ...ts], p)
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
