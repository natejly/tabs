import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MAX_BOT_DOWNLOADS, addBotDownload, botDownloadPrompt, botDownloadRefusal, type BotDownload } from '../shared/botDownloads'

const d = (n: number): BotDownload => ({ name: `f${n}`, path: `/x/f${n}`, size: n, host: 'a.example', at: n })
test('the Bot download list is newest first and capped', () => {
  let l: BotDownload[] = []
  for (let i = 0; i < MAX_BOT_DOWNLOADS + 5; i++) l = addBotDownload(l, d(i))
  assert.equal(l.length, MAX_BOT_DOWNLOADS)
  assert.equal(l[0]!.name, `f${MAX_BOT_DOWNLOADS + 4}`)
})
test('over 1 GiB is refused before asking; the prompt names file, site and size', () => {
  assert.equal(botDownloadRefusal(0), null)
  assert.ok(botDownloadRefusal(2 * 1024 ** 3))
  const p = botDownloadPrompt('r.pdf', 'a.example', 3 * 1024 ** 2)
  assert.match(p.message, /r\.pdf/)
  assert.match(p.detail, /a\.example.*3\.0 MB/)
})
