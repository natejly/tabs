import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { SETTINGS_CONTEXT_FIELDS, SETTINGS_REGISTRY, settingsEntry } from '@boathouse/protocol'
import { FIELDS } from '../renderer/src/lib/context'
import { ADVANCED_PAGES, SETTINGS_PAGES } from '../renderer/src/lib/nav'
import { SettingRow, rowShown } from '../renderer/src/pages/settingRow'

const R = path.join(import.meta.dirname, '../renderer/src')
const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : /\.tsx$/.test(e.name) ? [path.join(d, e.name)] : [])

/** Registry ids a source line marks: quoted ids on a `setting=`, `data-setting=`, `tag(` or `num(` line (the number-field helpers take the id as an argument), once per id per line. */
const ID = /['"`]([a-z]+\.[a-z0-9._-]+(?:\$\{[^}]+\}[a-z0-9._-]*)?)['"`]/g
const tags = (): string[] => walk(R).flatMap((f) => fs.readFileSync(f, 'utf8').split('\n').flatMap((line) => {
  if (!/\bsetting=|data-setting=|\btag\(|\bnum\(/.test(line)) return []
  return [...new Set([...line.matchAll(ID)].map((m) => m[1]!))]
}))
const asRegex = (t: string) => new RegExp('^' + t.replace(/\$\{[^}]+\}/g, '[^.]+').replace(/\./g, '\\.') + '$')

test('every registry id is marked in the renderer exactly once, and nothing else is', () => {
  const found = tags()
  const literal = found.filter((t) => !t.includes('${'))
  // the same template written at two render sites (the app detail page and the Settings section that hosts a moved view) is one mark: their conditions are disjoint
  const shapes = new Map(found.filter((t) => t.includes('${')).map((t) => [asRegex(t).source, t])) // `apps.view.${row.id}` and `apps.view.${BRIEFINGS}` are one shape
  const templates = [...shapes.values()].map((t) => [t, asRegex(t)] as const)
  for (const id of literal) assert.ok(settingsEntry(id), `unregistered data-setting "${id}"`)
  const count = new Map<string, number>()
  for (const x of SETTINGS_REGISTRY) {
    const n = literal.filter((t) => t === x.id).length + templates.filter(([, re]) => re.test(x.id)).length
    count.set(x.id, n)
  }
  for (const [id, n] of count) assert.equal(n, 1, `${id} is marked ${n} times`)
  for (const [t, re] of templates) assert.ok(SETTINGS_REGISTRY.some((x) => re.test(x.id)), `template ${t} matches no registry id`)
})

test('every rowShown() call names a registry row', () => {
  for (const f of walk(R)) for (const m of fs.readFileSync(f, 'utf8').matchAll(/rowShown\('([^']+)'/g)) assert.ok(settingsEntry(m[1]!), `${path.relative(R, f)}: ${m[1]}`)
})

test('registry sections are real pages (or a Bot tab) and Dev-only pages hold only dev rows', () => {
  for (const x of SETTINGS_REGISTRY) assert.ok((SETTINGS_PAGES as readonly string[]).includes(x.section) || /^bot\/(model|permissions|memory|routines|spending|computer)$/.test(x.section), x.id)
  for (const x of SETTINGS_REGISTRY.filter((y) => (ADVANCED_PAGES as readonly string[]).includes(y.section))) assert.equal(x.tier, 'dev', x.id)
  // a plain-mode page that has "More" rows can fold them; no Dev page does
  for (const x of SETTINGS_REGISTRY.filter((y) => y.tier === 'more')) assert.ok(!(ADVANCED_PAGES as readonly string[]).includes(x.section), x.id)
})

test('the registry mirrors the Context fields', () => {
  assert.deepEqual(SETTINGS_CONTEXT_FIELDS.map(([k, l]) => [k, l]), FIELDS.map((f) => [f.key, f.label]))
})

test('tier gating: dev rows wait for Dev mode, everything else shows, unknown ids never do', () => {
  for (const x of SETTINGS_REGISTRY) {
    assert.equal(rowShown(x.id, true), true, x.id)
    assert.equal(rowShown(x.id, false), x.tier !== 'dev', x.id)
  }
  // rows that used to be listed in DEV_ONLY_ROWS / EVERYDAY_ROWS
  for (const id of ['voice.stt-engine', 'voice.transcriber', 'voice.ptt', 'voice.tts-engine', 'voice.pause', 'routines.run-now', 'models.model-details', 'autonomy.override', 'autonomy.allow-rules', 'autonomy.block-rules', 'health.local-exec', 'memory.summaries', 'autonomy.mode.host_shell', 'health.checklist']) assert.equal(settingsEntry(id)?.tier, 'dev', id)
  for (const id of ['models.default', 'autonomy.level', 'general.notifications', 'models.save-long-replies', 'general.timezone', 'general.dev-mode', 'voice.voice', 'voice.speed', 'voice.wake', 'voice.mic', 'voice.notch', 'memory.corrections', 'models.reviewer', 'models.activity', 'usage.details', 'models.effort', 'voice.on-device', 'health.webhooks', 'autonomy.skip-permissions']) assert.equal(settingsEntry(id)?.tier, 'everyday', id)
  // power settings fold under each page's "More" group
  for (const id of ['appearance.corner-radius', 'appearance.chat-width', 'appearance.bubbles']) assert.equal(settingsEntry(id)?.tier, 'more', id)
  // retired rows are gone: the duplicate quick-check model, the Morning note select, the per-Bot schedule table, the Raw health link, the Activity link
  for (const id of ['models.quick-model', 'models.quick-checks', 'models.activity-model', 'autonomy.quick-model', 'routines.morning', 'routines.bot-schedules', 'health.raw-link', 'autonomy.activity-link', 'autonomy.corrections', 'autonomy.decide', 'autonomy.auto-review', 'autonomy.messages-link', 'autonomy.google-link', 'models.plan-only']) assert.equal(settingsEntry(id), undefined, id)
  assert.equal(rowShown('web-pages', true), false)
})

test('a row carries its registry id', () => {
  const row = renderToStaticMarkup(createElement(SettingRow, { label: 'Timezone', setting: 'general.timezone' }, createElement('select')))
  assert.match(row, /data-setting="general\.timezone"/)
  assert.equal(renderToStaticMarkup(createElement(SettingRow, { label: 'x' })).includes('data-setting'), false)
})

test('iOS marks match the Swift Settings views', () => {
  const ios = SETTINGS_REGISTRY.filter((x) => x.platforms.includes('ios')).map((x) => x.id).sort()
  assert.deepEqual(ios, ['apps.list', 'autonomy.level', 'autonomy.standing', 'autonomy.trusted-domains', 'autonomy.waiting', 'general.notifications'])
})
