import { recallStep } from '../../../lib/composerPrefs'

/** The owner's messages of a session, newest first, as they typed them (the server's "Ultrathink: " is not theirs). */
export function sentPrompts(rows: readonly { kind: string; text?: string; undelivered?: boolean }[]): string[] {
  const out: string[] = []
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i]!
    if (r.kind !== 'owner' || r.undelivered) continue
    const text = (r.text ?? '').replace(/^Ultrathink: /, '')
    if (text.trim() && out.at(-1) !== text) out.push(text)
  }
  return out
}

export interface Recall { at: number; text: string }
export const NOT_RECALLING: Recall = { at: -1, text: '' }

/** What an arrow key recalls, or null to leave the key to the caret. Only an empty box or an unedited recall walks; inside several lines the caret moves first. */
export function recallKey(key: string, box: string, caret: number, history: readonly string[], was: Recall): Recall | null {
  const dir = key === 'ArrowUp' ? 'up' : key === 'ArrowDown' ? 'down' : null
  if (!dir) return null
  const recalling = was.at >= 0 && box === was.text
  if (!recalling && (box || dir === 'down')) return null
  if (recalling && (dir === 'up' ? box.slice(0, caret).includes('\n') : box.slice(caret).includes('\n'))) return null
  return recallStep(history, recalling ? was.at : -1, dir, '')
}

/** What the @ and # picks of a sent message were, so recalling it mentions the same things. ponytail: this window's sends only; the log keeps words, not ids. */
export interface Mentions { refs: string[]; picked: { id: string; token: string }[]; pickedMachs: { id: string; token: string }[]; pickedModels: string[]; pickedPrs: number[] }
const NONE: Mentions = { refs: [], picked: [], pickedMachs: [], pickedModels: [], pickedPrs: [] }
const sent = new Map<string, Mentions>()
export const rememberMentions = (sessionId: string, text: string, m: Mentions): void => void sent.set(`${sessionId}\n${text}`, m)
export const mentionsOf = (sessionId: string, text: string): Mentions => sent.get(`${sessionId}\n${text}`) ?? NONE
