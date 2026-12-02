import type { StageItem } from './stage'
import { api } from '../api'

/** What "Send to" does with a tab: hand over what it shows ('move'), or only tell the Bot about it ('ref': a live coding session stays where it runs). Web pages have their own Move to and Hand to. */
export function sendMode(t: StageItem): 'move' | 'ref' | null {
  if (t.kind === 'canvas' && (t.item?.type === 'canvas' || t.item?.type === 'doc')) return 'move'
  if (t.kind === 'file' && t.item?.type === 'file') return 'move'
  if (t.kind === 'code' && t.item) return 'ref'
  return null
}

const q = (s: string) => JSON.stringify(s.replace(/[\r\n]+/g, ' ').slice(0, 120))

/** The Bot's first line about it: a titled, id-bearing note so it can find the thing. */
export function sendNote(t: StageItem, from: string): string {
  const id = t.item?.id ?? t.ref
  if (t.kind === 'code') return `${from} pointed you at a coding session ${q(t.title)}${t.hint ? ` (${q(t.hint)})` : ''}, id ${id}. It stays where it runs; open it from Coding to look.`
  if (t.kind === 'file') return `${from} sent you the file ${q(t.title)} (id ${id}). It is in your Files now.`
  return `${from} sent you the ${t.item?.type === 'doc' ? 'document' : 'canvas'} ${q(t.title)} (id ${id}). It is yours now: you can read and edit it.`
}

/** Give the content to the other Bot (canvases and files are per Bot on the server), or for a session nothing. The caller moves the tab and posts the note. */
export async function sendContent(t: StageItem, botId: string): Promise<void> {
  if (t.kind === 'canvas' && t.item?.type === 'canvas') await api.transferCanvas(t.item.id, botId) // a doc is shared across Bots: nothing to hand over
  else if (t.kind === 'file' && t.item) await api.transferFile(t.item.id, botId, undefined, '')
}
