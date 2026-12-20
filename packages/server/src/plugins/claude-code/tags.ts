import { normalizeTags } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { liveRec } from './runner.js'
import { sessions, type Rec } from './store.js'

/** The owner's tag list for a session (T3's thread.tag.set): free text, 64 characters each. Mutates the live record when there is one, so the runner's next save keeps it. */
export function setTags(ctx: Ctx, id: string, input: unknown): Rec {
  const s = liveRec(ctx, id) ?? sessions(ctx).get(id)
  if (!s) throw new HttpError(404, 'No such session')
  const tags = normalizeTags(input)
  if (tags.length) s.tags = tags; else delete s.tags
  sessions(ctx).put(s)
  return s
}
