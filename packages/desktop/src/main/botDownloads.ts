import { BrowserWindow, app, dialog, type DownloadItem, type WebContents } from 'electron'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { downloadName } from './webGuard'
import { BLOCKED, BotNotes, downloadNote } from '../shared/botNotes'
import { serverToken, serverUrl } from './server'
import { MAX_PENDING_PROMPTS, addBotDownload, capBotDownload, botDownloadPrompt, botDownloadRefusal, type BotDownload } from '../shared/botDownloads'
import { t } from '../shared/i18n'

/**
 * A Bot's page offers a file: the owner is asked once per download (file, site, size). Yes saves it under userData/bot-downloads/<agentId> and never opens it; the Bot reads the finished
 * ones back with the browser tool's `downloads` action. Nothing ever reaches the owner's Downloads folder or its list.
 */
const done = new Map<string, BotDownload[]>()
let asking = 0
/** What the Bot has not been told yet about its downloads (Boathouse.notes drains it). */
export const botNotes = new BotNotes()

/** Downloads waiting for the owner or being written, per Bot: what `downloads` reports as in progress, and what the Bot may cancel by name. */
const live = new Map<string, Map<DownloadItem, string>>()
const track = (agentId: string, item: DownloadItem): void => { (live.get(agentId) ?? live.set(agentId, new Map()).get(agentId)!).set(item, item.getFilename()) }
const untrack = (agentId: string, item: DownloadItem): void => { live.get(agentId)?.delete(item) }
export const botActiveOf = (agentId: string): { name: string; received: number; total: number; waiting: boolean }[] =>
  [...(live.get(agentId) ?? [])].map(([it, name]) => ({ name, received: it.getReceivedBytes(), total: Math.max(0, it.getTotalBytes()), waiting: it.isPaused() }))
/** Cancels the Bot's own in-progress download of that name (not yet saved ones included). True when one was. */
export function cancelBotDownload(agentId: string, name: string): boolean {
  for (const [it, n] of live.get(agentId) ?? []) if (n === name) { try { it.cancel() } catch { /* done */ } return true }
  return false
}
export const botDownloadsOf = (agentId: string): BotDownload[] => done.get(agentId) ?? []

export function offerBotDownload(item: DownloadItem, agentId: string, wc: WebContents | undefined): void {
  const url = item.getURL()
  let host = ''
  try { host = new URL(url).host } catch { /* blob: or odd address: the prompt says "A page" */ }
  const total = Math.max(0, item.getTotalBytes())
  const refused = botDownloadRefusal(total) ? BLOCKED.size : asking >= MAX_PENDING_PROMPTS ? BLOCKED.busy : !/^(https?|blob):/i.test(url) ? BLOCKED.scheme : ''
  if (refused) { botNotes.push(agentId, downloadNote('blocked', item.getFilename(), refused)); return item.cancel() }
  const dir = join(app.getPath('userData'), 'bot-downloads', agentId)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const path = join(dir, downloadName(item.getFilename(), (n) => existsSync(join(dir, n))))
  item.setSavePath(path)
  item.pause() // nothing is written until the owner says yes
  asking++
  track(agentId, item)
  botNotes.push(agentId, downloadNote('asked', item.getFilename()))
  void askOwner(agentId, item.getFilename(), host, total, wc).then((yes) => {
    asking--
    if (!yes) { untrack(agentId, item); botNotes.push(agentId, downloadNote('declined', item.getFilename())); item.cancel(); return }
    capBotDownload(item) // the advertised size can be 0 or a lie: count the bytes
    item.resume()
    item.once('done', (_e, state) => {
      untrack(agentId, item)
      if (state === 'completed') { done.set(agentId, addBotDownload(botDownloadsOf(agentId), { name: path.split('/').pop() ?? 'file', path, size: item.getReceivedBytes(), host, at: Date.now() })); botNotes.push(agentId, downloadNote('saved', item.getFilename())) }
      else { botNotes.push(agentId, downloadNote('failed', item.getFilename())); try { rmSync(path, { force: true }) } catch { /* never written */ } }
    })
  }, () => { asking--; untrack(agentId, item); item.cancel() })
}


/** The owner's yes: a card in the Bot's chat (server), or, when the server cannot be reached, the native Save/Cancel box. Any error or a timeout is no. */
async function askOwner(agentId: string, name: string, host: string, total: number, wc: WebContents | undefined): Promise<boolean> {
  try {
    const r = await fetch(`${serverUrl()}/api/boathouse-browser/download`, { method: 'POST', headers: { authorization: `Bearer ${serverToken()}`, 'content-type': 'application/json' }, body: JSON.stringify({ agentId, name, host, size: total }), signal: AbortSignal.timeout(125_000) })
    if (r.ok) return ((await r.json().catch(() => null)) as { allow?: unknown } | null)?.allow === true
  } catch { /* no server: ask here */ }
  const { message, detail } = botDownloadPrompt(name, host, total)
  const parent = (wc?.hostWebContents && BrowserWindow.fromWebContents(wc.hostWebContents)) || BrowserWindow.getAllWindows()[0]
  const o = { type: 'question' as const, buttons: [t('Save'), t('Cancel')], defaultId: 1, cancelId: 1, title: t('Bot download'), message, detail }
  return (await (parent ? dialog.showMessageBox(parent, o) : dialog.showMessageBox(o))).response === 0
}
