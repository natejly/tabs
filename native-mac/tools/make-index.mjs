#!/usr/bin/env node
// Builds INDEX.md next to the PNGs from manifest.jsonl. usage: node make-index.mjs <shots dir> [label] [extra caveat lines file]
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
const dir = resolve(process.argv[2]), label = process.argv[3] ?? 'before'
const extra = process.argv[4] && existsSync(process.argv[4]) ? readFileSync(process.argv[4], 'utf8').trim() : ''
const all = readFileSync(join(dir, 'manifest.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
const rows = [...new Map(all.map((r) => [r.id + '|' + (r.variant ?? ''), r])).values()] // later entries win (--append reruns)
const iso = rows.find((r) => r.id === '_isolation')?.note ?? ''
const ok = rows.filter((r) => r.status === 'ok' && existsSync(join(dir, r.file)))
const bad = rows.filter((r) => r.status === 'unreachable')
const clean = (s) => String(s ?? '').replace(/\|/g, '/').replace(/\n/g, ' ')
let out = `# Tabs native-Mac screenshots (${label})\n\n${ok.length} images in this folder, named \`<surface>__<variant>.png\`. Variants: glass-light, glass-dark = Liquid Glass on; solid-light, solid-dark = Liquid Glass off. Captured by tools/capture.mjs. Isolation check: ${iso}.\n\nEvery shot is a real window capture of the app's own test window (screencapture -l <CGWindowID>), 3200x2000 px for the 1600x1000 window (Retina), so traffic lights and native vibrancy show. The window was never focused (BOATHOUSE_NO_FOCUS): the traffic lights are the inactive grey and no focused shot exists.\n\n`
if (extra) out += extra + '\n\n'
out += `| file | what it shows | variant | method | caveat |\n|---|---|---|---|---|\n`
for (const r of ok.sort((a, b) => a.file.localeCompare(b.file))) out += `| ${r.file} | ${clean(r.what)} | ${r.variant} | ${clean(r.method)} | ${r.method.startsWith('page') ? 'no native chrome or vibrancy; ' : ''}window ${r.size ?? 'n/a'}${r.focused ? ', focused' : ', unfocused'} |\n`
out += `\n## Not captured\n\n${bad.length ? bad.map((r) => `- ${r.id} (${r.variant}): ${clean(r.note)}`).join('\n') : 'none'}\n`
writeFileSync(join(dir, 'INDEX.md'), out)
console.log(ok.length, 'images,', bad.length, 'unreachable')
