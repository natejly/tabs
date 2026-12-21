#!/usr/bin/env node
// usage: node check.mjs <chunk.json> <out.json> <lang>
// chunk: array of keys.json objects. out: { "<key>": "text" | { one, few, many, other... } }.
import fs from 'node:fs'
const [chunkPath, outPath, lang] = process.argv.slice(2)
if (!chunkPath || !outPath || !lang) { console.error('usage: check.mjs <chunk.json> <out.json> <lang>'); process.exit(2) }
const chunk = JSON.parse(fs.readFileSync(chunkPath, 'utf8'))
let out
try { out = JSON.parse(fs.readFileSync(outPath, 'utf8')) } catch (e) { console.error(`cannot read ${outPath}: ${e.message}`); process.exit(1) }
const required = new Intl.PluralRules(lang).resolvedOptions().pluralCategories
const VALID = new Set(['zero', 'one', 'two', 'few', 'many', 'other'])
// multiset signature of {placeholders} and <tags>
const sig = (s) => {
  const m = {}
  for (const x of s.match(/\{[A-Za-z0-9_]+\}|<\/?[a-z][a-z0-9]*>/g) ?? []) m[x] = (m[x] ?? 0) + 1
  return Object.keys(m).sort().map((k) => `${k}x${m[k]}`).join(' ')
}
const bad = []
const keys = new Set(chunk.map((k) => k.key))
for (const k of Object.keys(out)) if (!keys.has(k)) bad.push(`not in chunk: ${JSON.stringify(k)}`)
for (const c of chunk) {
  const v = out[c.key]
  if (v === undefined) { bad.push(`missing: ${JSON.stringify(c.key)}`); continue }
  if (c.plural) {
    if (typeof v !== 'object' || v === null) { bad.push(`plural needs an object of forms (${required.join(', ')}): ${JSON.stringify(c.key)}`); continue }
    for (const cat of required) if (typeof v[cat] !== 'string' || !v[cat].trim()) bad.push(`plural form "${cat}" missing or empty (${lang} needs ${required.join(', ')}): ${JSON.stringify(c.key)}`)
    const allowed = [sig(c.en.one), sig(c.en.other)]
    for (const [cat, f] of Object.entries(v)) {
      if (!VALID.has(cat)) { bad.push(`unknown plural form "${cat}": ${JSON.stringify(c.key)}`); continue }
      if (typeof f === 'string' && f.trim() && !allowed.includes(sig(f))) bad.push(`placeholders/tags differ in "${cat}" of ${JSON.stringify(c.key)}: ${JSON.stringify(f)} (English one: ${allowed[0] || 'none'}; other: ${allowed[1] || 'none'})`)
    }
  } else {
    if (typeof v !== 'string') { bad.push(`must be a string: ${JSON.stringify(c.key)}`); continue }
    if (!v.trim()) { bad.push(`empty: ${JSON.stringify(c.key)}`); continue }
    if (sig(v) !== sig(c.en)) bad.push(`placeholders/tags differ in ${JSON.stringify(c.key)}: ${JSON.stringify(v)} (English has: ${sig(c.en) || 'none'}; got: ${sig(v) || 'none'})`)
  }
}
if (bad.length) { console.error(`${bad.length} problem(s):\n` + bad.map((b) => '  ' + b).join('\n')); process.exit(1) }
console.log(`OK ${chunk.length} keys (${lang})`)
