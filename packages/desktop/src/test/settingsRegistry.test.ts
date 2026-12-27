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
  // `setting:` is the object-key form (pages/DiagnosticsOtlp.tsx rows feed <SettingRow setting={row.setting}>)
  if (!/\bsetting=|\bsetting:|data-setting=|\btag\(|\bnum\(/.test(line)) return []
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

/** A row written as `<SettingRow setting="id" label="X"` (both on one line) must carry the registry's label, so search names what the page shows. */
test('registry labels match the labels the rows render', () => {
  // memory.corrections: a "Show" filter that switches between memories and corrections.
  const OK = new Set(['memory.corrections'])
  const bad: string[] = []
  for (const f of walk(R)) for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
    if (!/<(SettingRow|Field)\b/.test(line)) continue
    const id = /\bsetting="([a-z0-9.$_{}-]+)"/.exec(line)?.[1], label = /\blabel="([^"]+)"/.exec(line)?.[1]
    const e = id && settingsEntry(id)
    if (e && label && e.label !== label && !OK.has(id)) bad.push(`${id}: registry "${e.label}", page "${label}"`)
  }
  assert.deepEqual(bad, [])
})

/** Files that only ever mount rows for known pages: a registry row tagged there must name one of them (a row moved without its registry entry fails here). */
const FILE_PAGES: Record<string, string[]> = {
  'pages/SettingsSafety.tsx': ['safety', 'general'], 'pages/Activity.tsx': ['safety'], 'pages/SettingsShortcuts.tsx': ['shortcuts'],
  'pages/SettingsContext.tsx': ['advanced/tuning'], 'pages/SettingsAdvanced.tsx': ['backends', 'models', 'advanced', 'advanced/tuning', 'advanced/engines', 'advanced/server'], 'components/apps/NotifySetup.tsx': ['notifications'], 'pages/SettingsNotifications.tsx': ['notifications'], 'pages/SettingsGeneral.tsx': ['general'], 'pages/SettingsChat.tsx': ['chat'], 'pages/SettingsData.tsx': ['data'], 'pages/SettingsAbout.tsx': ['about'], 'pages/SettingsCliUpdates.tsx': ['coding'], 'pages/Diagnostics.tsx': ['advanced/server'],
  'plugins/routines/settings.tsx': ['general'], 'plugins/claude-code/OutsideAgents.tsx': ['coding'], 'plugins/claude-code/ThreadsSettings.tsx': ['coding/sessions'], 'plugins/claude-code/SessionListSettings.tsx': ['coding/sessions'], 'plugins/claude-code/ProjectDefaults.tsx': ['coding/sessions'], 'plugins/pulls/PullsSettings.tsx': ['coding/git'], 'plugins/issues/settings.tsx': ['coding/git'], 'pages/Apps.tsx': ['connections', 'advanced/engines'],
  'components/BotEditor.tsx': ['bot/model', 'bot/permissions', 'bot/memory', 'bot/routines', 'bot/computer'],
}
test('rows mounted in a single-page file are registered for that page', () => {
  const bad: string[] = []
  for (const [file, pages] of Object.entries(FILE_PAGES)) {
    const lines = fs.readFileSync(path.join(R, file), 'utf8').split('\n').filter((l) => /\bsetting=|data-setting=|\bnum\(|\btag\(/.test(l))
    for (const id of new Set(lines.flatMap((l) => [...l.matchAll(ID)].map((m) => m[1]!)))) {
      const e = settingsEntry(id)
      if (e && !pages.includes(e.section)) bad.push(`${file}: ${id} is registered on ${e.section}`)
    }
  }
  assert.deepEqual(bad, [])
})

test('every rowShown() call names a registry row', () => {
  for (const f of walk(R)) for (const m of fs.readFileSync(f, 'utf8').matchAll(/rowShown\('([^']+)'/g)) assert.ok(settingsEntry(m[1]!), `${path.relative(R, f)}: ${m[1]}`)
})

test('registry sections are real pages (or a Bot tab) and Dev-only pages hold only dev rows', () => {
  for (const x of SETTINGS_REGISTRY) assert.ok((SETTINGS_PAGES as readonly string[]).includes(x.section) || /^bot\/(model|permissions|memory|routines|computer)$/.test(x.section), x.id)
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
  for (const id of ['routines.run-now', 'models.model-details', 'memory.summaries']) assert.equal(settingsEntry(id)?.tier, 'dev', id)
  for (const id of ['models.default', 'autonomy.level', 'general.notifications', 'general.timezone', 'general.dev-mode', 'shortcuts.quick', 'shortcuts.keybindings', 'memory.corrections', 'models.reviewer', 'usage.details', 'models.effort', 'health.webhooks', 'autonomy.skip-permissions']) assert.equal(settingsEntry(id)?.tier, 'everyday', id)
  // power settings fold under each page's "More" group
  for (const id of ['appearance.corner-radius', 'appearance.bubbles', 'models.fallback', 'voice.model', 'voice.speed', 'voice.wake', 'voice.stt-engine', 'voice.ptt']) assert.equal(settingsEntry(id), undefined, id) // deleted: only the control goes (voice.dictate and voice.commands came back with P124)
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
  assert.deepEqual(ios, ['apps.list', 'autonomy.level', 'autonomy.standing', 'autonomy.trusted-domains', 'general.notifications'])
})

test('where-it-runs and permission rows are everyday and live on a page everyone sees', () => {
  const shown = SETTINGS_PAGES.filter((p) => !ADVANCED_PAGES.includes(p))
  const ids = ['health.local-exec', 'autonomy.override', 'autonomy.allow-rules', 'autonomy.block-rules', 'autonomy.mode.host_shell', 'models.local-backend', 'apps.engines', 'health.checklist', 'computer.runtime', 'computer.boxes', 'computer.unused-storage']
  for (const id of ids) {
    const e = settingsEntry(id)!
    assert.equal(e.tier, 'everyday', id)
    assert.ok(shown.includes(e.section as never) || e.section.startsWith('bot/'), `${id} sits on ${e.section}`)
  }
})
