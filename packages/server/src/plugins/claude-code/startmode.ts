import { autonomyOfStep, type Autonomy } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { events, type Rec } from './store.js'

/** The level the owner picked when they started this session (New tab); undefined = follows the Bot and the global level. */
export const modeLevel = (rec: Rec): Autonomy | undefined => (rec.startMode ? autonomyOfStep(rec.startMode) : undefined)

/** A picked mode below Act decides: the home Bot's Skip permissions must not waive the cards the owner asked for. */
export const skipBlocked = (rec: Rec): boolean => !!rec.startMode && rec.startMode !== 'act'

/** What the owner said to an owner-started session (its first prompt, then each message they sent): the classifier's context, in place of the home Bot's chat, which is about something else. */
export function ownerWords(ctx: Ctx, rec: Rec, n = 3): string[] {
  const said = events(ctx, rec.id, 0, 1000).flatMap((e) => (e.kind === 'note' && e.from === 'owner' ? [e.text.replace(/^Owner( \(queued\))?: /, '')] : []))
  return [...new Set([rec.prompt, ...said])].slice(-n)
}
