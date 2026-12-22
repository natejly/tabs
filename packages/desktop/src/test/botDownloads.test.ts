import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { MAX_BOT_DOWNLOADS, addBotDownload, botDownloadPrompt, type BotDownload } from '../shared/botDownloads'
import { BLOCKED } from '../shared/botNotes'

const d = (n: number): BotDownload => ({ name: `f${n}`, path: `/x/f${n}`, size: n, host: 'a.example', at: n })
test('the Bot download list is newest first and capped', () => {
  let l: BotDownload[] = []
  for (let i = 0; i < MAX_BOT_DOWNLOADS + 5; i++) l = addBotDownload(l, d(i))
  assert.equal(l.length, MAX_BOT_DOWNLOADS)
  assert.equal(l[0]!.name, `f${MAX_BOT_DOWNLOADS + 4}`)
})
test('the prompt names file, site and size, whatever the size: a download is never refused for being large', () => {
  const p = botDownloadPrompt('r.pdf', 'a.example', 3 * 1024 ** 2)
  assert.match(p.message, /r\.pdf/)
  assert.match(p.detail, /a\.example.*3\.0 MB/)
  assert.match(botDownloadPrompt('disk.iso', 'a.example', 5 * 1024 ** 3).detail, /5\.0 GB/) // was refused over 1 GiB before the owner was asked
  assert.deepEqual(Object.keys(BLOCKED).sort(), ['busy', 'scheme'])
})

// The owner answers each download; nothing counts bytes to cut one off afterwards (it used to stop at 1 GiB).
test('the Bot download handler asks the owner and sets no size cap', () => {
  const src = readFileSync(new URL('../main/botDownloads.ts', import.meta.url), 'utf8')
  assert.match(src, /askOwner\(/)
  assert.doesNotMatch(src, /getReceivedBytes\(\)\s*>|capBotDownload|BLOCKED\.size/)
})
