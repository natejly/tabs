import type { CodeSession } from '@boathouse/protocol'
import { codeApi } from '../api'
import { openSession } from './Handoff'
import { uiPrefs } from '../../../lib/uiPrefs'
import { addReview } from './reviewComments'

/** "Ask in side chat": a second session in the same folder, engine and model, started at Ask first, with the selected text waiting in its box as a quote chip; its first message carries this session's record. It opens beside the tab and never adds to this session's history. Throws the server's refusal sentence. */
export async function askSideChat(s: CodeSession, excerpt: string): Promise<void> {
  if (s.scratch) throw new Error('A scratch folder has no repository to start a second session in. Turn it into a project first.')
  const r = await codeApi.start({
    repoId: s.repoId, engine: s.engine ?? 'claude-code', ...(s.model ? { model: s.model } : {}), mode: 'ask', ...(s.machineId ? { machineId: s.machineId } : {}),
    ...(s.vcs === 'none' ? { workspace: 'current' as const } : { worktreePath: s.cwd }),
  })
  addReview(r.id, { kind: 'quote', excerpt, from: s.id, fromTitle: s.title })
  openSession(r.id, r.agentId, r.title, uiPrefs().sideOpen === 'tab') // Settings > Sessions > Subagents and side chats: beside the session, or in the main view
}
