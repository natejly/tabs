// Builds keys.json + chunks/ + t3seed/ from the worktree's en.json. Run: node build-keys.mjs
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
const WT = '/Users/natejly/Desktop/personal-agent/wt.noindex/i18n-langs'
const OUT = '/Users/natejly/Desktop/personal-agent/audit-1219/i18n'
const T3 = '/Users/natejly/Desktop/personal-agent/refs/t3code/apps/web/src/i18n/translations'
const en = JSON.parse(fs.readFileSync(`${WT}/packages/desktop/i18n/en.json`, 'utf8'))
const PH = /\{[A-Za-z0-9_]+\}/g, TAG = /<\/?[a-z][a-z0-9]*>/g
const uniq = (a) => [...new Set(a)].sort()

// source lines (tracked files, packages/*/src, minus catalogs and tests)
const files = execFileSync('git', ['-C', WT, 'ls-files', 'packages/desktop/src', 'packages/protocol/src', 'packages/server/src'], { maxBuffer: 1 << 28 }).toString().split('\n')
  .filter((f) => /\.(ts|tsx)$/.test(f) && !/locales\/|i18n-es|\.test\.|\/test\//.test(f))
files.sort((a, b) => (b.startsWith('packages/desktop/src') ? 1 : 0) - (a.startsWith('packages/desktop/src') ? 1 : 0)) // desktop first (stable enough)
const lines = []
for (const f of files) { const L = fs.readFileSync(`${WT}/${f}`, 'utf8').split('\n'); L.forEach((s, i) => { if (s.length < 600) lines.push([f, i + 1, s]) }) }
const usages = (text) => {
  const forms = [`'${text.replace(/'/g, "\\'")}'`, `"${text.replace(/"/g, '\\"')}"`, `\`${text}\``, `>${text}<`, text]
  for (const needle of forms) {
    if (needle === text && text.length < 6) continue // too loose for tiny text
    const all = lines.filter(([, , s]) => s.includes(needle))
    const call = all.filter(([, , s]) => /\b(t|tn|msg|rich)\(/.test(s)) // prefer lines that go through the i18n helpers
    const hits = [...call, ...all.filter((x) => !call.includes(x))].slice(0, 2).map(([f, n, s]) => ({ file: f, line: n, text: s.trim().slice(0, 200) }))
    if (hits.length) return hits
  }
  return []
}
const words = (s) => s.replace(PH, 'X').replace(TAG, '').trim().split(/\s+/).filter(Boolean).length
// ambiguity: a lone bare word/verb-or-noun, or short text where placeholders carry the rest
const keys = []
for (const [key, v] of Object.entries(en)) {
  const plural = typeof v !== 'string'
  const forms = plural ? [v.one, v.other] : [v]
  const all = forms.join(' ')
  const o = { key, en: plural ? { one: v.one, other: v.other } : v, plural, placeholders: uniq(all.match(PH) ?? []), tags: uniq(all.match(TAG) ?? []) }
  const short = words(key) <= 3
  if (short) { o.context = usages(key); o.contextWhy = 'three words or fewer' }
  keys.push(o)
}
fs.writeFileSync(`${OUT}/keys.json`, JSON.stringify(keys, null, 1))
const CH = 450, n = Math.ceil(keys.length / CH), per = Math.ceil(keys.length / n)
fs.mkdirSync(`${OUT}/chunks`, { recursive: true })
for (let i = 0; i < n; i++) fs.writeFileSync(`${OUT}/chunks/c${String(i + 1).padStart(2, '0')}.json`, JSON.stringify(keys.slice(i * per, (i + 1) * per), null, 1))
console.log('keys', keys.length, 'chunks', n, 'per', per, 'short', keys.filter((k) => k.contextWhy).length, 'withUsage', keys.filter((k) => k.context?.length).length)

// T3 seeds: T3 English source (hash -> text) exactly equals Tabs English, both plain strings
const t3en = JSON.parse(fs.readFileSync(`${T3}/en.json`, 'utf8'))
const byText = new Map()
for (const [h, s] of Object.entries(t3en)) if (typeof s === 'string') byText.set(s, h)
fs.mkdirSync(`${OUT}/t3seed`, { recursive: true })
const langs = ['de', 'fr', 'ja', 'ko', 'pl', 'pt-BR', 'ru', 'sv', 'zh']
for (const l of langs) {
  const tr = JSON.parse(fs.readFileSync(`${T3}/${l}.json`, 'utf8'))
  const seed = {}
  for (const k of keys) {
    if (k.plural || k.placeholders.length || k.tags.length) continue
    const h = byText.get(k.en); const t = h && tr[h]
    if (typeof t === 'string' && t) seed[k.key] = t
  }
  const id = l === 'zh' ? 'zh-Hans' : l
  fs.writeFileSync(`${OUT}/t3seed/${id}.json`, JSON.stringify(seed, null, 1))
  console.log(id, Object.keys(seed).length)
}
