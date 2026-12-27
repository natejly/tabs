import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { canCopyFile } from '../renderer/src/lib/copyFile'
import { fileLinkItems, webLinkItems } from '../renderer/src/components/linkMenu'
import { dropLinked, isFolder, openLinked } from '../renderer/src/plugins/claude-code/tab/openFile'
import { viewApi, type FileEntry } from '../renderer/src/plugins/claude-code/tab/viewApi'
import type { MenuItem } from '../renderer/src/ui'
import { t as words } from '../shared/i18n'

const g = globalThis as unknown as { window?: unknown }
const before = g.window
afterEach(() => { g.window = before })
/** A desktop bridge that only answers; `calls` records what it was asked to do. */
function desktop(o: Record<string, unknown> = {}): string[] {
  const calls: string[] = []
  const act = (name: string) => (x: unknown) => { calls.push(`${name} ${String(x)}`); return Promise.resolve(true) }
  g.window = { desktop: { openInEditor: act('edit'), revealPath: act('reveal'), downloadFile: act('download'), openExternal: act('browser'), ...o } }
  return calls
}
const env = (o = {}) => ({ cwd: '/repo', openFile: () => {}, openTab: () => {}, ...o })
const REVEAL = words('Reveal in Finder') // each system has its own words for it
const rows = (items: MenuItem[]) => items.flatMap((i) => (i !== 'sep' && 'onSelect' in i ? [i] : []))
const labels = (items: MenuItem[]) => rows(items).map((i) => i.label)

test('a file link of a session: the reply menu, with a way into the panel', () => {
  desktop()
  const go: string[] = []
  const items = fileLinkItems({ path: '/repo/src/a.ts', rel: 'src/a.ts', line: 4 }, env({ openDiff: (r: string) => go.push(`diff ${r}`), openTab: (r: string) => go.push(`tab ${r}`) }), { open: () => go.push('open'), inPanel: () => go.push('panel'), copyable: true })
  assert.deepEqual(labels(items), ['Open file', 'Open in panel', 'Open in editor', 'Open diff', 'Open in tab', REVEAL, 'Download', 'Copy file', 'Copy relative path', 'Copy path'])
  for (const l of ['Open file', 'Open in panel', 'Open diff', 'Open in tab']) rows(items).find((i) => i.label === l)!.onSelect()
  assert.deepEqual(go, ['open', 'panel', 'diff src/a.ts', 'tab src/a.ts'])
})

test('Copy file is left out for what cannot be copied, and nothing local is offered for a path on another computer', () => {
  desktop()
  const f = { path: '/repo/src', rel: 'src' }
  assert.ok(!labels(fileLinkItems(f, env(), { open: () => {} })).includes('Copy file'))
  assert.deepEqual(labels(fileLinkItems(f, env({ local: false }), { open: () => {}, inPanel: () => {} })), ['Open file', 'Open in panel', 'Open in tab', 'Copy relative path', 'Copy path'])
})

test('a link outside the session, or in a chat with no session, keeps the menu it had', () => {
  desktop()
  assert.deepEqual(labels(fileLinkItems({ path: '/etc/hosts', rel: null }, env(), { open: () => {} })), ['Open read-only', 'Open in editor', REVEAL, 'Download', 'Copy path'])
  assert.deepEqual(labels(fileLinkItems({ path: '/x/a.ts', rel: null }, undefined, {})), ['Open in editor', REVEAL, 'Download', 'Copy path'])
  const calls = desktop(), went: boolean[] = []
  const web = webLinkItems('https://example.com/', (beside) => went.push(beside))
  assert.deepEqual(labels(web), ['Open', 'Open beside', 'Open in system browser', 'Copy link'])
  for (const i of rows(web).slice(0, 3)) i.onSelect()
  assert.deepEqual([went, calls], [[false, true], ['browser https://example.com/']])
})

test('whether a file can be copied: only here, only when the app says so, and never by waiting on it', async () => {
  const asked: string[] = []
  const can = (answer: () => Promise<unknown>, remote: unknown = null) => desktop({ canCopyFile: (f: string) => { asked.push(f); return answer() }, getRemoteServer: () => (remote instanceof Error ? Promise.reject(remote) : Promise.resolve(remote)) })
  can(async () => true)
  assert.equal(await canCopyFile('/repo/a.ts', true), true)
  assert.equal(await canCopyFile('/repo/a.ts'), true) // no session: the path is the server's, and that is this computer
  can(async () => false)
  assert.equal(await canCopyFile('/repo/dir', true), false)
  can(() => new Promise(() => {}))
  assert.equal(await canCopyFile('/repo/a.ts', true), false)
  asked.length = 0
  can(async () => true, { url: 'https://server.example' })
  assert.equal(await canCopyFile('/repo/a.ts'), false)
  assert.equal(await canCopyFile('/repo/a.ts', false), false)
  can(async () => true, new Error('not allowed in this window'))
  assert.equal(await canCopyFile('/repo/a.ts'), false)
  assert.deepEqual(asked, [], 'the path of another computer is never looked up on this one')
  desktop()
  assert.equal(await canCopyFile('/repo/a.ts', true), false) // no such method (a browser window)
})

/** Runs a click with a lookup the test answers itself. */
function click(rel: string, line?: number, wait = 5, sessionId = 's') {
  const log: string[] = []
  let answer!: (folder: boolean) => void, fail!: () => void
  const ask = () => new Promise<boolean>((r, x) => { answer = r; fail = () => x(new Error('offline')) })
  const done = openLinked(sessionId, rel, line, { show: () => log.push('show'), hide: () => log.push('hide'), panel: () => log.push('panel') }, ask, wait)
  return { log, done, answer: (x: boolean) => answer(x), fail: () => fail() }
}
const later = (ms: number) => new Promise((r) => setTimeout(r, ms))

test('a click shows a file over the chat and a folder in the panel', async () => {
  const file = click('src/a.ts', undefined, 1000); file.answer(false); await file.done
  assert.deepEqual(file.log, ['show'])
  const dir = click('src', undefined, 1000); dir.answer(true); await dir.done
  assert.deepEqual(dir.log, ['panel'])
  const root = click(''); await root.done
  assert.deepEqual(root.log, ['panel'])
  const line = click('src/a.ts', 4); await line.done // only a file has lines: nothing to look up
  assert.deepEqual(line.log, ['show'])
  const off = click('src/a.ts', undefined, 1000); off.fail(); await off.done // the dialog says what went wrong
  assert.deepEqual(off.log, ['show'])
})

test('a slow answer shows the dialog meanwhile; the newest click wins', async () => {
  const slow = click('src'); await later(30)
  assert.deepEqual(slow.log, ['show'])
  slow.answer(true); await slow.done
  assert.deepEqual(slow.log, ['show', 'hide', 'panel'])
  const slowFile = click('a.ts'); await later(30); slowFile.answer(false); await slowFile.done
  assert.deepEqual(slowFile.log, ['show'])
  const first = click('src', undefined, 1000), second = click('b.ts', undefined, 1000)
  second.answer(false); await second.done; first.answer(true); await first.done
  assert.deepEqual([first.log, second.log], [[], ['show']])
})

test('a click left behind with its tab opens nothing, and another tab leaving takes only its own', async () => {
  const slow = click('src/a.ts'); dropLinked('s'); await later(30)
  assert.deepEqual(slow.log, [], 'the wait ran out behind another tab')
  slow.answer(false); await slow.done
  const dir = click('src', undefined, 1000); dropLinked('s'); dir.answer(true); await dir.done
  assert.deepEqual([slow.log, dir.log], [[], []])
  const kept = click('src', undefined, 1000, 'b'); dropLinked('s'); kept.answer(true); await kept.done
  assert.deepEqual(kept.log, ['panel'])
})

test('a folder is looked up in its parent, so a file is never asked for as a folder', async (t) => {
  const asked: string[] = []
  const e = (name: string, kind: FileEntry['kind']): FileEntry => ({ name, path: `src/${name}`, kind })
  let truncated = false
  t.mock.method(viewApi, 'files', async (_: string, path: string) => {
    asked.push(path)
    if (path !== 'src' && path !== '') { if (['src/link', 'src/far', 'SRC'].includes(path)) return { path, entries: [], truncated: false }; throw new Error('Not a folder') }
    return { path, entries: path ? [e('a.ts', 'file'), e('dir', 'dir'), e('link', 'link'), e('flink', 'link')] : [e('src', 'dir')], truncated }
  })
  assert.equal(await isFolder('s', 'src/a.ts'), false)
  assert.equal(await isFolder('s', 'src/dir'), true)
  assert.equal(await isFolder('s', 'src'), true)
  assert.deepEqual(asked, ['src', 'src', ''])
  assert.equal(await isFolder('s', 'src/gone'), false)
  assert.equal(await isFolder('s', 'SRC'), true) // a disk that ignores case has it, the listing does not
  assert.equal(await isFolder('s', 'src/link'), true)
  assert.equal(await isFolder('s', 'src/flink'), false)
  truncated = true
  assert.equal(await isFolder('s', 'src/far'), true)
})
