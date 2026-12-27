import { CODE_ENGINE_LABELS } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { snapshotContext } from './handoff.js'
import { standing } from './rewind.js'
import { events, type Rec } from './store.js'

/** What each engine says when the conversation it was asked to resume cannot be: gone, or the agent cannot resume at all. */
const GONE = /No conversation found with session ID|That (Codex|agent|Cursor) session no longer exists|This agent cannot resume a session/
export const resumeGone = (err: string): boolean => GONE.test(err)

/** Forgets the lost provider conversation and returns this session's own history, fenced as data, to open the new one with. Files, checkpoints and the Tabs record stay. */
export function forgetProvider(ctx: Ctx, s: Rec): { digest: string; note: string } {
  const digest = snapshotContext(s.title, s.prompt, standing(events(ctx, s.id, 0, 5000)), 'a snapshot of this same session, from before the engine lost its conversation')
  delete s.sdkSessionId; delete s.forkOnResume; delete s.resumeAt; delete s.lastAsst; delete s.codexDrop; delete s.codexTurns; delete s.cursorKeep; delete s.cursorRuns; delete s.context; delete s.contractSent
  s.cleared = true // the interactive CLI would otherwise `--continue` the folder's last conversation
  for (const p of s.rewindPts ?? []) { delete p.uuid; delete p.ct } // those named turns of the lost conversation
  return { digest, note: `The earlier ${CODE_ENGINE_LABELS[s.engine ?? 'claude-code']} conversation could not be resumed, so a new one was started with a summary of this session's history.` }
}
