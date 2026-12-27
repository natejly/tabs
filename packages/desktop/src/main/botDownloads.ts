import { BrowserWindow, app, dialog, type DownloadItem, type WebContents } from 'electron'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { downloadName } from './webGuard'
import { BLOCKED, BotNotes, downloadNote } from '../shared/botNotes'
import { checkedToken, serverUrl } from './server'
import { hasRoom } from './saveStream'
import { MAX_PENDING_PROMPTS, addBotDownload, capBotDownload, botDownloadPrompt, type BotDownload } from '../shared/botDownloads'
import { t } from '../shared/i18n'

/**
 * A Bot's page offers a file: the owner is asked once per download (file, site, size). Yes saves it under userData/bot-downloads/<agentId> and never opens it; the Bot reads the finished
 * ones back with the browser tool's `downloads` action. Nothing ever reaches the owner's Downloads folder or its list.
 * pause() does not stop a small file: all of it can arrive before the owner answers. So the bytes go to a holding folder no Bot can name, under a random name, and only a yes moves them.
 */
const done = new Map<string, BotDownload[]>()
let asking = 0
/** What the Bot has not been told yet about its downloads (Boathouse.notes drains it). */
export const botNotes = new BotNotes()

/** Downloads waiting for the owner or being written, per Bot: what `downloads` reports as in progress, and what the Bot may cancel by name. */
interface Live { name: string; waiting: boolean; cancelled: boolean }
const live = new Map<string, Map<DownloadItem, Live>>()
export const botActiveOf = (agentId: string): { name: string; received: number; total: number; waiting: boolean }[] =>
  [...(live.get(agentId) ?? [])].filter(([, e]) => !e.cancelled).map(([it, e]) => ({ name: e.name, received: it.getReceivedBytes(), total: Math.max(0, it.getTotalBytes()), waiting: e.waiting }))
/** Cancels the Bot's own in-progress download of that name (not yet saved ones included). True when one was. */
export function cancelBotDownload(agentId: string, name: string): boolean {
  for (const [it, e] of live.get(agentId) ?? []) if (e.name === name && !e.cancelled) { e.cancelled = true; try { it.cancel() } catch { /* done */ } return true }
  return false
}
/** Emptied once per run: whatever a quit left unanswered was never allowed. */
let held: string | undefined
function holding(): string {
  const dir = join(app.getPath('userData'), 'bot-downloads-pending')
  if (held !== dir) { rmSync(dir, { recursive: true, force: true }); held = dir }
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  return dir
}
export const botDownloadsOf = (agentId: string): BotDownload[] => done.get(agentId) ?? []

export function offerBotDownload(item: DownloadItem, agentId: string, wc: WebContents | undefined): void {
  const url = item.getURL()
  let host = ''
  try { host = new URL(url).host } catch { /* blob: or odd address: the prompt says "A page" */ }
  const total = Math.max(0, item.getTotalBytes())
  const refused = !hasRoom(app.getPath('userData'), total) ? BLOCKED.disk : asking >= MAX_PENDING_PROMPTS ? BLOCKED.busy : !/^(https?|blob):/i.test(url) ? BLOCKED.scheme : ''
  if (refused) { botNotes.push(agentId, downloadNote('blocked', item.getFilename(), refused)); return item.cancel() }
  const name = item.getFilename()
  const temp = join(holding(), randomUUID())
  item.setSavePath(temp)
  // Listened for now, not after the yes: a finished download says so once, often before the owner has read the card.
  const finished = new Promise<string>((ok) => item.once('done', (_e, state) => ok(state)))
  item.pause()
  let why = ''
  capBotDownload(item, total, () => hasRoom(app.getPath('userData')), (w) => { why = BLOCKED[w] }) // the advertised size can be 0 or a lie: count the bytes
  asking++
  const entry: Live = { name, waiting: true, cancelled: false }
  ;(live.get(agentId) ?? live.set(agentId, new Map()).get(agentId)!).set(item, entry)
  botNotes.push(agentId, downloadNote('asked', name))
  void askOwner(agentId, name, host, total, wc).catch(() => false).then(async (yes) => {
    asking--
    entry.waiting = false
    const allowed = yes && !entry.cancelled
    if (!allowed) item.cancel()
    else item.resume() // nothing to do when it has all arrived
    const state = await finished
    live.get(agentId)?.delete(item)
    try {
      if (!allowed || entry.cancelled) { if (!yes) botNotes.push(agentId, downloadNote('declined', name)); return }
      if (state !== 'completed') throw new Error(state)
      const dir = join(app.getPath('userData'), 'bot-downloads', agentId)
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      const path = join(dir, downloadName(name, (n) => existsSync(join(dir, n))))
      renameSync(temp, path)
      done.set(agentId, addBotDownload(botDownloadsOf(agentId), { name: path.split(/[/\\]/).pop() ?? 'file', path, size: item.getReceivedBytes(), host, at: Date.now() }))
      botNotes.push(agentId, downloadNote('saved', name))
    } catch {
      botNotes.push(agentId, downloadNote('failed', name, why))
    } finally {
      rmSync(temp, { force: true }) // gone already when it was moved
    }
  })
}

/** The owner's yes: a card in the Bot's chat (server), or, when the server cannot be reached, the native Save/Cancel box. Any error or a timeout is no. */
async function askOwner(agentId: string, name: string, host: string, total: number, wc: WebContents | undefined): Promise<boolean> {
  try {
    const r = await fetch(`${serverUrl()}/api/boathouse-browser/download`, { method: 'POST', headers: { authorization: `Bearer ${await checkedToken()}`, 'content-type': 'application/json' }, body: JSON.stringify({ agentId, name, host, size: total }), signal: AbortSignal.timeout(125_000) })
    if (r.ok) return ((await r.json().catch(() => null)) as { allow?: unknown } | null)?.allow === true
  } catch { /* no server: ask here */ }
  const { message, detail } = botDownloadPrompt(name, host, total)
  const parent = (wc?.hostWebContents && BrowserWindow.fromWebContents(wc.hostWebContents)) || BrowserWindow.getAllWindows()[0]
  const o = { type: 'question' as const, buttons: [t('Save'), t('Cancel')], defaultId: 1, cancelId: 1, title: t('Bot download'), message, detail }
  return (await (parent ? dialog.showMessageBox(parent, o) : dialog.showMessageBox(o))).response === 0
}
