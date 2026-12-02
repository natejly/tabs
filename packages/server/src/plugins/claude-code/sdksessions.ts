import { deleteSession, renameSession } from '@anthropic-ai/claude-agent-sdk'

/** Claude Code's own session store (its transcripts under ~/.claude/projects): rename and delete, as /rename and `claude rm`/purge do. A test seam. */
export const sdkSessions = {
  rename: (id: string, title: string, o: { dir: string }): Promise<void> => renameSession(id, title, o),
  del: (id: string, o: { dir: string }): Promise<void> => deleteSession(id, o),
}
