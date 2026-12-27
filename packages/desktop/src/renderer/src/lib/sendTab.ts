import type { StageItem } from './stage'
import { api } from '../api'
import { tabApi } from '../plugins/claude-code/tab/api'

/** Whether "Send to" offers a tab: every kind that can belong to a Bot moves to the chosen one. Not offered: computer, pane, viewer and the Bot's own browser (tied to one Bot, see BOUND in stage.ts) and attachments (not something a Bot owns). Web pages also have Hand to (control of the page), a different act. */
export function sendMode(t: StageItem): 'move' | null {
  if (t.kind === 'canvas' && (t.item?.type === 'canvas' || t.item?.type === 'doc')) return 'move'
  if (t.kind === 'file' && t.item?.type === 'file') return 'move'
  if (t.kind === 'code' && t.item) return 'move' // the session keeps running where it runs; its participants change
  if (t.kind === 'web' && !t.ref.startsWith('file:')) return 'move' // a local HTML file tab is a file view, not a page
  return null
}

const q = (s: string) => JSON.stringify(s.replace(/[\r\n]+/g, ' ').slice(0, 120))

/** The Bot's first line about it: a titled, id-bearing note so it can find the thing. */
export function sendNote(t: StageItem, from: string): string {
  const id = t.item?.id ?? t.ref
  if (t.kind === 'code') return `${from} sent you the coding session ${q(t.title)}${t.hint ? ` (${q(t.hint)})` : ''}, id ${id}. It is yours now. It keeps running where it runs: open it from its tab or Coding.`
  if (t.kind === 'web') return `${from} sent you the page ${q(t.title)}. It is in your tabs now.`
  if (t.kind === 'file') return `${from} sent you the file ${q(t.title)} (id ${id}). It is in your Files now.`
  return `${from} sent you the ${t.item?.type === 'doc' ? 'document' : 'canvas'} ${q(t.title)} (id ${id}). It is yours now: you can read and edit it.`
}

/** Give the content to the other Bot (canvases and files are per Bot on the server; a session's home Bot changes). A page is only a tab. The caller moves the tab and posts the note. */
export async function sendContent(t: StageItem, botId: string): Promise<void> {
  if (t.kind === 'canvas' && t.item?.type === 'canvas') await api.transferCanvas(t.item.id, botId) // a doc is shared across Bots: nothing to hand over
  else if (t.kind === 'file' && t.item) await api.transferFile(t.item.id, botId, undefined, '')
  else if (t.kind === 'code') await tabApi.rehome(t.ref, botId, t.botId) // the receiver joins and becomes the home; the sender leaves
}
