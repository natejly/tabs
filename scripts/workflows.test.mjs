// Static checks of the GitHub workflow files and the shipping config. Actions cannot run (billing), so this guards the shape only.
// No YAML dependency at the repo root, so a small indentation parser reads the mapping structure (keys, nesting, scalars); lists and block scalars are kept as raw text.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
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

test('release.yml: release create is not swallowed, a published release is not overwritten, only the channel feed is uploaded', () => {
  const t = wf('release.yml')
  assert.ok(!/gh release create[^\n]*\|\|\s*true/.test(t), 'create must not end in || true')
  assert.ok(!/\*\.yml/.test(t), 'no *.yml glob (it uploads builder-debug.yml)')
  assert.match(t, /release not found/)
  assert.match(t, /already published/)
  assert.match(t, /latest-mac\.yml/)
  assert.match(t, /beta-mac\.yml/)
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
