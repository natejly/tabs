import { HttpError } from '../../util.js'
import type { Ctx } from '../../ctx.js'
import { liveRec, ownerSend } from './runner.js'
import { save } from './save.js'
import { sessions } from './store.js'

/**
 * The owner's answer to a question the agent asked without stopping (Rec.asides): it goes as the owner's own message, into the running turn or as a new one. No answer = dismissed, nothing sent.
 * The card goes first, so a double press cannot send twice; a send that fails puts it back.
 */
export async function answerAside(ctx: Ctx, id: string, askId: string, answers?: string[]): Promise<void> {
  const rec = () => liveRec(ctx, id) ?? sessions(ctx).get(id)
  const s = rec()
  const ask = s?.asides?.find((a) => a.id === askId)
  if (!s || !ask) throw new HttpError(409, 'That question was already answered or dismissed')
  const drop = (): void => { const x = rec()!; x.asides = x.asides?.filter((a) => a.id !== askId); if (!x.asides?.length) delete x.asides; save(ctx, x, true) }
  drop()
  // The question is the model's text: quoted on one line after fixed words, so it can never read as a command of the owner's.
  const lines = ask.questions.flatMap((q, i) => { const a = answers?.[i]?.trim(); return a ? [`About your question "${q.question.replace(/\s+/g, ' ').replace(/"/g, "'").slice(0, 200)}": ${a.slice(0, 2000)}`] : [] })
  if (!lines.length) return
  try { await ownerSend(ctx, id, lines.join('\n'), false) } catch (e) { const x = rec()!; x.asides = [...(x.asides ?? []), ask]; save(ctx, x, true); throw e }
}
