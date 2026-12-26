#!/usr/bin/env node
// Interface-language tooling (docs/i18n.md).
//   node scripts/i18n.mjs check              fail on new hard-coded text (the ratchet) or a stale source catalog
//   node scripts/i18n.mjs extract            rewrite packages/desktop/i18n/en.json (every t()/tn()/msg() message) and drop translations of messages that are gone
//   node scripts/i18n.mjs release-check     fail when any shipped locale lacks a key of en.json (the top-up before a release; between releases a gap shows English)
//   node scripts/i18n.mjs baseline           record today's counts as the new ceiling (only ever lower it)
//   node scripts/i18n.mjs codemod <files..>  wrap hard-coded text in t() (then run extract and baseline)
import { readdirSync, readFileSync, statSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { scan, transform, used } from './i18nScan.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const desk = join(root, 'packages/desktop')
const BASELINE = join(desk, 'i18n/baseline.json'), CATALOG = join(desk, 'i18n/en.json')
// dev-only galleries and fixtures show sample text, not product copy
const SKIP = /(\.test\.tsx?$|Gallery\.tsx$|\/test\/|\/mock\.ts$)/
const ROOTS = [join(desk, 'src/renderer/src'), join(desk, 'src/main')]

const walkTs = (d, out = []) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) { if (n !== 'node_modules' && n !== 'dist') walkTs(p, out) } else if (/\.ts$/.test(n) && !/\.test\.ts$/.test(n)) out.push(p) } return out }
const walk = (d, out = []) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) { if (n !== 'node_modules') walk(p, out) } else if (/\.tsx?$/.test(n) && !SKIP.test(p)) out.push(p) } return out }
const files = () => ROOTS.flatMap((r) => walk(r)).filter((f) => f.endsWith('.tsx') || /\/main\/(index|tray|bookmarksMenuLogic)\.ts$/.test(f))
const rel = (f) => relative(desk, f)
const read = (f) => readFileSync(f, 'utf8')
const readJson = (f, d) => { try { return JSON.parse(read(f)) } catch { return d } }

export function counts() {
  const c = {}
  for (const f of files()) { const n = scan(f, read(f)).length; if (n) c[rel(f)] = n }
  return c
}
export function catalog() {
  const m = {}
  for (const f of [...ROOTS, join(desk, 'src/shared')].flatMap((r) => walk(r))) for (const u of used(f, read(f))) m[u.msg] = u.one ? { one: u.one, other: u.msg } : u.msg
  // Settings row names and page names live in the protocol package (shared with the server and the phone); the desktop translates them where it shows them.
  const proto = join(root, 'packages/protocol/src')
  for (const mt of read(join(proto, 'settings-registry.ts')).matchAll(/\be\('[^']+',\s*'((?:[^'\\]|\\.)*)'/g)) m[mt[1].replace(/\\'/g, "'")] ??= mt[1].replace(/\\'/g, "'")
  const labels = /SETTINGS_PAGE_LABELS = \{([\s\S]*?)\n\} as const/.exec(read(join(proto, 'settingsNames.ts')))?.[1] ?? ''
  for (const mt of labels.matchAll(/:\s*'((?:[^'\\]|\\.)*)'/g)) m[mt[1]] ??= mt[1]
  // Server and protocol messages (`msgOf('...')`, the fixed approval titles in display.ts) are translated by the desktop, so they live in the same catalog.
  const unq = (x) => x.replace(/\\'/g, "'").replace(/\\"/g, '"')
  for (const f of [...walkTs(join(root, 'packages/server/src')), ...walkTs(proto)]) for (const mt of read(f).matchAll(/\bmsgOf\(\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")/g)) { const k = unq(mt[1] ?? mt[2]); m[k] ??= k }
  const disp = read(join(proto, 'display.ts'))
  const generic = /const GENERIC = new Set\(\[([\s\S]*?)\]\)/.exec(disp)?.[1] ?? ''
  for (const mt of generic.matchAll(/'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"/g)) { const k = unq(mt[1] ?? mt[2]); m[k] ??= k; m[k + '?'] ??= k + '?' }
  for (const mt of (/const TOOLS: [^=]*= \{([\s\S]*?)\n\}/.exec(disp)?.[1] ?? '').matchAll(/:\s*\[\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")/g)) { const k = unq(mt[1] ?? mt[2]); m[k] ??= k; m[k + '?'] ??= k + '?' }
  for (const mt of disp.matchAll(/export const APPROVAL_[A-Z_]+ = '((?:[^'\\]|\\.)*)'/g)) m[mt[1]] ??= mt[1]
  return Object.fromEntries(Object.keys(m).sort().map((k) => [k, m[k]]))
}
const write = (f, o) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, JSON.stringify(o, null, 2) + '\n') }

const [cmd, ...args] = process.argv.slice(2)
if (cmd === 'check') {
  const base = readJson(BASELINE, {}), now = counts(), bad = []
  for (const [f, n] of Object.entries(now)) if (n > (base[f] ?? 0)) bad.push(`${f}: ${n} hard-coded strings (allowed ${base[f] ?? 0}). Wrap them in t('...') from shared/i18n, or add // i18n-ignore if it is not copy.`)
  const stale = JSON.stringify(catalog()) !== JSON.stringify(readJson(CATALOG, null))
  if (stale) bad.push('packages/desktop/i18n/en.json is out of date: run `node scripts/i18n.mjs extract`.')
  if (bad.length) { console.error(bad.join('\n')); process.exit(1) }
  const left = Object.values(now).reduce((a, b) => a + b, 0)
  console.log(`i18n ok: ${Object.keys(catalog()).length} messages, ${left} hard-coded strings left (ceiling ${Object.values(base).reduce((a, b) => a + b, 0)})`)
} else if (cmd === 'release-check') {
  const en = readJson(CATALOG, {}), dir = join(desk, 'src/shared/locales'), bad = []
  const ph = (x) => [...new Set(x.match(/\{[A-Za-z0-9_]+\}|<\/?[a-z][a-z0-9]*>/g) ?? [])].sort().join(',')
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.json')).sort()) {
    const id = f.slice(0, -5), cat = readJson(join(dir, f), {}), cats = new Intl.PluralRules(id).resolvedOptions().pluralCategories
    const missing = Object.keys(en).filter((k) => !(k in cat))
    for (const k of Object.keys(en)) if (k in cat && typeof en[k] !== 'string' && (typeof cat[k] !== 'object' || cats.some((c) => !cat[k][c]))) bad.push(`${id}: plural forms (${cats.join(', ')}) incomplete: ${k}`)
    if (missing.length) bad.push(`${id}: ${missing.length} of ${Object.keys(en).length} keys missing, for example ${JSON.stringify(missing[0])}`)
    console.log(`${id}: ${Object.keys(en).length - missing.length}/${Object.keys(en).length}`)
  }
  if (bad.length) { console.error(bad.join('\n') + '\nTranslate the missing keys into every shipped locale before releasing.'); process.exit(1) }
  console.log('i18n release-check ok')
} else if (cmd === 'extract') {
  const en = catalog(), dir = join(desk, 'src/shared/locales')
  write(CATALOG, en); console.log(`wrote ${rel(CATALOG)}: ${Object.keys(en).length} messages`)
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.json')).sort()) {
    const cat = readJson(join(dir, f), {}), kept = Object.fromEntries(Object.entries(cat).filter(([k]) => k in en)), gone = Object.keys(cat).length - Object.keys(kept).length
    if (gone) { writeFileSync(join(dir, f), JSON.stringify(kept, null, 1) + '\n'); console.log(`${f}: dropped ${gone} unused`) }
  }
} else if (cmd === 'baseline') {
  const base = readJson(BASELINE, null), now = counts()
  if (base) for (const [f, n] of Object.entries(now)) if (n > (base[f] ?? 0) && !args.includes('--force')) { console.error(`${f} would raise its ceiling (${base[f] ?? 0} -> ${n}); fix it or pass --force`); process.exit(1) }
  write(BASELINE, now); console.log(`baseline: ${Object.keys(now).length} files, ${Object.values(now).reduce((a, b) => a + b, 0)} strings`)
} else if (cmd === 'codemod') {
  let total = 0
  for (const a of args) {
    const f = join(process.cwd(), a)
    const importFrom = relative(dirname(f), join(desk, 'src/shared/i18n')).replace(/^(?!\.)/, './')
    const { text, count } = transform(f, read(f), importFrom)
    if (count) { writeFileSync(f, text); total += count; console.log(`${a}: ${count}`) }
  }
  console.log(`${total} edits`)
} else { console.error('usage: i18n.mjs check | release-check | extract | baseline | codemod <files>'); process.exit(2) }
