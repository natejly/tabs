// What a canvas page may put in the owner's message box. Never sends: the owner reads it, edits it and presses Enter.
import { api } from '../api'
import type { useAppOptional } from '../context'
import { t } from '../../../shared/i18n'
import { emit, type BusEvent } from './bus'
import { showToast } from './toast'

type App = ReturnType<typeof useAppOptional>

/** Hands `payload` to the composer of that Bot's chat, going there first when it is not on screen. */
function toComposer(app: App, botId: string, event: BusEvent, text: string): void {
  const bot = app?.agents.find((a) => a.id === botId)
  if (!app || !bot) return
  const send = () => emit(event, { agentId: bot.id, text })
  if (app.view === 'chat' && app.selectedId === bot.id && [...document.querySelectorAll('[role="region"]')].some((r) => r.getAttribute('aria-label') === `Chat with ${bot.name}`)) send()
  else { app.navigate(`chat:${bot.id}`); setTimeout(send, 300) }
}

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()
/** Every line quoted, whatever it breaks on: nothing a page wrote can end the quote and read as the owner's words. */
export const quoted = (s: string): string => s.trim().split(/\r\n|[\r\n\u2028\u2029]/).map((l) => `> ${l}`).join('\n')

/** A page button's draft(text). A canvas holding outside text may not write at all. */
export async function draftFromPage(app: App, canvasId: string, text: string): Promise<void> {
  const cv = await api.canvas(canvasId).catch(() => null)
  if (!cv) return
  if (cv.source) return showToast(t('This canvas holds text from outside, so its buttons cannot write in your message.'))
  // 'quote-text' quotes every line it is given.
  toComposer(app, cv.agentId, 'quote-text', `${t('From {title}:', { title: oneLine(cv.title) })}\n${text.split(/\r\n|[\r\n\u2028\u2029]/).join('\n')}`)
}

export const fixRequest = (cv: { id: string; title: string }, version: number, error: string): string =>
  `${t('Canvas "{title}" (id {id}, version {version}) shows this error. Please fix it.', { title: oneLine(cv.title), id: cv.id, version })}\n\n${quoted(error)}`

export async function askToFix(app: App, canvasId: string, version: number, error: string): Promise<void> {
  const cv = await api.canvas(canvasId).catch(() => null)
  if (!cv) return showToast(t('Could not reach this canvas. Try again.'))
  toComposer(app, cv.agentId, 'composer-append', fixRequest(cv, version, error))
}
