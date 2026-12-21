import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { MAX_BOT_DOWNLOADS, addBotDownload, botDownloadPrompt, capBotDownload, botDownloadRefusal, type BotDownload } from '../shared/botDownloads'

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

// sec-1-10 / sec-2-06: a download of unknown (0) or understated size is cut when the bytes written pass the cap.
test('a download of unknown size is cancelled once the received bytes pass 1 GiB', () => {
  let received = 0, cancelled = 0, fire = () => {}
  capBotDownload({ on: (_ev, cb) => { fire = cb }, getReceivedBytes: () => received, cancel: () => { cancelled++ } })
  received = 1024 ** 3; fire(); assert.equal(cancelled, 0, 'exactly at the cap is fine')
  received = 1024 ** 3 + 1; fire(); assert.equal(cancelled, 1)
})

test('the Bot download handler wires capBotDownload (sec-1-10)', () => {
  assert.match(readFileSync(new URL('../main/botDownloads.ts', import.meta.url), 'utf8'), /capBotDownload\(item\)/)
})
