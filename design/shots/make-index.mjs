// Builds INDEX.md from <project>/manifest.jsonl. usage: node make-index.mjs
import { readFileSync, readdirSync, existsSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
const here = dirname(fileURLToPath(import.meta.url))
const projects = ['small-light', 'small-dark', 'large-light', 'large-dark'].filter((p) => existsSync(join(here, p, 'manifest.jsonl')))
const rows = new Map(), order = ['chat-cards', 'shell', 'browser', 'coding', 'settings', 'overlays-states']
for (const p of projects) for (const l of readFileSync(join(here, p, 'manifest.jsonl'), 'utf8').split('\n').filter(Boolean)) {
  const d = JSON.parse(l), r = rows.get(d.id) ?? { ...d, files: [], bad: [] }
  if (d.status === 'ok') r.files.push(`${p}/${d.file}`); else r.bad.push(`${p}: ${d.note}`)
  rows.set(d.id, r)
}
const clean = (s) => String(s).replace(/\u001b\[[0-9;]*m/g, '').replace(/\|/g, '/').replace(/\n/g, ' ')
let out = `# Tabs design screenshots\n\nCaptured by \`packages/desktop/e2e/pr/design-shots.spec.ts\` (worktree wt-design-shots, origin/build). Projects: ${projects.join(', ')} (small = 900x600, large = 1600x1000). Files are \`<project>/<id>.png\` next to this file. Re-run with the same spec into another DESIGN_SHOTS_DIR for before/after.\n\n`
const all = [...rows.values()]
out += `${all.filter((r) => r.files.length).length} surfaces captured, ${all.filter((r) => !r.files.length).length} unreachable in every project, ${all.filter((r) => r.files.length && r.bad.length).length} captured in only some projects.\n`
for (const g of order) {
  const rs = all.filter((r) => r.group === g)
  if (!rs.length) continue
  out += `\n## ${g}\n\n| id | what it shows | how it was reached | files |\n|---|---|---|---|\n`
  for (const r of rs) out += `| ${r.id} | ${clean(r.what)} | ${clean(r.how)} | ${r.files.length ? r.files.map((f) => f.split('/')[0]).join(', ') + ` (\`<project>/${r.id}.png\`)` : 'none'}${r.bad.length ? ` ; NOT CAPTURED in ${clean(r.bad.map((b) => b.split(':')[0]).join(', '))}` : ''} |\n`
}
const miss = all.filter((r) => r.bad.length)
out += `\n## Not reached\n\n${miss.length ? miss.map((r) => `- ${r.id}: ${clean(r.bad[0])}`).join('\n') : 'none'}\n`
writeFileSync(join(here, 'INDEX.md'), out)
writeFileSync(join(here, 'surfaces.json'), JSON.stringify(all, null, 1))
console.log(all.length, 'surfaces')
