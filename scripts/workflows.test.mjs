// Static checks of the GitHub workflow files and the shipping config: the nightly and release ones run seldom or never, so this is what notices a broken guard. `pnpm test:scoped` runs it for any change in .github/workflows.
// No YAML dependency at the repo root, so a small indentation parser reads the mapping structure (keys, nesting, scalars); lists and block scalars are kept as raw text.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const read = (p) => readFileSync(resolve(root, p), 'utf8')

/** Mapping structure only: { key: scalar | nested object }. Block scalars (`|`) and list items are skipped. */
export function parseMap(text) {
  const top = {}
  const stack = [{ indent: -1, obj: top }]
  let block = -1
  for (const raw of text.split('\n')) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue
    const indent = raw.length - raw.trimStart().length
    if (block >= 0) { if (indent > block) continue; block = -1 }
    const line = raw.trim()
    if (line.startsWith('- ')) continue
    const m = /^([A-Za-z0-9_.-]+):(?:\s+(.*))?$/.exec(line)
    if (!m) continue
    while (stack[stack.length - 1].indent >= indent) stack.pop()
    const parent = stack[stack.length - 1].obj
    const val = m[2]?.replace(/\s+#.*$/, '')
    if (val === undefined || val === '') { const o = {}; parent[m[1]] = o; stack.push({ indent, obj: o }) } else {
      parent[m[1]] = val
      if (/^[|>][+-]?$/.test(val)) block = indent
    }
  }
  return top
}

const wf = (n) => read(`.github/workflows/${n}`)

test('parser reads nesting and skips block scalars', () => {
  const t = parseMap('a: 1\nb:\n  c: x # note\n  run: |\n    d: 2\n  e: y\n')
  assert.deepEqual(t, { a: '1', b: { c: 'x', run: '|', e: 'y' } })
})

test('every workflow limits the token to read, release.yml alone writes', () => {
  for (const n of ['pr.yml', 'ci.yml', 'full-e2e.yml', 'dependency-check.yml']) assert.deepEqual(parseMap(wf(n)).permissions, { contents: 'read' }, n)
  assert.equal(parseMap(wf('release.yml')).permissions.contents, 'write')
})

test('ci.yml: the parts of the server tests are all there, and the test script takes one', () => {
  const t = wf('ci.yml'), parts = [...t.matchAll(/pkg: server, part: (\d+)\/(\d+)/g)].map((m) => [Number(m[1]), Number(m[2])])
  assert.ok(parts.length > 1)
  assert.deepEqual(parts, parts.map((_, i) => [i + 1, parts.length]))
  assert.ok(t.includes("--test-shard={0}"))
  assert.ok(JSON.parse(read('packages/server/package.json')).scripts.test.includes(' $TEST_PART src/'))
})

test('pr.yml: timeout and a per-PR concurrency group that cancels the older run', () => {
  const y = parseMap(wf('pr.yml'))
  assert.equal(y.jobs.scoped['timeout-minutes'], '30')
  assert.match(y.concurrency.group, /github\.event\.pull_request\.number/)
  assert.equal(y.concurrency['cancel-in-progress'], 'true')
})

test('release.yml: secrets preflight comes before checkout and install, and prints names only', () => {
  const t = wf('release.yml')
  const pre = t.indexOf('Check secrets are set')
  assert.ok(pre > 0)
  assert.ok(pre < t.indexOf('actions/checkout'))
  assert.ok(pre < t.indexOf('pnpm install'))
  for (const n of ['CSC_LINK', 'CSC_KEY_PASSWORD', 'APPLE_API_KEY_B64', 'APPLE_API_KEY_ID', 'APPLE_API_ISSUER']) assert.ok(t.slice(pre, t.indexOf('actions/checkout')).includes(n), n)
  assert.ok(!/echo[^\n]*\$\{?CSC_/.test(t.slice(pre, t.indexOf('actions/checkout'))), 'must not echo a secret value')
})

test('release.yml: release create is not swallowed, a published release is not overwritten, only the one feed is uploaded', () => {
  const t = wf('release.yml')
  assert.ok(!/gh release create[^\n]*\|\|\s*true/.test(t), 'create must not end in || true')
  assert.ok(!/\*\.yml/.test(t), 'no *.yml glob (it uploads builder-debug.yml)')
  assert.match(t, /release not found/)
  assert.match(t, /already published/)
  assert.match(t, /latest-mac\.yml/)
  assert.ok(!/beta-mac/.test(t), 'electron-builder never writes beta-mac.yml here (release-check.test.mjs)')
  // --clobber only ever comes from the draft branch
  assert.ok(!/gh release upload[^\n]*--clobber/.test(t))
  assert.match(t, /clobber="--clobber"/)
})

test('the dependency check runs nightly from a file of its own and before a release is installed or built, and its failure counts', () => {
  const nightly = wf('dependency-check.yml'), rel = wf('release.yml')
  const y = parseMap(nightly)
  assert.match(nightly, /^ {2}schedule:\n {4}- cron: '\d+ \d+ \* \* \*'/m)
  // GitHub switches a workflow off as a whole: sharing a file with the slow suite would switch this off with it
  assert.deepEqual(Object.keys(y.jobs), ['dependencies'])
  assert.equal(y.jobs.dependencies['timeout-minutes'], '10')
  assert.match(nightly, /^\s+- run: pnpm audit:deps\b/m)
  const at = rel.search(/^\s+run: pnpm audit:deps$/m)
  assert.ok(at > rel.indexOf('actions/checkout'))
  for (const later of ['run: pnpm install', 'run: pnpm package']) assert.ok(at < rel.indexOf(later), later)
  for (const t of [nightly, rel]) assert.ok(!/continue-on-error|audit:deps[^\n]*\|\|/.test(t), 'must be able to fail the run')
  assert.equal(JSON.parse(read('package.json')).scripts['audit:deps'], 'node scripts/audit.mjs')
})

test('plist pairing: every usage string in the Info.plist has its entitlement', () => {
  const cfg = read('packages/desktop/electron-builder.config.mjs')
  const plist = read('packages/desktop/build/entitlements.mac.plist')
  const pairs = { NSMicrophoneUsageDescription: 'com.apple.security.device.audio-input', NSCameraUsageDescription: 'com.apple.security.device.camera', NSLocationUsageDescription: 'com.apple.security.personal-information.location', NSLocationWhenInUseUsageDescription: 'com.apple.security.personal-information.location', NSAppleEventsUsageDescription: 'com.apple.security.automation.apple-events' }
  for (const [usage, ent] of Object.entries(pairs)) if (cfg.includes(`${usage}:`)) assert.match(plist, new RegExp(`<key>${ent.replace(/\./g, '\\.')}</key>\\s*<true/>`), `${usage} needs ${ent}`)
})

test('shipping.md names the real artifacts', () => {
  const doc = read('docs/shipping.md')
  assert.ok(!/Boathouse-<v>|Boathouse-\*\.dmg/.test(doc))
  assert.ok(!/Boathouse\.app/.test(doc))
  assert.ok(!/spctl[^\n]*-t open/.test(doc))
  assert.match(doc, /Tabs-<v>-arm64\.dmg/)
  assert.match(doc, /device\.camera/)
  assert.match(doc, /personal-information\.location/)
})

/** The text of one job, comments dropped: what it may do is judged on what runs. */
const job = (n, name) => {
  const lines = wf(n).split('\n').filter((l) => !/^\s*#/.test(l)).map((l) => l.replace(/\s+#.*$/, ''))
  const from = lines.indexOf(`  ${name}:`)
  assert.ok(from > lines.indexOf('jobs:'), `${n} has no job ${name}`)
  const len = lines.slice(from + 1).findIndex((l) => /^ {0,2}\S/.test(l))
  return lines.slice(from, len < 0 ? undefined : from + 1 + len).join('\n')
}
const commands = (text) => [...text.matchAll(/^\s+(?:- )?run: ([^|\s].*)$/gm)].map((m) => m[1])

const scripts = { root: JSON.parse(read('package.json')).scripts, desktop: JSON.parse(read('packages/desktop/package.json')).scripts }
/** Does this command line build the desktop app? Follows `pnpm <script>` and `node scripts/<file>` to the renderer build itself, so a new caller is seen without being listed here. */
function buildsDesktop(cmd, seen = new Set()) {
  if (seen.has(cmd)) return false
  seen.add(cmd)
  if (/electron-vite build/.test(cmd)) return true
  return cmd.split('&&').some((part) => {
    const node = /\bnode (scripts\/[\w-]+\.mjs)/.exec(part)?.[1]
    if (node) { try { const src = read(node); return /'electron-vite', 'build'|desktop', 'build'/.test(src) } catch { return false } }
    const words = part.trim().split(/\s+/)
    if (words[0] !== 'pnpm') return false
    const filter = words.findIndex((w) => w === '--filter' || w === '-F')
    const pkg = filter < 0 ? 'root' : /desktop$/.test(words[filter + 1] ?? '') ? 'desktop' : undefined
    const name = words.filter((w, i) => i > 0 && !w.startsWith('-') && w !== 'run' && !(filter >= 0 && i === filter + 1))[0]
    const next = pkg && scripts[pkg][name]
    return !!next && buildsDesktop(next, seen)
  })
}

test('every job that builds the desktop app has the memory for it', () => {
  // the reader above, on commands whose answer is known
  for (const c of ['pnpm package', 'pnpm test:full', 'pnpm e2e', 'pnpm smoke', 'pnpm test:scoped', 'pnpm --filter @tabs/desktop build']) assert.equal(buildsDesktop(c), true, c)
  for (const c of ['pnpm typecheck', 'pnpm chaos', 'pnpm i18n:check', 'pnpm install --frozen-lockfile', 'pnpm --filter @tabs/desktop build:canvas-kit']) assert.equal(buildsDesktop(c), false, c)
  const found = []
  for (const n of readdirSync(resolve(root, '.github/workflows'))) {
    const y = parseMap(wf(n))
    for (const name of Object.keys(y.jobs)) {
      if (!job(n, name).split('\n').some((l) => buildsDesktop(l.replace(/^\s*(- )?(run: )?/, '')))) continue // every line, so a command inside a `run: |` block counts too
      found.push(`${n} ${name}`)
      const heap = Number(/--max-old-space-size=(\d+)/.exec(y.jobs[name].env?.NODE_OPTIONS ?? y.env?.NODE_OPTIONS ?? '')?.[1])
      assert.ok(heap >= 4096, `${n}, job ${name}: set NODE_OPTIONS: --max-old-space-size=4096, or the renderer build runs out of memory on the runner`)
    }
  }
  assert.deepEqual(found.sort(), ['full-e2e.yml full', 'pr.yml scoped', 'release.yml practice', 'release.yml release'])
})

test('the crash tests of every package run nightly, from a file of their own, and a failure counts', () => {
  const t = wf('crash-tests.yml'), y = parseMap(t)
  assert.match(t, /^ {2}schedule:\n {4}- cron: '\d+ \d+ \* \* \*'/m)
  assert.deepEqual(y.permissions, { contents: 'read' })
  // GitHub switches a workflow off as a whole: in the file of the slow suite they would go off with it
  assert.deepEqual(Object.keys(y.jobs), ['crash'])
  const withChaos = readdirSync(resolve(root, 'packages')).filter((p) => { try { return !!JSON.parse(read(`packages/${p}/package.json`)).scripts?.chaos } catch { return false } })
  assert.deepEqual(/^\s+pkg: \[(.*)\]$/m.exec(t)?.[1].split(', ').sort(), withChaos.sort())
  assert.ok(commands(job('crash-tests.yml', 'crash')).includes('pnpm --filter ./packages/${{ matrix.pkg }} chaos'))
  assert.match(t, /fail-fast: false/)
  assert.ok(!/continue-on-error|\|\|/.test(job('crash-tests.yml', 'crash')))
})

test('release.yml: a practice run cannot release', () => {
  const t = wf('release.yml'), y = parseMap(t), p = job('release.yml', 'practice')
  // unticked by hand, or it is a practice run: the default, a missing input and any other value all are
  assert.equal(y.on.workflow_dispatch.inputs.dry_run.type, 'boolean')
  assert.equal(y.on.workflow_dispatch.inputs.dry_run.default, 'true')
  assert.deepEqual(Object.keys(y.on), ['workflow_dispatch'])
  assert.deepEqual(Object.fromEntries(Object.entries(y.jobs).map(([k, j]) => [k, j.if])), { release: "github.event.inputs.dry_run == 'false'", practice: "github.event.inputs.dry_run != 'false'" })
  // it could not release if it tried: no secret, no token that writes, nothing that uploads
  assert.deepEqual(y.jobs.practice.permissions, { contents: 'read' })
  assert.equal(y.env, undefined, 'an env of the whole workflow would reach the practice run too')
  assert.ok(!/secrets|github\.token|_TOKEN|CSC_|APPLE_|\bgh\b|upload|artifact|curl|git push/i.test(p), 'the practice run must not touch a secret or upload anything')
  assert.match(p, /persist-credentials: false/)
  assert.deepEqual([...p.matchAll(/uses: (\S+?)@/g)].map((m) => m[1]), ['actions/checkout', 'pnpm/action-setup', 'actions/setup-node'])
})

test('release.yml: a practice run builds and checks what a release does, in the same order', () => {
  const steps = ['pnpm install --frozen-lockfile', 'node scripts/release-check.mjs version "$CHANNEL"', 'pnpm package', 'node scripts/release-check.mjs build']
  const y = parseMap(wf('release.yml'))
  for (const name of ['release', 'practice']) {
    const run = commands(job('release.yml', name)).map((c) => c.replace(' >> "$GITHUB_ENV"', ''))
    assert.deepEqual(run.filter((c) => steps.includes(c)), steps, name)
    assert.equal(y.jobs[name].env.TABS_RELEASE_BUILD, "'1'", `${name}: a missing helper must stop the build`)
    assert.equal(y.jobs[name]['runs-on'], 'macos-latest')
  }
  const r = job('release.yml', 'release')
  assert.ok(r.indexOf('release-check.mjs build') < r.indexOf('gh release create'))
})

test('release.yml: a release is refused before anything is installed unless the branch and CI allow it', () => {
  const r = job('release.yml', 'release'), guard = r.indexOf('node scripts/release-check.mjs guard')
  assert.ok(guard > r.indexOf('actions/checkout'))
  assert.ok(guard < r.indexOf('pnpm/action-setup'))
  assert.equal(parseMap(wf('release.yml')).permissions.actions, 'read')
  assert.ok(!/continue-on-error/.test(r))
  assert.match(wf('ci.yml'), /^ {2}push:\n {4}branches: \[build, main\]$/m) // the runs the guard asks for
})

test('release.yml: every file a release needs is uploaded, and a beta always carries the prerelease flag', () => {
  const r = job('release.yml', 'release')
  const up = /^\s+gh release upload "\$tag" (.*) \$clobber$/m.exec(r)?.[1].split(' ')
  assert.deepEqual(up?.sort(), ['*.blockmap', '*.dmg', '*.zip', 'latest-mac.yml', 'tabs-cli.mjs', 'tabs-cli.mjs.sha256'])
  assert.match(r, /prerelease=false; if \[ "\$CHANNEL" = beta \]; then prerelease=true; fi/)
  assert.match(r, /gh release create "\$tag" --draft --prerelease=\$prerelease /)
  assert.match(r, /gh release edit "\$tag" --prerelease=\$prerelease\n/) // a re-run onto a draft made by hand
  for (const f of ['tabs-cli.mjs', 'tabs-cli.mjs.sha256']) assert.ok(read('packaging/install.sh').includes(`$base/${f}`), f)
})
