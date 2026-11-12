import type { CodePhase, InboxItem } from '@boathouse/protocol'
import type { InboxRowMeta } from '../../lib/inboxRows'
import { PHASE_VOCAB } from './cardModel'

// The server titles an item "Ready for review: <task>" so a phone reads the state; the row shows it as a chip and just the task. The older wordings are still stripped.
const PREFIX = /^(Needs you|Ready for review|Failed|Claude Code needs you|Ready to review|Claude Code failed): /

/** An Inbox row for a coding task (`code:<sessionId>`; its `revision` is the phase): the shared state chip, the task title. */
export function inboxRow(i: InboxItem): InboxRowMeta | undefined {
  if (i.pluginId !== 'claude-code' || !i.id.startsWith('code:')) return undefined
  const v = PHASE_VOCAB[i.revision as CodePhase]
  return v ? { chip: v, title: i.title.replace(PREFIX, '') } : undefined
}
