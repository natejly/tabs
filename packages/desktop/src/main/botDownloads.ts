import { BrowserWindow, app, dialog, type DownloadItem, type WebContents } from 'electron'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { downloadName } from './webGuard'
import { BLOCKED, BotNotes, downloadNote } from '../shared/botNotes'
import { MAX_PENDING_PROMPTS, addBotDownload, botDownloadPrompt, botDownloadRefusal, type BotDownload } from '../shared/botDownloads'

/**
 * A Bot's page offers a file: the owner is asked once per download (file, site, size). Yes saves it under userData/bot-downloads/<agentId> and never opens it; the Bot reads the finished
 * ones back with the browser tool's `downloads` action. Nothing ever reaches the owner's Downloads folder or its list.
 */
const done = new Map<string, BotDownload[]>()
let asking = 0
/** What the Bot has not been told yet about its downloads (Boathouse.notes drains it). */
export const botNotes = new BotNotes()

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
  botNotes.push(agentId, downloadNote('asked', item.getFilename()))
  const { message, detail } = botDownloadPrompt(item.getFilename(), host, total)
  const parent = (wc?.hostWebContents && BrowserWindow.fromWebContents(wc.hostWebContents)) || BrowserWindow.getAllWindows()[0]
  const o = { type: 'question' as const, buttons: ['Save', 'Cancel'], defaultId: 1, cancelId: 1, title: 'Bot download', message, detail }
  void (parent ? dialog.showMessageBox(parent, o) : dialog.showMessageBox(o)).then((r) => {
    asking--
    if (r.response !== 0) { botNotes.push(agentId, downloadNote('declined', item.getFilename())); item.cancel(); return }
    item.resume()
    item.once('done', (_e, state) => {
      if (state === 'completed') { done.set(agentId, addBotDownload(botDownloadsOf(agentId), { name: path.split('/').pop() ?? 'file', path, size: item.getReceivedBytes(), host, at: Date.now() })); botNotes.push(agentId, downloadNote('saved', item.getFilename())) }
      else { botNotes.push(agentId, downloadNote('failed', item.getFilename())); try { rmSync(path, { force: true }) } catch { /* never written */ } }
    })
  }, () => { asking--; item.cancel() })
}
