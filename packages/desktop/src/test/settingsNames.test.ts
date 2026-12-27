import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { SETTINGS_PAGE_LABELS, SETTINGS_PATHS, SETTINGS_WHERE, type SettingsPageId } from '@boathouse/protocol'
import { ADVANCED_PAGES, SETTINGS_PAGES, botsWithOwnLevel } from '../renderer/src/lib/nav'

const SRC = path.join(import.meta.dirname, '..')
const SERVER = path.join(SRC, '../../server/src')
const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? (e.name === 'node_modules' ? [] : walk(path.join(d, e.name))) : /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [path.join(d, e.name)] : [])
const text = [...walk(path.join(SRC, 'renderer/src')), ...walk(path.join(SERVER, 'plugins'))].map((f) => fs.readFileSync(f, 'utf8')).join('\n')

test('the shared page names are exactly the Settings pages', () => {
  assert.deepEqual(Object.keys(SETTINGS_PAGE_LABELS).sort(), [...SETTINGS_PAGES].sort())
})

test('every place named in SETTINGS_PATHS is a real page and a section that page renders', () => {
  for (const [key, [page, section, dev]] of Object.entries(SETTINGS_WHERE) as [string, readonly [SettingsPageId, string?, 'dev'?]][]) {
    assert.ok((SETTINGS_PAGES as readonly string[]).includes(page), `${key}: no page ${page}`)
    if ((ADVANCED_PAGES as readonly string[]).includes(page) || dev) assert.equal(dev, 'dev', `${key}: ${page} is Dev mode only`)
    if (section) {
    const esc = section.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    assert.ok(new RegExp(`(["'\`]|>)${esc}(["'\`]|<)`).test(text), `${key}: no section "${section}" is rendered`)
    }
    assert.ok(SETTINGS_PATHS[key as keyof typeof SETTINGS_PATHS]!.startsWith(`Settings > ${SETTINGS_PAGE_LABELS[page]}`), key)
  }
})

test('no owner-facing string names a page that was removed', () => {
  const files = [...walk(path.join(SRC, 'renderer/src')), ...walk(SERVER)].filter((f) => !/personas|eval\/|components\/onboarding\//.test(f)) // the setup wizard is owned elsewhere; its "Settings, Models" still names a real page
  const stale = /Settings\s*(?:>|›|→|&gt;)\s*(?:Tools|Integrations|Devices|Plugins|Bots|Apps|Claude Code|Engines & Macs|Providers|Approvals & privacy)\b|\bApps page\b|Settings, (?:Models|Browser)\b|Apps\s*(?:→|>|›)\s*(?:Google|Meetings|MCP|Memory)|Open Providers|Allow incoming webhooks|to your Inbox|Engines & Macs/
  const hits = files.flatMap((f) => fs.readFileSync(f, 'utf8').split('\n').map((l, i) => [f, i + 1, l] as const).filter(([, , l]) => !/^\s*(\/\/|\*|\/\*)/.test(l) && stale.test(l))).map(([f, i]) => `${path.relative(SRC, f)}:${i}`)
  assert.deepEqual(hits, [])
})

test('botsWithOwnLevel lists the Bots whose own level beats the global one', () => {
  const bot = (id: string, o: object = {}) => ({ id, kind: 'bot', ...o })
  const got = botsWithOwnLevel([
    bot('a'), bot('b', { autonomy: 'careful' }), bot('c', { autonomy: 'high' }), bot('d', { skipPermissions: true }), bot('e', { autonomy: 'careful', archived: true }), { id: 'crew', kind: 'crew', autonomy: 'careful' },
  ], 'high' as const).map((x) => x.id)
  assert.deepEqual(got, ['b']) // c matches the global level, d is Skip on a 'high' global, so neither differs
})
