import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { downloadName } from '../main/webGuard'
import { DL_MAX, canOpenWithApp, capList, markMissing, parseList, persistable, parsePrefs, resolveDownload, withType, toRow, viewIdOf, viewType, viewUrl, type DownloadEntry } from '../shared/downloads'
import { RECENT_MS, buttonShown, detailOf, freshStarts, groupByDay, hideIn, matchesQuery, progressOf, sizeLabel, unseenOf } from '../renderer/src/lib/downloads'

const e = (o: Partial<DownloadEntry> = {}): DownloadEntry => ({ id: 'a1', name: 'a.pdf', path: '/dl/a.pdf', url: 'https://www.example.com/a.pdf', mime: 'application/pdf', received: 10, total: 10, started: 1, ended: 2, state: 'done', ...o })
const read = (p: string) => fs.readFileSync(path.join(import.meta.dirname, '..', p), 'utf8')

test('unique name: never overwrites, never leaves the folder', () => {
  const taken = new Set(['a.txt', 'a (1).txt', '.env'])
  assert.equal(downloadName('a.txt', (n) => taken.has(n)), 'a (2).txt')
  assert.equal(downloadName('fresh.bin', (n) => taken.has(n)), 'fresh.bin')
  assert.equal(downloadName('../../etc/passwd', () => false), '.._.._etc_passwd'.replace(/^\.+/, ''))
  assert.equal(downloadName('', () => false), 'download')
})

test('parseList: bad rows dropped, a running download becomes failed, newest first, ids unique', () => {
  const raw = { items: [e({ id: 'old', started: 1 }), e({ id: 'new', started: 9, state: 'progress' }), e({ id: 'new' }), e({ id: '../x' }), e({ id: 'rel', path: 'relative/a' }), null, 'x', e({ id: 'junk', state: 'weird' as never })] }
  const out = parseList(raw)
  assert.deepEqual(out.map((x) => x.id), ['new', 'old', 'junk'].sort((a, b) => out.findIndex((x) => x.id === a) - out.findIndex((x) => x.id === b)))
  assert.equal(out[0]!.id, 'new'); assert.equal(out[0]!.state, 'failed')
  assert.equal(out.find((x) => x.id === 'junk')!.state, 'failed')
  assert.deepEqual(parseList('nope'), []); assert.deepEqual(parseList({ items: 5 }), [])
})

test('capList keeps the newest DL_MAX and never drops a running download', () => {
  const many = Array.from({ length: DL_MAX + 30 }, (_, i) => e({ id: `i${i}`, started: 1000 - i }))
  many[DL_MAX + 10] = e({ id: 'running', state: 'progress', started: 1 })
  const out = capList(many)
  assert.equal(out.length, DL_MAX)
  assert.ok(out.some((x) => x.id === 'running'))
  assert.equal(out[0]!.id, 'i0')
  assert.equal(capList([e()]).length, 1)
})

test('markMissing: a finished file that is gone reads Deleted, others untouched', () => {
  const out = markMissing([e({ id: 'x' }), e({ id: 'y', state: 'failed' }), e({ id: 'z', path: '/dl/z.pdf' })], (p) => p === '/dl/a.pdf')
  assert.deepEqual(out.map((x) => x.state), ['done', 'failed', 'deleted'])
})

test('resolveDownload: id -> path only for a finished regular file directly in the real Downloads folder', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dlres-')))
  const dir = path.join(root, 'Downloads'), out = path.join(root, 'outside')
  fs.mkdirSync(dir); fs.mkdirSync(out)
  fs.writeFileSync(path.join(dir, 'ok.txt'), 'x'); fs.writeFileSync(path.join(out, 'secret.txt'), 's')
  fs.symlinkSync(path.join(out, 'secret.txt'), path.join(dir, 'link.txt'))
  fs.symlinkSync(out, path.join(dir, 'sub'))
  fs.mkdirSync(path.join(dir, 'real')); fs.writeFileSync(path.join(dir, 'real', 'deep.txt'), 'd')
  const io = { realpath: (p: string) => fs.realpathSync(p), isFile: (p: string) => fs.lstatSync(p).isFile() }
  const list = [
    e({ id: 'ok', name: 'ok.txt', path: path.join(dir, 'ok.txt') }),
    e({ id: 'link', name: 'link.txt', path: path.join(dir, 'link.txt') }),
    e({ id: 'viadir', name: 'secret.txt', path: path.join(dir, 'sub', 'secret.txt') }),
    e({ id: 'deep', name: 'deep.txt', path: path.join(dir, 'real', 'deep.txt') }),
    e({ id: 'dirent', name: 'real', path: path.join(dir, 'real') }),
    e({ id: 'gone', name: 'gone.txt', path: path.join(dir, 'gone.txt') }),
    e({ id: 'busy', name: 'ok.txt', path: path.join(dir, 'ok.txt'), state: 'progress' }),
    e({ id: 'tampered', name: 'x', path: path.join(out, 'secret.txt') }),
  ]
  assert.equal(resolveDownload(list, 'ok', dir, io), path.join(dir, 'ok.txt'))
  for (const id of ['link', 'viadir', 'deep', 'dirent', 'gone', 'busy', 'tampered', 'nope', 42, undefined, '../ok']) assert.equal(resolveDownload(list, id, dir, io), null, String(id))
  fs.rmSync(root, { recursive: true, force: true })
})

test('only documents and media open with the default app; scripts, installers, images of disks, archives, links and extensionless files are Show in Finder only', () => {
  for (const n of ['Setup.app', 'x.command', 'a.SH', 'i.pkg', 'x.dmg', 'x.iso', 'x.sparsebundle', 'x.xip', 'x.tool', 'x.fileloc', 'x.mobileconfig', 'x.shortcut', 'x.jnlp', 'x.docm', 'x.doc', 'x.xls', 'x.ppt', 'X.DOC', 'x.xlsm', 'x.xlsb', 'x.pptm', 'x.dotm', 'x.dot', 'x.xltm', 'x.xlt', 'x.xla', 'x.xlam', 'x.ppsm', 'x.pps', 'x.potm', 'x.pot', 'x.sldm', 'x.ppam', 'x.docx.doc', 'x.html', 'x.svg', 'x.zip', 'run.jar', 'evil.webloc', 'a.exe', 'x.js', 'noext', '.hidden', 'a.pdf.app']) assert.equal(canOpenWithApp(n), false, n)
  for (const n of ['a.pdf', 'B.PNG', 'c.docx', 'd.xlsx', 'e.key', 'f.mp3', 'g.mp4', 'h.csv', 'i.md']) assert.equal(canOpenWithApp(n), true, n)
})

test('viewer types come from the extension, HTML/SVG are sandboxed, text is served as plain text, unknown types are not offered', () => {
  assert.deepEqual(viewType('a.HTML'), { mime: 'text/html; charset=utf-8', csp: true })
  assert.equal(viewType('a.svg')!.csp, true)
  assert.equal(viewType('a.pdf')!.csp, false)
  assert.equal(viewType('a.json')!.mime, 'text/plain; charset=utf-8')
  assert.equal(viewType('a.xml')!.mime, 'text/plain; charset=utf-8')
  assert.equal(viewType('a.exe'), null); assert.equal(viewType('noext'), null); assert.equal(viewType('a.zip'), null)
})

test('viewer address: only tabsdl://f/<id>[/name] is an address the viewer loads', () => {
  const u = viewUrl('abc-123', 'my file.pdf')
  assert.equal(viewIdOf(u), 'abc-123')
  for (const bad of ['file:///etc/passwd', 'https://x.com/', 'tabsdl://evil/abc', 'tabsdl://f/', 'tabsdl://f/../x', 'tabsdl://f/a b', 'tabsdl://f/abc?x=1', 'tabsdl://f/' + 'a'.repeat(65), '']) assert.equal(viewIdOf(bad), null, bad)
})

test('rows carry no path, show only the host, and retry only for web addresses', () => {
  const r = toRow(e({ state: 'failed', url: 'https://www.example.com/a.pdf' }))
  assert.ok(!('path' in r)); assert.equal(r.site, 'example.com'); assert.equal(r.retryable, true); assert.equal(r.viewable, false)
  assert.equal(toRow(e({ state: 'failed', url: 'blob:https://x.com/1' })).retryable, false)
  assert.equal(toRow(e()).viewable, true); assert.equal(toRow(e({ name: 'a.exe' })).openable, false)
})

test('renderer labels: size, progress, unseen badge', () => {
  assert.equal(sizeLabel(0), ''); assert.equal(sizeLabel(512), '512 B'); assert.equal(sizeLabel(1536), '1.5 KB'); assert.equal(sizeLabel(5 * 1024 * 1024), '5.0 MB')
  const a = toRow(e({ state: 'progress', received: 25, total: 100 })), b = toRow(e({ id: 'b', state: 'progress', received: 75, total: 100 }))
  assert.equal(progressOf([a, b]), 0.5); assert.equal(progressOf([a, toRow(e({ id: 'c', state: 'progress', total: 0 }))]), null); assert.equal(progressOf([]), null)
  assert.equal(unseenOf([toRow(e({ ended: 5 })), toRow(e({ id: 'o', ended: 50 })), a], 10), 1)
  assert.match(detailOf(a, 100), /^25 B of 100 B · example\.com/)
})

test('security: the viewer is its own partition, serves one validated file and every download path stays in main', () => {
  const dl = read('main/downloads.ts'), web = read('main/web.ts'), ipc = read('main/ipc.ts')
  assert.ok(!/file:\/\//.test(read('renderer/src/components/DownloadTab.tsx')) && !/WEB_PARTITION/.test(read('renderer/src/components/DownloadTab.tsx')))
  assert.match(dl, /resolveDownload\(items\(\), id, app\.getPath\('downloads'\), io\)/)
  assert.ok(!/ipcMain/.test(dl), 'handlers are only registered through registerIpc\'s owner-window `handle`')
  assert.match(dl, /params\.partition !== DL_PARTITION/); assert.match(dl, /viewIdOf\(params\.src/)
  assert.match(dl, /NET\.has\(new URL\(d\.url\)\.protocol\)/)
  assert.match(web, /if \(bot\) return botId \? offerBotDownload\(item, botId, wc\) : item\.cancel\(\)/, 'a Bot tab download goes to the owner approval card (DECISIONS.md section 4, answer 4); with no Bot id it is cancelled')
  // The relay may only READ the list of downloads the owner approved (decision 4); it never starts or saves one.
  assert.ok(!/will-download|setSavePath|downloadURL/.test(read('main/botRelay.ts') + read('main/botRelayShim.ts')), 'the Bot relay cannot start or save a download')
  assert.ok(!/handle\('downloads:/.test(ipc)) // no IPC channel for the downloads list (a `downloads:` object key in the copy-to-Downloads handler is not one)
  assert.match(read('main/preview.ts'), /ses\.on\('will-download', \(e\) => e\.preventDefault\(\)\)/)
})

const row = (o: Record<string, unknown> = {}) => ({ ...toRow(e()), ...o }) as ReturnType<typeof toRow>

test('prefs: only allowlisted types, lower-case, no repeats; withType adds and removes', () => {
  assert.deepEqual(parsePrefs({ ask: true, alwaysOpen: ['PDF', 'pdf', 'exe', 5, 'dmg', 'png'] }), { ask: true, alwaysOpen: ['pdf', 'png'] })
  assert.deepEqual(parsePrefs('x'), { ask: false, alwaysOpen: [] })
  const on = withType({ ask: false, alwaysOpen: [] }, 'PDF', true)
  assert.deepEqual(on.alwaysOpen, ['pdf'])
  assert.deepEqual(withType(on, 'exe', true).alwaysOpen, ['pdf']) // a program type is never added
  assert.deepEqual(withType(on, 'pdf', false).alwaysOpen, [])
  assert.equal(toRow(e(), { alwaysOpen: ['pdf'] }).alwaysOpen, true)
  assert.equal(toRow(e({ state: 'progress' }), { paused: true }).paused, true)
  assert.equal(toRow(e(), { paused: true }).paused, false) // only a running download is paused
})

test('a file saved where the owner chose is checked against that folder, not Downloads', () => {
  const real = (p: string) => p
  const io = { realpath: real, isFile: () => true }
  assert.equal(resolveDownload([e({ path: '/elsewhere/a.pdf' })], 'a1', '/dl', io), null)
  assert.equal(resolveDownload([e({ path: '/elsewhere/a.pdf', asked: true })], 'a1', '/dl', io), '/elsewhere/a.pdf')
  assert.equal(parseList({ items: [e({ asked: true } as never)] })[0]!.asked, true)
  assert.equal(toRow(e({ asked: true })).hasOwnProperty('asked'), false) // the renderer never sees it
})

test('toolbar button: shown while running, unseen or within an hour; gone after; hideIn says when', () => {
  const now = 10 * RECENT_MS
  assert.equal(buttonShown([], 0, now), false)
  assert.equal(buttonShown([row({ state: 'progress', ended: 0 })], now, now), true)
  assert.equal(buttonShown([row({ ended: now - 1000 })], now, now), true)
  assert.equal(buttonShown([row({ ended: now - RECENT_MS - 1 })], now, now), false)
  assert.equal(buttonShown([row({ ended: now - RECENT_MS - 1 })], 0, now), true) // finished and never opened
  assert.equal(hideIn([row({ ended: now - 1000 })], now), RECENT_MS - 1000)
  assert.equal(hideIn([], now), null)
})

test('the bubble opens only for a running download that began after the toolbar did', () => {
  const r = [row({ id: 'n', state: 'progress', started: 500 }), row({ id: 'old', state: 'progress', started: 1 }), row({ id: 'k', state: 'progress', started: 600 }), row({ id: 'd', started: 700 })]
  assert.deepEqual(freshStarts(r, new Set(['k']), 100).map((x) => x.id), ['n'])
})

test('Downloads page: search by every word, grouped by day', () => {
  assert.equal(matchesQuery(row({ name: 'Report Q3.pdf', site: 'example.com' }), 'q3 EXAMPLE'), true)
  assert.equal(matchesQuery(row({ name: 'Report Q3.pdf' }), 'q4'), false)
  assert.equal(matchesQuery(row(), ''), true)
  const now = new Date(2026, 11, 20, 15).getTime()
  const g = groupByDay([row({ id: '1', started: now - 1000 }), row({ id: '2', started: now - 2000 }), row({ id: '3', started: now - 86_400_000 })], now)
  assert.deepEqual(g.map((x) => [x.label, x.rows.length]), [['Today', 2], ['Yesterday', 1]])
})

test('sec-2-05: a saved "always open" list loses the legacy and macro-capable Office types', () => {
  assert.deepEqual(parsePrefs({ alwaysOpen: ['pdf', 'doc', 'XLS', 'ppt', 'docm', 'docx'] }).alwaysOpen, ['pdf', 'docx'])
  assert.deepEqual(withType(parsePrefs({}), 'doc', true).alwaysOpen, [])
})

test('sec-2-02: a Private profile download is never persisted', () => {
  const e = (id: string, priv: boolean): DownloadEntry => ({ id, name: 'a.pdf', path: '/Users/x/Downloads/a.pdf', url: 'https://secret.example/a.pdf', mime: '', received: 1, total: 1, started: 1, ended: 2, state: 'done', ...(priv ? { private: true as const } : {}) })
  assert.deepEqual(persistable([e('a', false), e('b', true)]).map((x) => x.id), ['a'])
  assert.deepEqual(parseList({ items: [{ ...e('c', true) }] }).map((x) => x.private), [undefined], 'a hand-edited file cannot bring it back as private either')
})
