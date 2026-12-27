import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { SETTINGS_PAGE_LABELS, SETTINGS_REGISTRY, SETTINGS_WHERE, type SettingsPageId } from '@boathouse/protocol'

// The guide is what Bots read to answer "where do I set ...", so a row that moves must take its directions with it.
const ROOT = path.join(import.meta.dirname, '../../../..')
const FILES = [...fs.readdirSync(path.join(ROOT, 'docs/guide')).filter((f) => f.endsWith('.md')).map((f) => `docs/guide/${f}`), 'README.md', 'docs/cloud-sync.md', 'packages/cloud/README.md', 'packages/cloud/setup.mjs']
const PAGES = Object.entries(SETTINGS_PAGE_LABELS) as [SettingsPageId, string][]
/** Every section and row, with the page it is on. */
const PLACES: [string, string][] = [
  ...Object.values(SETTINGS_WHERE as Record<string, readonly [SettingsPageId, string?, 'dev'?]>).flatMap(([page, section]): [string, string][] => (section ? [[page, section]] : [])),
  ...SETTINGS_REGISTRY.map((r): [string, string] => [r.section, r.label]),
]
/** Every text the app shows: a button ("Add a phone") is a fair last step though it is no row. */
const SHOWN = new Set(Object.keys(JSON.parse(fs.readFileSync(path.join(ROOT, 'packages/desktop/i18n/en.json'), 'utf8')) as object))

const SEP = '\\s*(?:>|›|→|&gt;)\\s*'
const begins = (text: string, name: string): boolean => text.startsWith(name) && !/^\w/.test(text.slice(name.length))

/** What is wrong with each "Settings > Page[ > Part]" in a line: no such page, or a part that is on another page or nowhere in the app. The other order counts too: "Row" in Settings > Page, **Row** (Settings > Page). */
function wrongDirections(line: string): string[] {
  return [...line.matchAll(new RegExp(`(?<!System )\\bSettings${SEP}(?=(.*))`, 'g'))].flatMap((m) => {
    const rest = m[1]!, said = `Settings > ${rest.slice(0, 60)}`
    const page = PAGES.find(([, label]) => begins(rest, label))
    if (!page) return [`no such page: ${said}`]
    const before = /["”*]([^"“”*]+)["”*]+ (?:in |under |\()\**$/.exec(line.slice(0, m.index))?.[1]
    const own = PLACES.filter(([, name]) => name === before).map(([p]) => p)
    if (own.length && !own.includes(page[0])) return [`${before} is on ${own[0]}: ${said}`]
    const part = new RegExp(`^${SEP}["“]?(.+)`).exec(rest.slice(page[1].length))?.[1]
    if (!part) return []
    const homes = PLACES.filter(([, name]) => begins(part, name)).map(([p]) => p)
    // A name that is no section or row has to end where the bold, the quote or the step does, so a button is matched whole.
    if (homes.length ? homes.includes(page[0]) : SHOWN.has(part.split(/\*\*|["”]| ?[>›→] ?|[,;)]|\. |\.$/)[0]!)) return []
    return [`${homes.length ? `it is on ${homes[0]}` : 'nothing is called that'}: ${said}`]
  })
}

test('the check itself: pages, sections, rows and buttons, and what it refuses', () => {
  assert.deepEqual(wrongDirections('**Settings > Backup & storage > Tabs Cloud**, Settings > Usage. Settings > Voice > "Speaking speed". Settings > Serving > Add a phone. System Settings > Privacy'), [])
  assert.match(wrongDirections('Settings > Integrations')[0]!, /no such page/)
  assert.match(wrongDirections('**Settings > General > Quiet hours**')[0]!, /it is on notifications/)
  assert.match(wrongDirections('Settings > Serving > Pair a new server')[0]!, /nothing is called that/)
  assert.match(wrongDirections('Turn on "Let other apps start routines" in Settings > Advanced.')[0]!, /is on general/)
  assert.match(wrongDirections('**SSH environments** (**Settings > Connections**) add a computer')[0]!, /is on backends/)
  assert.equal(wrongDirections('Settings > Connections > Library backup, then Settings > Backups').length, 2)
})

test('every Settings direction in the guide, the README and the cloud docs is a real place', () => {
  const wrong = FILES.flatMap((f) => fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n').flatMap((l, i) => wrongDirections(l).map((w) => `${f}:${i + 1} ${w}`)))
  assert.deepEqual(wrong, [])
})
